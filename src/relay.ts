import type { Grant } from '../shared/relay'
import type { Problem } from '../shared/protocol'

type Callbacks = {
  paired(): void
  data(payload: string | ArrayBuffer): void
  fail(code: Problem): void
}

export function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
}

// Only opaque packets leave this file. The room key lives in the invitation
// fragment; the server only authenticates the short-lived delivery grants.
export class ListenerRelay {
  private socket?: WebSocket
  private connected = false
  private done = false
  private sent = 0
  private received = 0
  private lastPong = 0
  private failures = 0
  private reconnect?: number
  private timer?: number
  private writing = Promise.resolve()
  private reading = Promise.resolve()
  private backlog: Uint8Array<ArrayBuffer>[] = []
  private key: Promise<CryptoKey>
  constructor(private grant: Grant, hex: string, private callbacks: Callbacks) {
    if (!/^[a-f0-9]{32}$/.test(hex)) throw Error('Invalid invitation')
    const raw = Uint8Array.from(hex.match(/../g)!, value => parseInt(value, 16))
    this.key = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt'])
    this.connect()
  }
  private connect() {
    if (this.done) return
    const socket = this.socket = new WebSocket('wss://' + location.host + '/api/relay')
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
      if (typeof data === 'string') {
        if (data === 'paired') {
          this.failures = 0
          if (!this.connected) { this.connected = true; this.callbacks.paired() }
        }
        if (data === 'authenticated') {
          for (const p of this.backlog) socket.send(p)
          this.backlog.length = 0
        }
        if (data === 'gone') this.callbacks.fail('missingPeer')
        if (data === 'rotate') socket.close(1000, 'rotate')
        return
      }
      this.reading = this.reading.then(async () => {
        const payload = new Uint8Array(data as ArrayBuffer)
        const seq = new DataView(payload.buffer).getUint32(0, true)
        if (seq <= this.received || this.done) return
        const plain = new Uint8Array(await crypto.subtle.decrypt({
          name: 'AES-GCM', iv: payload.subarray(4, 16), additionalData: payload.subarray(0, 4),
        }, await this.key, payload.subarray(16)))
        this.received = seq
        if (!this.done) this.callbacks.data(plain[0] === 1 ? plain.buffer.slice(1) : new TextDecoder().decode(plain.subarray(1)))
      }).catch(() => this.callbacks.fail('invalid'))
    }
    socket.onclose = event => {
      if (this.done || this.socket !== socket) return
      clearInterval(this.timer)
      if (event.code === 1008 || ++this.failures > 3) return this.callbacks.fail('missingPeer')
      this.reconnect = window.setTimeout(() => this.connect(), event.reason === 'rotate' ? 1 : 280 * this.failures)
    }
  }
  send(data: string | ArrayBuffer) {
    if (this.done) return
    this.writing = this.writing.then(async () => {
      if (this.done) return
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
      const body = new Uint8Array(1 + bytes.length)
      body[0] = typeof data === 'string' ? 0 : 1
      body.set(bytes,1)
      const packet = new Uint8Array(16 + body.length + 16)
      new DataView(packet.buffer).setUint32(0, ++this.sent, true)
      const iv = crypto.getRandomValues(packet.subarray(4,16))
      packet.set(new Uint8Array(await crypto.subtle.encrypt({
        name:'AES-GCM', iv, additionalData:packet.subarray(0,4),
      }, await this.key, body)),16)
      if (this.done) return
      if (this.socket?.readyState === WebSocket.OPEN) {
        if (this.socket.bufferedAmount > 100_000) return this.callbacks.fail('slow')
        this.socket.send(packet)
      } else {
        this.backlog.push(packet)
        if (this.backlog.length > 35) this.backlog.shift()
      }
    }).catch(() => this.callbacks.fail('offline'))
  }
  close() {
    this.done = true
    clearInterval(this.timer)
    clearTimeout(this.reconnect)
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send('bye')
    this.socket?.close(1000,'bye')
    this.backlog.length = 0
  }
}
