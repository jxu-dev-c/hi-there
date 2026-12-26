import { FRAME_SAMPLES, sidelist } from '../shared/protocol'
import type { Config, Problem, Side, Update } from '../shared/protocol'
import type { AudioEngine } from './audio'
import type { Access } from '../shared/relay'
import { ListenerRelay, newKey } from './relay'

type Hooks = {
  event: (event: Update) => void
  play: (side: Side, frame: ArrayBuffer) => void
}
type Peer = { pc: RTCPeerConnection, data: RTCDataChannel, mic: MediaStreamTrack, ready: boolean }

class ConnectionIssue extends Error {
  constructor(public code: Problem) { super(code) }
}
async function request(route: 'rtc' | 'room', body: object, signal?: AbortSignal) {
  const res = await fetch('/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', cache: 'no-store', body: JSON.stringify(body), signal,
    keepalive: 'action' in body && body.action === 'release',
  })
  if (res.status === 204) return
  const obj = await res.json()
  if (!res.ok) throw new ConnectionIssue(obj.code || 'offline')
  return obj
}

async function localDescription(pc: RTCPeerConnection) {
  const desc = await pc.createOffer()
  await pc.setLocalDescription(desc)
  if (pc.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
    const finish = () => {
      pc.removeEventListener('icegatheringstatechange', check)
      clearTimeout(deadline)
      resolve()
    }
    const check = () => { if (pc.iceGatheringState === 'complete') finish() }
    const deadline = window.setTimeout(finish, 3500)
    pc.addEventListener('icegatheringstatechange', check)
    check()
  })
  if (!pc.localDescription?.sdp) throw new ConnectionIssue('offline')
  return pc.localDescription.sdp
}

// Two direct OpenAI peers carry the conversation independently of Vercel's
// request duration. Only guest output needs a separate, rotating delivery link.
export class CloudLink {
  private streams: Peer[] = []
  private relay?: ListenerRelay
  private gone = false
  private run?: AbortController
  private join = new AbortController()
  private startTimeout?: number
  private pairingTimeout?: number
  private heartbeat?: number
  private silence?: number
  private leaseId = crypto.randomUUID()
  private leaseClosed: Promise<unknown> = Promise.resolve()
  private prepared = false
  private running = false

  constructor(private config: Config, private ticket: string | null, private fragmentKey: string | null, private hooks: Hooks) {}
  open(engine: AudioEngine) {
    if (this.config.mode !== 'pair') return this.start(engine)
    this.pairingTimeout = window.setTimeout(() => this.fail('pairing'), this.ticket ? 26_000 : 183_000)
    void this.pair().catch(e => this.fail(e instanceof ConnectionIssue ? e.code : 'missingPeer'))
  }

  private fail(code: Problem) {
    if (this.gone) return
    this.hooks.event({ type: 'error', code })
  }
  private peerEvent(msg: Update) {
    this.relay?.send(JSON.stringify(msg))
  }
  private listenerData(data: ArrayBuffer | string) {
    if (this.gone) return
    if (data instanceof ArrayBuffer) {
      if (this.ticket && this.running && data.byteLength === FRAME_SAMPLES * 2) this.hooks.play(1, data)
      return
    }
    let event: Update
    try { event = JSON.parse(data) } catch { return }
    if (event.type === 'paused') {
      this.stopStreams()
      this.hooks.event(event)
      return
    }
    if (!this.ticket) return
    if (event.type === 'ready') this.running = true
    if (['ready', 'connecting'].includes(event.type)
      || (event.type === 'caption' && event.side === 1 && typeof event.delta === 'string')) this.hooks.event(event)
  }

  private async pair() {
    const key = this.ticket ? this.fragmentKey : newKey()
    if (!key) return this.fail('pairing')
    const body = this.ticket ? { action: 'join', ticket: this.ticket } : { action: 'create', config: this.config }
    const { grant, pair, ticket } = await request('room', body, this.join.signal) as Access
    if (this.gone) return
    this.relay = new ListenerRelay(grant, key, {
      paired: () => {
        clearTimeout(this.pairingTimeout)
        this.hooks.event({ type: 'paired', pair })
      },
      data: payload => this.listenerData(payload),
      fail: code => {
        if (this.ticket && code === 'missingPeer') this.hooks.event({ type: 'ended' })
        else this.fail(code)
      },
    })
    if (this.ticket) return
    const url = location.origin + '/#listen=' + ticket + '&lang=' + pair[1] + '&k=' + key
    const { default: QRCode } = await import('qrcode')
    const qr = await QRCode.toDataURL(url, { width: 480, margin: 3 })
    if (!this.gone) this.hooks.event({ type: 'invite', url, qr })
  }

