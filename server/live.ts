import WebSocket from 'ws'
import { settings, problem } from './interpreter.js'
import { sidelist } from '../shared/protocol.ts'
import type { Pair, Problem, Side, Update } from '../shared/protocol.ts'

export const LIVE_URL = 'wss://api.openai.com/v1/live/sessions'
type Hooks = {
  ready: () => void
  source: (event: Extract<Update, { type: 'source' }>) => void
  caption: (event: Extract<Update, { type: 'caption' }>) => void
  audio: (side: Side, pcm: Buffer) => void
  fail: (code: Problem) => void
}

export type Connector = () => WebSocket
export const openAI: Connector = () => new WebSocket(LIVE_URL, {
  headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
  handshakeTimeout: 10_000,
  perMessageDeflate: false,
  maxPayload: 1024 * 1024,
})

// The socket, not language inference on partial text, owns its ear for its entire life.
export class Interpreters {
  private streams: { socket: WebSocket, started: boolean }[] = []
  private closed = false
  private timeout: NodeJS.Timeout
  private running = false

  constructor(pair: Pair, private hooks: Hooks, connect: Connector = openAI) {
    this.timeout = setTimeout(() => this.fail('slow'), 14_000)
    for (const side of sidelist) {
      const socket = connect()
      const stream = { socket, started: false }
      this.streams.push(stream)
      socket.on('open', () => {
        if (this.closed) return socket.terminate()
        socket.send(JSON.stringify({ type: 'session.start', session: settings(pair, side) }))
      })
      socket.on('unexpected-response', (_, res) => {
        res.resume()
        this.fail(problem(res.statusCode ?? 500))
      })
      socket.on('error', () => this.fail('offline'))
      socket.on('close', () => this.fail('offline'))
      socket.on('message', data => {
        let event
        try { event = JSON.parse(data.toString()) } catch { this.fail('invalid'); return }
        if (event.type === 'session.closed') {
          socket.close()
          if (!this.closed) this.fail('expired')
          return
        }
        if (this.closed) return
        if (event.type === 'error') return this.fail(problem(0, event.error?.code))
        if (event.type === 'session.started') {
          stream.started = true
          if (!this.running && this.streams.every(s => s.started)) {
            clearTimeout(this.timeout)
            this.running = true
            this.hooks.ready()
          }
        }
        if (!this.running) return
        // Both directions hear the same microphone. Keep only one copy of its
        // transcript, without guessing a speaker or aligning it to a translation.
        if (side === 0 && event.type === 'session.input_transcript.delta' && typeof event.delta === 'string') {
          this.hooks.source({ type: 'source', side: 'mic', delta: event.delta, start: event.start_ms, end: event.end_ms })
        }
        if (event.type === 'session.output_transcript.delta' && typeof event.delta === 'string') {
          this.hooks.caption({ type: 'caption', side, delta: event.delta, start: event.start_ms, end: event.end_ms })
        }
        if (event.type === 'session.output_audio.delta' && typeof event.delta === 'string') {
          const pcm = Buffer.from(event.delta, 'base64')
          if (pcm.length && pcm.length % 2 === 0) this.hooks.audio(side, pcm)
        }
      })
    }
  }

  private fail(code: Problem) {
    if (this.closed) return
    this.close()
    this.hooks.fail(code)
  }

  input(pcm: Buffer) {
    if (!this.running || this.closed) return
    const frame = JSON.stringify({ type: 'session.input_audio.append', audio: pcm.toString('base64') })
    for (const { socket } of this.streams) {
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 96_000) return this.fail('slow')
      socket.send(frame)
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.running = false
    clearTimeout(this.timeout)
    for (const { socket, started } of this.streams) {
      if (socket.readyState === WebSocket.CLOSED) continue
      if (started && socket.readyState === WebSocket.OPEN) {
        socket.send('{"type":"session.close"}')
        const guard = setTimeout(() => socket.terminate(), 15_000)
        guard.unref()
        socket.once('close', () => clearTimeout(guard))
      } else socket.terminate()
    }
  }
}
