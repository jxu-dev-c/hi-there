import type { Grant } from '../shared/relay'
import type { Problem } from '../shared/protocol'

type Callbacks = {
  paired(): void
  away?(): void
  silence?(): void
  data(payload: string | ArrayBuffer): void
  fail(code: Problem): void
}

// The same HTTPS origin relays a single translation direction over WSS.
// Sequence numbers let the receiver discard duplicates during socket rotation.
export class ListenerRelay {
  private socket?: WebSocket
  private connected = false
  private done = false
  // A reloaded page rejoins the same room. Start above its old stream.
  private sent = Date.now() >>> 0
  private received = 0
  private lastPong = 0
  private failures = 0
  private timer?: number
  private backlog: ArrayBuffer[] = []
  private standby = false
  constructor(private grant: Grant, private callbacks: Callbacks) { this.connect() }

  keepPlaying() {
    this.standby = true
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send('standby')
  }

  private away() {
    if (!this.callbacks.away) return this.callbacks.fail('missingPeer')
    if (this.connected) {
      this.connected = false
      this.backlog.length = 0
      this.callbacks.away()
    }
  }

  private connect() {
    if (this.done) return
    const socket = this.socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/relay')
    socket.binaryType = 'arraybuffer'
    this.lastPong = Date.now()
    this.timer = window.setInterval(() => {
      if (Date.now() - this.lastPong > 14_000) return socket.close()
      if (socket.readyState === WebSocket.OPEN) socket.send('ping')
    }, 4000)
    socket.onopen = () => socket.send(JSON.stringify(this.grant))
    socket.onmessage = ({ data }) => {
      if (this.done || this.socket !== socket) return
      this.lastPong = Date.now()
      if (data === 'paired') {
        this.failures = 0
        if (!this.connected) { this.connected = true; this.callbacks.paired() }
      } else if (data === 'authenticated') {
        if (this.standby) socket.send('standby')
        for (const p of this.backlog) socket.send(p)
        this.backlog.length = 0
      } else if (data === 'gone') this.callbacks.fail('missingPeer')
      else if (data === 'away') this.away()
      else if (data === 'rotate') socket.close(1000, 'rotate')
      else if (data instanceof ArrayBuffer && data.byteLength >= 5) {
        const header = new DataView(data)
        const seq = header.getUint32(0, true)
        if (!seq) { this.callbacks.silence?.(); return }
        if (this.received && ((seq - this.received) | 0) <= 0) return
        this.received = seq
        this.callbacks.data(header.getUint8(4) ? data.slice(5) : new TextDecoder().decode(data.slice(5)))
      }
    }
    socket.onclose = event => {
      if (this.done || this.socket !== socket) return
      clearInterval(this.timer)
      if (event.code === 1008) return this.callbacks.fail('invalid')
      // A second tab resuming this device must not start a reconnect loop.
      if (event.code === 4002) return this.away()
      if (event.reason === 'rotate') return this.connect()
      this.failures++
      if (this.callbacks.away) this.away()
      else if (this.failures > 3) return this.callbacks.fail('missingPeer')
      window.setTimeout(() => this.connect(), Math.min(4000, 280 * this.failures))
    }
  }
  send(data: string | ArrayBuffer) {
    if (this.done) return
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
    const packet = new Uint8Array(5 + bytes.length)
    this.sent = ((this.sent + 1) >>> 0) || 1
    new DataView(packet.buffer).setUint32(0, this.sent, true)
    packet[4] = typeof data === 'string' ? 0 : 1
    packet.set(bytes,5)
    if (this.socket?.readyState === WebSocket.OPEN) {
      if (this.socket.bufferedAmount > 100_000) return this.callbacks.fail('slow')
      this.socket.send(packet)
    } else {
      this.backlog.push(packet.buffer)
      if (this.backlog.length > 35) this.backlog.shift()
    }
  }
  close(leave = true) {
    this.done = true
    clearInterval(this.timer)
    if (leave && this.socket?.readyState === WebSocket.OPEN) this.socket.send('bye')
    this.socket?.close(1000, leave ? 'bye' : 'away')
  }
}
