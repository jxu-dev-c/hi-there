import { WebSocket } from 'ws'
import type { Grant } from '../shared/relay.js'
import { permits } from './credentials.js'
import type { Ephemeral } from './cloud.js'

interface Endpoint {
  socket: WebSocket
  paired: boolean
  otherSeen: number
  deliver(packet: Buffer): void
}
interface Presence { time: number, left: boolean }
interface Window { time: number, packets: string[] }

// Most pairs share a Fluid instance. When Vercel places them on separate
// instances, a short regional buffer carries opaque, browser-encrypted packets.
// The decryption key stays in the invitation fragment and never reaches this API.
export function createRelay() {
  const local = new Map<string, Endpoint>()
  return function attach(socket: WebSocket, secret: string, cache: Ephemeral) {
    const auth = permits(secret)
    const hello = setTimeout(() => socket.close(1008), 6000)
    socket.once('message', (raw, binary) => {
      clearTimeout(hello)
      let grant: Grant
      try { grant = JSON.parse(raw.toString()) } catch { socket.close(1008); return }
      if (binary || secret.length < 32 || !auth.verify(grant)) return socket.close(1008)
      const { role, room } = grant
      const id = room + ':' + role
      const other = room + (role === 'host' ? ':guest' : ':host')
      const started = Date.now()
      let lastSeen = started, sentAt = 0, lastSync = 0, timeout = false
      let lastWrite = 0, lastRead = 0, seq = 0
      let done = false, rotating = false, syncing = false
      let outgoing: string[] = []
      let dirty = false
      const send = (msg: string | Buffer) => {
        if (socket.readyState !== WebSocket.OPEN) return
        if (socket.bufferedAmount > 125_000) return socket.close(1013)
        socket.send(msg)
      }
      const end: Endpoint = {
        socket, paired: false, otherSeen: started,
        deliver(packet) {
          if (packet.length < 32 || packet.readUInt32LE() <= seq) return
          seq = packet.readUInt32LE()
          send(packet)
        },
      }
      const paired = (endpoint: Endpoint) => {
        endpoint.otherSeen = Date.now()
        if (endpoint.paired || endpoint.socket.readyState !== WebSocket.OPEN) return
        endpoint.paired = true
        endpoint.socket.send('paired')
      }
      const mark = (left: boolean) => cache.set('presence:' + id, { time:Date.now(), left },
        { ttl: 12, name: 'listener presence' })
      const sync = async () => {
        const now = Date.now()
        if (done || syncing) return
        if (now - lastSeen > 17_000 || now / 1000 >= grant.until) return socket.close(1008)
        if (now - started >= 278_000 && !rotating) {
          rotating = true
          send('rotate')
        }
        if (end.paired && now - end.otherSeen > 12_000) { send('gone'); return socket.close() }
        const peer = local.get(other)
        if (peer && peer.socket.readyState === WebSocket.OPEN) {
          paired(end)
          paired(peer)
          return
        }
        if (!end.paired && now - lastSync < 800) return
        syncing = true
        lastSync = now
        try {
          if (now - sentAt > 2400) { await mark(false); sentAt = now }
          if (!end.paired || now - lastRead > 1100) {
            const p = await cache.get('presence:' + other) as Presence | null
            lastRead = now
            if (p?.left && p.time > started - 3000) { send('gone'); socket.close(); return }
            if (p && !p.left && now - p.time < 7000) paired(end)
          }
          if (!end.paired || done) return
          if (dirty) {
            dirty = false
            await cache.set('frames:' + id, { time: now, packets: outgoing.slice() },
              { ttl: 4, name: 'encrypted listener jitter buffer' })
            lastWrite = now
          } else if (now - lastWrite > 1500) outgoing = []
          if (role === 'guest' || now % 800 < 200) {
            const window = await cache.get('frames:' + other) as Window | null
            if (window && now - window.time < 1800) {
              for (const entry of window.packets) end.deliver(Buffer.from(entry,'base64'))
            }
          }
          timeout = false
        } catch {
          if (timeout) socket.close(1011)
          timeout = true
        } finally { syncing = false }
      }
      const previous = local.get(id)
      local.set(id, end)
      previous?.socket.close(1000)
      socket.on('message', (data, bin) => {
        lastSeen = Date.now()
        if (!bin) {
          const cmd = data.toString()
          if (cmd === 'ping') send('pong')
          if (cmd === 'bye') { rotating = false; socket.close(1000,'bye') }
          return
        }
        if (!Buffer.isBuffer(data) || data.length < 32 || data.length > (role === 'guest' ? 512 : 8192)) {
          return socket.close(1008)
        }
        const peer = local.get(other)
        if (peer?.socket.readyState === WebSocket.OPEN) {
          peer.deliver(data)
          return
        }
        outgoing.push(data.toString('base64'))
        if (outgoing.length > 28) outgoing.shift()
        dirty = true
      })
      const poll = setInterval(() => { void sync() }, 180)
      poll.unref()
      socket.once('close', (code,reason) => {
        done = true
        clearInterval(poll)
        if (local.get(id) !== end) return
        local.delete(id)
        if (!rotating && (code === 1000 || reason.toString() === 'bye')) {
          const peer = local.get(other)
          if (peer?.socket.readyState === WebSocket.OPEN) peer.socket.send('gone')
          void mark(true).catch(() => {})
        }
      })
      socket.on('error', () => socket.terminate())
      send('authenticated')
      void sync()
    })
    socket.on('error', () => clearTimeout(hello))
    socket.once('close', () => clearTimeout(hello))
  }
}
