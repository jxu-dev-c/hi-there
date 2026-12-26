import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { gateway, memoryCache } from '../server/gateway'
import { permits, saveRoom } from '../server/credentials'
import { createRelay } from '../server/relay'

test('static server rejects private files and cross-site session attempts',async t => {
  const app = await gateway({ port:0, key:'fake' })
  t.after(app.close)
  for (const path of ['/.env.local','/.local/cloud-issuer','/.git/config','/setup','/server/cloud.ts','/%2e%2e%2f.env.local']) {
    assert.equal((await fetch(app.url + path)).status,404)
  }
  const client = new WebSocket(app.url.replace('http:','ws:') + '/api/relay', { origin:'https://example.org' })
  const [error] = await once(client, 'error')
  assert.match(error.message,/socket hang up|ECONNRESET/i)
})

for (const split of [false,true]) {
  test('listener forwards audio once and closes across ' + (split ? 'separate functions' : 'one function'), async t => {
    const server = new WebSocketServer({ host:'127.0.0.1',port:0 })
    t.after(() => { for (const ws of server.clients) ws.terminate(); server.close() })
    await once(server,'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const secret = randomUUID(), auth = permits(secret), room = randomUUID()
    const cache = memoryCache()
    await saveRoom(cache, room, { mode:'pocket', pair:['zh','en'], reverse:false, joined:true })
    const shared = createRelay()
    server.on('connection', socket => (split ? createRelay() : shared)(socket,secret,cache))
    function connect(role: 'host'|'guest') {
      const socket = new WebSocket('ws://127.0.0.1:' + (addr as { port:number }).port)
      socket.once('open', () => socket.send(JSON.stringify(auth.grant(room, role))))
      return socket
    }
    const host = connect('host'), guest = connect('guest')
    const next = (ws: WebSocket, query: string) => new Promise<void>((done, reject) => {
      const timer = setTimeout(() => reject(Error('Missing relay event: '+query)), 5600)
      ws.on('message',function onMessage(data) {
        if (data.toString() !== query) return
        clearTimeout(timer)
        ws.off('message',onMessage)
        done()
      })
    })
    await Promise.all([next(host,'paired'),next(guest,'paired')])
    const packet = Buffer.alloc(1925)
    packet.writeUInt32LE(1)
    packet[4] = 1
    let copies = 0
    guest.on('message',(_,bin) => { if(bin) copies++ })
    const got = next(guest, packet.toString())
    host.send(packet)
    host.send(packet)
    await got
    const gone = next(guest,'gone')
    host.send('bye')
    await gone
    assert.equal(copies,1)
    guest.close()
  })
}

test('only a listener requesting standby gets silent PCM frames before the first translation', async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => { for (const ws of server.clients) ws.terminate(); server.close() })
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const secret = randomUUID(), room = randomUUID()
  const auth = permits(secret), cache = memoryCache(), relay = createRelay()
  await saveRoom(cache, room, { mode:'pocket', pair:['zh','en'], reverse:false, joined:true })
  server.on('connection', socket => relay(socket, secret, cache))
  const url = 'ws://127.0.0.1:' + addr.port
  const host = new WebSocket(url), guest = new WebSocket(url)
  const login = async (ws: WebSocket, role: 'guest' | 'host') => {
    await once(ws, 'open')
    ws.send(JSON.stringify(auth.grant(room, role)))
    assert.equal(String((await once(ws, 'message'))[0]), 'authenticated')
  }
  const binary = new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('no standby frame')), 3000)
    guest.on('message', (data, bin) => {
      if (bin && Buffer.isBuffer(data)) { clearTimeout(timer); resolve(data) }
    })
  })
  let hostAudio = false
  host.on('message', (_, bin) => { hostAudio ||= bin })
  await Promise.all([login(host, 'host'), login(guest, 'guest')])
  host.send('standby')
  guest.send('standby')
  const frame = await binary
  assert.equal(frame.readUInt32LE(), 0)
  assert.equal(frame[4], 1)
  assert.deepEqual(frame.subarray(5), Buffer.alloc(960 * 2))
  assert.equal(hostAudio, false)
})

test('End expires an open relay and rejects saved credentials on reconnect', async t => {
  const server = new WebSocketServer({ host:'127.0.0.1', port:0 })
  t.after(() => { for (const ws of server.clients) ws.terminate(); server.close() })
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const secret = randomUUID(), room = randomUUID(), cache = memoryCache(), relay = createRelay()
  const grant = permits(secret).grant(room, 'host')
  server.on('connection', socket => relay(socket, secret, cache))
  const connect = () => {
    const ws = new WebSocket('ws://127.0.0.1:' + addr.port)
    ws.once('open', () => ws.send(JSON.stringify(grant)))
    return ws
  }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await saveRoom(cache, room, { mode:'pocket', pair:['zh','en'], reverse:true, joined:true, until: Date.now()+120_000 })
  const socket = connect()
  assert.equal(String((await once(socket, 'message'))[0]), 'authenticated')
  t.mock.timers.tick(120_000)
  assert.equal((await once(socket, 'close'))[0], 4003)
  assert.equal((await once(connect(), 'close'))[0], 4003)
})
