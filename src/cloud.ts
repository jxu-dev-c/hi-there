import { FRAME_SAMPLES, sidelist } from '../shared/protocol'
import type { Config, Pair, Problem, Side, Update } from '../shared/protocol'
import type { AudioEngine } from './audio'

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

async function localDescription(pc: RTCPeerConnection, type: 'offer' | 'answer') {
  const desc = type === 'offer' ? await pc.createOffer() : await pc.createAnswer()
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

// Cloud calls use two direct OpenAI audio peers. Vercel is only involved in
// negotiation, temporary pairing, and a short lease. No 300s HTTP/WebSocket cutoff.
export class CloudLink {
  private streams: Peer[] = []
  private room?: RTCPeerConnection
  private channel?: RTCDataChannel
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

  constructor(private config: Config, private ticket: string | null, private hooks: Hooks) {}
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
    if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(msg))
  }
  private pairChannel(dc: RTCDataChannel, pair: Pair) {
    this.channel = dc
    dc.binaryType = 'arraybuffer'
    let entered = false
    const enter = () => {
      if (this.gone || entered) return
      entered = true
      clearTimeout(this.pairingTimeout)
      this.hooks.event({ type: 'paired', pair })
    }
    dc.onopen = enter
    if (dc.readyState === 'open') enter()
    dc.onclose = () => this.fail('missingPeer')
    dc.onerror = () => this.fail('missingPeer')
    dc.onmessage = ({ data }) => {
      if (this.gone) return
      if (data instanceof ArrayBuffer) {
        if (this.ticket && this.running && data.byteLength === FRAME_SAMPLES * 2) this.hooks.play(1, data)
        return
      }
      let event: Update
      try { event = JSON.parse(data) } catch { return }
      if (event.type === 'ended') { this.hooks.event(event); return }
      if (event.type === 'paused') {
        this.stopStreams()
        this.hooks.event(event)
        return
      }
      // A guest can pause or leave. It cannot order the host to open paid calls.
      if (!this.ticket) return
      if (event.type === 'ready') this.running = true
      if (['ready', 'connecting'].includes(event.type)
        || (event.type === 'caption' && event.side === 1 && typeof event.delta === 'string')) this.hooks.event(event)
    }
  }

  private async pair() {
    const pc = this.room = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] })
    pc.onconnectionstatechange = () => {
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) this.fail('missingPeer')
    }
    const room = (data: object) => request('room', data, this.join.signal)
    if (this.ticket) {
      const { pair, offer } = await room({ action: 'join', ticket: this.ticket })
      pc.ondatachannel = ({ channel }) => this.pairChannel(channel, pair)
      await pc.setRemoteDescription({ type: 'offer', sdp: offer })
      const answer = await localDescription(pc, 'answer')
      await room({ action: 'respond', ticket: this.ticket, answer })
      return
    }
    this.pairChannel(pc.createDataChannel('hi-there-listen'), this.config.pair)
    const offer = await localDescription(pc, 'offer')
    const { ticket } = await room({ action: 'create', config: this.config, offer })
    const url = location.origin + '/#listen=' + ticket + '&lang=' + this.config.pair[1]
    const { default: QRCode } = await import('qrcode')
    const qr = await QRCode.toDataURL(url, { width: 420, margin: 2 })
    if (this.gone) return
    this.hooks.event({ type: 'invite', url, qr })
    while (!this.gone) {
      await new Promise(resolve => setTimeout(resolve, 1100))
      if (this.gone) return
      const { answer } = await room({ action: 'answer', ticket })
      if (answer) {
        await pc.setRemoteDescription({ type: 'answer', sdp: answer })
        this.pairingTimeout && clearTimeout(this.pairingTimeout)
        if (this.channel?.readyState !== 'open') {
          this.pairingTimeout = window.setTimeout(() => this.fail('missingPeer'), 16_000)
        }
        return
      }
    }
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
          if (this.channel?.readyState !== 'open') return this.fail('missingPeer')
          if (this.channel.bufferedAmount > 80_000) return this.fail('slow')
          this.channel.send(frame)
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
    if (this.config.mode === 'pair' && this.channel?.readyState !== 'open') return this.fail('missingPeer')
    const { signal } = this.run = new AbortController()
    this.hooks.event({ type: 'connecting' })
    this.peerEvent({ type: 'connecting' })
    this.startTimeout = window.setTimeout(() => this.fail('slow'), 23_000)
    const id = this.leaseId
    try {
      const peers = sidelist.map(side => this.livePeer(side, engine, signal))
      const offers = await Promise.all(peers.map(pc => localDescription(pc, 'offer')))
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
    if (!this.ticket) this.peerEvent({ type: 'ended' })
    this.channel?.close()
    this.room?.close()
  }
}
