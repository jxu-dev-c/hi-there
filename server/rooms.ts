import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import WebSocket, { WebSocketServer } from 'ws'
import { FRAME_SAMPLES, validConfig } from '../shared/protocol.ts'
import type { Config, Control, Problem, Side, Update } from '../shared/protocol.ts'
import { Interpreters } from './live.ts'
import type { Connector } from './live.ts'

type Options = {
  baseUrl?: string
  connect?: Connector
  configured: boolean
  idleMs?: number
}

const send = (socket: WebSocket, data: Update) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data))
}
const deny = (socket: WebSocket, code: Problem) => {
  send(socket, { type: 'error', code })
  socket.close(1008)
}
interface Room {
  host: WebSocket
  guest?: WebSocket
  config: Config
  live?: Interpreters
  ticket?: string
  deadline: number
  lastInput: number
  lastSpeech: number
  started: boolean
  closed: boolean
  sent: number
  since: number
}

// No audio or transcripts are persisted. Only the owner can create a billed session.
// A single-use guest ticket authorizes reception of the right side only.
export function roomServer(options: Options) {
  const ws = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4096 })
  const rooms = new Set<Room>()
  const tickets = new Map<string, Room>()
  const membership = new Map<WebSocket, Room>()
  const seen = new Map<WebSocket, number>()
  let active: Room | undefined

  function broadcast(room: Room, data: Update) {
    send(room.host, data)
    if (room.guest) send(room.guest, data)
  }

  function pause(room: Room) {
    room.live?.close()
    room.live = undefined
    room.started = false
    if (active === room) active = undefined
    room.deadline = Date.now() + 15 * 60_000
  }

  function finish(room: Room, error?: Problem) {
    if (room.closed) return
    room.closed = true
    pause(room)
    if (room.ticket) tickets.delete(room.ticket)
    rooms.delete(room)
    broadcast(room, error ? { type: 'error', code: error } : { type: 'ended' })
    for (const peer of [room.host, room.guest]) {
      if (!peer) continue
      membership.delete(peer)
      peer.close()
    }
  }

  function destination(room: Room, side: Side) {
    return side === 1 && room.config.mode === 'pair' ? room.guest : room.host
  }

  function play(room: Room, side: Side, pcm: Buffer) {
    if (room.config.mode === 'text') return
    const peer = destination(room, side)
    if (peer?.readyState !== WebSocket.OPEN) return finish(room, 'missingPeer')
    if (peer.bufferedAmount > 192_000) return finish(room, 'slow')
    // 2-byte header keeps the Int16Array payload aligned in both browsers.
    const frame = Buffer.allocUnsafe(pcm.length + 2)
    frame.writeUInt16LE(side)
    pcm.copy(frame, 2)
    peer.send(frame)
  }

  function start(room: Room) {
    if (room.live || room.closed) return
    if (!options.configured) return finish(room, 'key')
    if (active) return finish(room, 'busy')
    if (room.config.mode === 'pair' && !room.guest) return finish(room, 'missingPeer')
    active = room
    room.deadline = Infinity
    broadcast(room, { type: 'connecting' })
    room.live = new Interpreters(room.config.pair, {
      ready() {
        room.started = true
        room.lastInput = room.lastSpeech = room.since = Date.now()
        room.sent = 0
        broadcast(room, { type: 'ready' })
      },
      audio: (side, pcm) => play(room, side, pcm),
      source: msg => send(room.host, msg),
      caption(msg) {
        room.lastSpeech = Date.now()
        const peer = destination(room, msg.side)
        if (peer) send(peer, msg)
      },
      fail: code => finish(room, code),
    }, options.connect)
  }

  async function host(socket: WebSocket, config: Config) {
    if (rooms.size >= 5) return deny(socket, 'busy')
    const room: Room = {
      host: socket, config, closed: false, started: false, sent: 0, since: 0,
      deadline: Date.now() + 180_000, lastInput: 0, lastSpeech: 0,
    }
    rooms.add(room)
    membership.set(socket, room)
    if (config.mode !== 'pair') return start(room)
    if (!options.baseUrl) return finish(room, 'noLan')
    room.ticket = randomBytes(24).toString('base64url')
    tickets.set(room.ticket, room)
    const url = options.baseUrl + '/#listen=' + room.ticket + '&lang=' + config.pair[1]
    try {
      const qr = await QRCode.toDataURL(url, { width: 420, margin: 2, errorCorrectionLevel: 'M' })
      if (!room.closed && !room.guest) send(socket, { type: 'invite', qr, url })
    } catch { finish(room, 'invalid') }
  }

  function accept(socket: WebSocket, owner: boolean) {
    seen.set(socket, Date.now())
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      seen.delete(socket)
      const room = membership.get(socket)
      if (room) finish(room, room.guest === socket ? 'missingPeer' : undefined)
    })
    socket.on('message', (data, binary) => {
      const now = Date.now()
      seen.set(socket, now)
      const room = membership.get(socket)
      if (binary) {
        if (socket !== room?.host || !Buffer.isBuffer(data) || data.length !== FRAME_SAMPLES * 2) {
          return deny(socket, 'invalid')
        }
        if (!room.started) return
        // Do not build up a backlog or accept file uploads at faster than microphone speed.
        if (++room.sent * 40 > now - room.since + 2000) return finish(room, 'invalid')
        room.lastInput = now
        room.live?.input(data)
        return
      }
      let msg: Control
      try { msg = JSON.parse(data.toString()) } catch { return deny(socket, 'invalid') }
      if (!msg || typeof msg !== 'object') return deny(socket, 'invalid')
      if (msg.type === 'ping') return send(socket, { type: 'pong' })
      if (!room) {
        if (msg.type === 'host') {
          if (!owner) return deny(socket, 'auth')
          if (!validConfig(msg.config)) return deny(socket, 'invalid')
          return void host(socket, msg.config)
        }
        if (msg.type === 'join') {
          const parent = tickets.get(msg.ticket)
          if (!parent || parent.closed || parent.deadline < now) return deny(socket, 'pairing')
          tickets.delete(msg.ticket)
          parent.guest = socket
          membership.set(socket, parent)
          broadcast(parent, { type: 'paired', pair: parent.config.pair })
          return
        }
        return deny(socket, 'invalid')
      }
      if (msg.type === 'end') return finish(room, room.guest === socket ? 'missingPeer' : undefined)
      if (msg.type === 'pause') {
        pause(room)
        broadcast(room, { type: 'paused' })
        return
      }
      if (msg.type === 'start' && socket === room.host) return start(room)
      deny(socket, 'invalid')
    })
  }

  const ticker = setInterval(() => {
    const now = Date.now()
    for (const [socket, last] of seen) {
      if (now - last > 20_000) socket.terminate()
    }
    for (const room of rooms) {
      if (now > room.deadline) finish(room, room.guest ? 'expired' : 'pairing')
      else if (room.started && now - room.lastInput > 8_000) finish(room, 'interrupted')
      else if (room.started && now - room.lastSpeech > (options.idleMs ?? 120_000)) finish(room, 'idle')
    }
  }, 1000)
  ticker.unref()
  return { ws, accept, close() {
    clearInterval(ticker)
    for (const room of rooms) finish(room)
    for (const socket of seen.keys()) socket.terminate()
    ws.close()
  } }
}
