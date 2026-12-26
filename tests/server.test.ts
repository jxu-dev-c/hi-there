import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import { gateway } from '../server/gateway'
import type { Update } from '../shared/protocol'

const start = JSON.stringify({ type: 'host', config: { mode: 'stereo', pair: ['zh','en'] } })
const waitFor = (socket: WebSocket, type: Update['type']) => new Promise<Update>((resolve, reject) => {
  const guard = setTimeout(() => reject(Error('Missing ' + type)), 4600)
  socket.on('message', function onmessage(data,binary) {
    if (binary) return
    const msg: Update = JSON.parse(data.toString())
    if (msg.type === type) { clearTimeout(guard); socket.off('message', onmessage); resolve(msg) }
  })
})

async function setup(idleMs?: number) {
  const api = new WebSocketServer({ host:'127.0.0.1',port:0 })
  await once(api,'listening')
  const streams: WebSocket[] = []
  let closed = 0
  const port = (api.address() as AddressInfo).port
  api.on('connection', socket => {
    streams.push(socket)
    socket.on('message', data => {
      const event = JSON.parse(data.toString())
      if (event.type === 'session.start') socket.send('{"type":"session.started"}')
      if (event.type === 'session.close') { closed++; socket.send('{"type":"session.closed"}') }
    })
  })
  const app = await gateway({ configured:true, testPairing:true,port:0, idleMs,
    connect: () => new WebSocket('ws://127.0.0.1:' + port) })
  const connect = (origin = app.url) => new WebSocket(app.url.replace('http:', 'ws:')+'/api/live',{origin})
  return {streams, connect, app, closed: () => closed, close: async () => {
    await app.close()
    for (const stream of api.clients) stream.terminate()
    api.close()
  }}
}

test('static server rejects private files and cross-site session attempts',async t => {
  const f = await setup()
  t.after(f.close)
  for (const path of ['/.env.local','/.local/device.key','/.git/config','/setup','/server/live.ts','/%2e%2e%2f.env.local']) {
    assert.equal((await fetch(f.app.url + path)).status,404)
  }
  const client = f.connect('https://example.org')
  const [error] = await once(client, 'error')
  assert.match(error.message,/socket hang up|ECONNRESET/i)
  assert.equal(f.streams.length,0)
})

test('invalid languages rejected before any upstream connection',async t => {
  const f = await setup()
  t.after(f.close)
  const client = f.connect()
  await once(client,'open')
  client.send(start.replace('"en"','"zh"'))
  assert.deepEqual(await waitFor(client,'error'), {type:'error',code:'invalid'})
  assert.equal(f.streams.length,0)
})

test('a second host cannot double spending, both streams close on pause and on peer loss',async t => {
  const f = await setup()
  t.after(f.close)
  const a = f.connect()
  await once(a,'open')
  a.send(start)
  await waitFor(a,'ready')
  const b = f.connect()
  await once(b,'open')
  b.send(start)
  assert.deepEqual(await waitFor(b,'error'),{type:'error',code:'busy'})
  assert.equal(f.streams.length,2)
  a.send('{"type":"pause"}')
  await waitFor(a,'paused')
  a.send('{"type":"start"}')
  await waitFor(a,'ready')
  assert.equal(f.streams.length,4)
  assert.equal(f.closed(),2)
  const close = once(f.streams[3]!,'close')
  f.streams[2]!.terminate()
  assert.deepEqual(await waitFor(a,'error'),{type:'error',code:'offline'})
  await close
  assert.equal(f.closed(),3)
})

test('one-use invitations cannot start a paid session or be replayed',async t => {
  const f = await setup()
  t.after(f.close)
  const host = f.connect()
  await once(host,'open')
  host.send(start.replace('stereo','pair'))
  const invite = await waitFor(host,'invite')
  assert.ok(invite.type === 'invite')
  const join = JSON.stringify({ type: 'join',ticket:new URLSearchParams(new URL(invite.url).hash.slice(1)).get('listen') })
  const guest = f.connect()
  await once(guest,'open')
  guest.send(join)
  await waitFor(guest,'paired')
  const other = f.connect()
  await once(other,'open')
  other.send(join)
  assert.deepEqual(await waitFor(other,'error'),{type:'error',code:'pairing'})
  guest.send('{"type":"start"}')
  assert.deepEqual(await waitFor(guest,'error'),{type:'error',code:'invalid'})
  assert.equal(f.streams.length,0)
})

test('inactivity and lost microphone shut down the billed sessions',async t => {
  const f = await setup(100)
  t.after(f.close)
  const client = f.connect()
  await once(client,'open')
  client.send(start)
  await waitFor(client,'ready')
  const left = once(f.streams[0]!,'close'), right = once(f.streams[1]!,'close')
  assert.deepEqual(await waitFor(client,'error'),{type:'error',code:'idle'})
  await Promise.all([left,right])
  assert.equal(f.closed(),2)
})