  private silenceGuard() {
    clearTimeout(this.silence)
    this.silence = window.setTimeout(() => this.fail('idle'), 120_000)
  }
  private livePeer(side: Side, engine: AudioEngine, signal: AbortSignal) {
    const pc = new RTCPeerConnection()
    const mic = engine.microphoneTrack!.clone()
    mic.enabled = false
    pc.addTrack(mic, new MediaStream([mic]))
    const data = pc.createDataChannel('oai-events')
    const peer: Peer = { pc, data, mic, ready: false }
    this.streams.push(peer)
    pc.ontrack = ({ track }) => {
      if (signal.aborted || this.config.mode === 'text' || track.kind !== 'audio') return
      engine.receive(track, frame => {
        if (!this.running || signal.aborted) return
        if (this.config.mode === 'pair' && side === 1) {
          this.relay?.send(frame)
        } else this.hooks.play(side, frame)
      })
    }
    const lost = () => { if (!signal.aborted) this.fail('offline') }
    pc.onconnectionstatechange = () => {
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) lost()
    }
    data.onclose = lost
    data.onerror = lost
    data.onmessage = ({ data: payload }) => {
      let msg
      try { msg = JSON.parse(payload) } catch { return lost() }
      if (msg.type === 'session.closed') {
        pc.close()
        if (!signal.aborted) this.fail('expired')
        return
      }
      if (signal.aborted) return
      if (msg.type === 'error') return this.fail('unavailable')
      if (msg.type === 'session.started') {
        peer.ready = true
        if (this.running || !this.streams.every(stream => stream.ready)) return
        clearTimeout(this.startTimeout)
        this.running = true
        for (const stream of this.streams) stream.mic.enabled = true
        this.silenceGuard()
        this.peerEvent({ type: 'ready' })
        this.hooks.event({ type: 'ready' })
        return
      }
      if (!this.running || typeof msg.delta !== 'string') return
      const line = { start: msg.start_ms, end: msg.end_ms, delta: msg.delta }
      if (msg.type === 'session.input_transcript.delta' && side === 0) {
        this.hooks.event({ type: 'source', side: 'mic', ...line })
      }
      if (msg.type === 'session.output_transcript.delta') {
        this.silenceGuard()
        const event: Update = { type: 'caption', side, ...line }
        if (this.config.mode === 'pair' && side === 1) this.peerEvent(event)
        else this.hooks.event(event)
      }
    }
    return pc
  }

  async start(engine: AudioEngine) {
    if (this.gone || this.ticket || this.run) return
    if (this.config.mode === 'pair' && !this.relay) return this.fail('missingPeer')
    const { signal } = this.run = new AbortController()
    this.hooks.event({ type: 'connecting' })
    this.peerEvent({ type: 'connecting' })
    this.startTimeout = window.setTimeout(() => this.fail('slow'), 23_000)
    const id = this.leaseId
    try {
      const peers = sidelist.map(side => this.livePeer(side, engine, signal))
      const offers = await Promise.all(peers.map(pc => localDescription(pc)))
      await this.leaseClosed
      if (signal.aborted) return
      this.prepared = true
      const { answers } = await request('rtc', { action: 'start', id, config: this.config, offers }, signal)
      if (signal.aborted) return
      this.heartbeat = window.setInterval(() => {
        void request('rtc', { action: 'heartbeat', id }, signal).catch(e => {
          if (!signal.aborted) this.fail(e instanceof ConnectionIssue ? e.code : 'offline')
        })
      }, 16_000)
      await Promise.all(peers.map((pc, i) => pc.setRemoteDescription({ type: 'answer', sdp: answers[i] })))
    } catch (e) {
      if (!signal.aborted) this.fail(e instanceof ConnectionIssue ? e.code : 'offline')
    }
  }
  private stopStreams() {
    this.running = false
    this.run?.abort()
    this.run = undefined
    clearTimeout(this.startTimeout)
    clearTimeout(this.silence)
    clearInterval(this.heartbeat)
    for (const { pc, mic, data } of this.streams) {
      mic.stop()
      if (data.readyState === 'open') {
        try { data.send('{"type":"session.close"}') } catch { pc.close() }
        window.setTimeout(() => pc.close(), 3500)
      } else pc.close()
    }
    this.streams = []
    if (this.prepared) {
      this.prepared = false
      this.leaseClosed = request('rtc', { action: 'release', id: this.leaseId }, AbortSignal.timeout(3000)).catch(() => {})
    }
  }
  pause() {
    this.peerEvent({ type: 'paused' })
    this.stopStreams()
  }
  close() {
    if (this.gone) return
    this.gone = true
    this.stopStreams()
    clearTimeout(this.pairingTimeout)
    this.join.abort()
    this.relay?.close()
  }
}
