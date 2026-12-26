import { FRAME_SAMPLES, listenerSide, sidelist, validConfig } from '../shared/protocol'
import type { Config, DeviceRole, Problem, Side, Update } from '../shared/protocol'
import type { AudioEngine } from './audio'
import type { Access, Grant, PendingInvite } from '../shared/relay'
import { ListenerRelay } from './relay'

type Hooks = {
  event: (event: Update) => void
  play: (frame: ArrayBuffer) => void
  silence: () => void
}
type Peer = { pc: RTCPeerConnection, data: RTCDataChannel, mic: MediaStreamTrack, ready: boolean }

class ConnectionIssue extends Error {
  constructor(public code: Problem) { super(code) }
}
async function request(route: 'rtc' | 'room', body: object, signal?: AbortSignal) {
  const res = await fetch('/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', cache: 'no-store', body: JSON.stringify(body), signal,
    keepalive: 'action' in body && (body.action === 'release' || body.action === 'revoke'),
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
  private grant?: Grant
  private authorizeMic = false
  private pickupTimer?: number
  private renewAt = 0
  private confirmed = false
  private streams: Peer[] = []
  private relay?: ListenerRelay
  private gone = false
  private run?: AbortController
  private join = new AbortController()
  private startTimeout?: number
  private pairingTimeout?: number
  private heartbeat?: number
  private silence?: number
  private leaseId: string = crypto.randomUUID()
  private leaseClosed: Promise<unknown> = Promise.resolve()
  private prepared = false
  private running = false

  constructor(private config: Config, private ticket: string | null, private hooks: Hooks) {}
  openRoom(role: DeviceRole = 'host') {
    this.pairingTimeout = window.setTimeout(() => this.fail('pairing'), this.ticket ? 26_000 : 183_000)
    void this.pair(role).catch(e => this.fail(e instanceof ConnectionIssue ? e.code : 'missingPeer'))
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
      this.renewPermission()
      if (this.grant?.role === 'guest' && this.running && data.byteLength === FRAME_SAMPLES * 2) this.hooks.play(data)
      return
    }
    let event: Update
    try { event = JSON.parse(data) } catch { return }
    if (event.type === 'paused') {
      this.stopStreams()
      this.hooks.event(event)
      return
    }
    const { mode } = this.config
    if (mode === 'pocket') {
      if (this.grant?.role === 'guest' && event.type === 'check') {
        if (this.running) {
          this.stopStreams()
          this.hooks.event({ type: 'standby' })
        }
        this.peerEvent({ type: this.confirmed ? 'headphones' : 'recheck' })
        return
      }
      if (this.grant?.role === 'guest' && event.type === 'standby') {
        this.stopStreams()
        this.hooks.event(event)
        return
      }
      if (this.grant?.role === 'host' && event.type === 'recheck') {
        this.stopStreams()
        this.hooks.event(event)
        return
      }
    }
    if (this.grant?.role !== 'guest') {
      if (mode === 'pocket' && event.type === 'headphones') {
        if (this.running) this.peerEvent({ type: 'ready', pair: this.config.pair })
        else this.hooks.event(event)
      }
      return
    }
    if (event.type === 'ready') {
      if (this.running || (mode === 'pocket' && !this.confirmed)) return
      // A pocket invitation is issued before the final language selection.
      const pair = mode === 'pocket' ? event.pair : this.config.pair
      if (!validConfig({ mode, pair })) return this.fail('invalid')
      this.running = true
      this.hooks.event({ type: 'ready', pair })
    } else if (event.type === 'connecting'
      || (event.type === 'caption' && event.side === listenerSide(mode) && typeof event.delta === 'string')) this.hooks.event(event)
  }

  private async pair(role: DeviceRole) {
    const body = this.ticket ? { action: 'join', ticket: this.ticket } : { action: 'create', config: this.config, role }
    const invite = await request('room', body, this.join.signal) as Access | PendingInvite
    if (this.gone) return
    const { mode, pair, ticket } = invite
    if (mode !== this.config.mode) return this.fail('pairing')
    if (ticket) {
      const url = location.origin + '/#listen=' + ticket + '&lang=' + pair[listenerSide(mode)]
        + (mode === 'pocket' ? '&mode=pocket' : '')
      const { default: QRCode } = await import('qrcode')
      const qr = await QRCode.toDataURL(url, { width: 480, margin: 3 })
      if (this.gone) return
      this.hooks.event({ type: 'invite', url, qr, needsOwner: 'pickup' in invite })
    }
    if ('pickup' in invite) return this.claim(invite.pickup)
    this.attach(invite)
  }

  private async claim(pickup: string) {
    const access = await request('room', { action: 'claim', pickup }, this.join.signal) as Access | undefined
    if (this.gone) return
    if (access) return this.attach(access)
    this.pickupTimer = window.setTimeout(() => {
      void this.claim(pickup).catch(() => this.fail('offline'))
    }, 1200)
  }

  get pairing(): Access | undefined {
    if (!this.grant || this.config.mode !== 'pocket') return
    return { ...this.config, grant: this.grant, authorizeMic: this.authorizeMic }
  }

  attach({ grant, pair, mode, authorizeMic }: Access) {
    this.grant = grant
    this.authorizeMic = !!authorizeMic
    if (mode === 'pocket' && grant.role === 'host') this.leaseId = grant.room
    this.config.pair = pair
    this.relay = new ListenerRelay(grant, {
      paired: () => {
        clearTimeout(this.pairingTimeout)
        this.hooks.event({ type: 'paired', pair: this.config.pair, role: grant.role })
        if (mode === 'pocket') {
          if (grant.role === 'host') this.peerEvent({ type: 'check' })
          else this.peerEvent({ type: this.confirmed ? 'headphones' : 'recheck' })
        }
      },
      away: mode === 'pocket' ? () => {
        this.stopStreams()
        this.hooks.event({ type: 'away' })
      } : undefined,
      silence: () => {
        if (this.gone) return
        this.renewPermission()
        this.hooks.silence()
      },
      data: payload => this.listenerData(payload),
      fail: code => {
        if ((mode === 'pocket' || grant.role === 'guest') && code === 'missingPeer') this.hooks.event({ type: 'ended' })
        else this.fail(code)
      },
    })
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
        if (side === listenerSide(this.config.mode)) this.relay?.send(frame)
        else this.hooks.play(frame)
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
        const ready = { type: 'ready', pair: this.config.pair } as const
        this.peerEvent(ready)
        this.hooks.event(ready)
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
        if (this.config.mode !== 'text' && side === listenerSide(this.config.mode)) this.peerEvent(event)
        else this.hooks.event(event)
      }
    }
    return pc
  }

  get headphonesReady() { return this.confirmed }
  get authorizesMic() { return this.authorizeMic }

  keepPlaying() { this.relay?.keepPlaying() }

  // The listener may be locked. Renew from incoming WSS frames as well
  // as playback, independently of throttled background browser timers.
  private renewPermission() {
    if (!this.authorizeMic || !this.confirmed || Date.now() < this.renewAt) return
    this.renewAt = Date.now() + 120_000
    void request('room', { action: 'allow', grant: this.grant }, this.join.signal)
      .catch(() => { this.renewAt = Date.now() + 5000 })
  }

  async confirmHeadphones(stillListening: () => boolean) {
    if (this.grant?.role !== 'guest') return
    if (this.authorizeMic) {
      try {
        await request('room', { action: 'allow', grant: this.grant }, this.join.signal)
        if (this.gone) return
        this.renewAt = Date.now() + 120_000
      } catch { return this.fail('offline') }
    }
    if (!stillListening()) return this.revokePermission()
    this.confirmed = true
    this.peerEvent({ type: 'headphones' })
  }

  recheck() {
    this.stopStreams()
    this.confirmed = false
    this.revokePermission()
    this.peerEvent({ type: 'recheck' })
  }

  standby() {
    this.stopStreams()
    this.peerEvent({ type: 'standby' })
  }

  private get callAccess() {
    return { id: this.leaseId, grant: this.config.mode === 'pocket' ? this.grant : undefined }
  }

  async start(engine: AudioEngine, pair: Config['pair']) {
    if (this.gone || this.grant?.role === 'guest' || this.run) return
    if (this.config.mode !== 'text' && !this.relay) return this.fail('missingPeer')
    this.config.pair = pair
    const { signal } = this.run = new AbortController()
    this.hooks.event({ type: 'connecting' })
    this.peerEvent({ type: 'connecting' })
    this.startTimeout = window.setTimeout(() => this.fail('slow'), 23_000)
    try {
      const peers = sidelist.map(side => this.livePeer(side, engine, signal))
      const offers = await Promise.all(peers.map(pc => localDescription(pc)))
      await this.leaseClosed
      if (signal.aborted) return
      this.prepared = true
      const { answers } = await request('rtc', { action: 'start', ...this.callAccess, config: this.config, offers }, signal)
      if (signal.aborted) return
      this.heartbeat = window.setInterval(() => {
        void request('rtc', { action: 'heartbeat', ...this.callAccess }, signal).catch(e => {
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
      this.leaseClosed = request('rtc', { action: 'release', ...this.callAccess }, AbortSignal.timeout(3000)).catch(() => {})
    }
  }
  pause() {
    this.peerEvent({ type: 'paused' })
    this.stopStreams()
  }
  close(leave = true) {
    if (this.gone) return
    this.gone = true
    this.stopStreams()
    clearTimeout(this.pairingTimeout)
    clearTimeout(this.pickupTimer)
    this.join.abort()
    this.revokePermission()
    this.relay?.close(leave)
  }
  private revokePermission() {
    if (!this.authorizeMic || !this.renewAt) return
    this.renewAt = 0
    void request('room', { action: 'revoke', grant: this.grant }).catch(() => {})
  }
}
