import { CloudLink } from './cloud'
import { AudioEngine, AudioIssue, rms } from './audio'
import type { Levels, Microphone } from './audio'
import { appendText, readPreferences } from './conversation'
import type { Line, Preferences } from './conversation'
import { isLanguage } from '../shared/protocol'
import type { Mode, Pair, Problem, Side, Update } from '../shared/protocol'

export type Stage = 'idle' | 'opening' | 'check' | 'invite' | 'paired' | 'connecting'
  | 'live' | 'paused' | 'guest' | 'left'
type Status = { authorized: boolean, configured: boolean }
type Invite = { url: string, qr: string }
interface State {
  stage: Stage
  prefs: Preferences
  status?: Status
  issue?: Problem
  guest: boolean
  needsTap: boolean
  invite?: Invite
  speaking?: Side
  tested: number
  stereo: boolean
  microphones: Microphone[]
  selected: string
  lines: Line[]
  linePair: Pair
  seconds: number
  input: number
  output: Levels
  review: boolean
}

export class Session {
  private activation = new URLSearchParams(location.hash.slice(1)).get('activate')
  private cloud?: CloudLink
  private ticket = new URLSearchParams(location.hash.slice(1)).get('listen')
  private state: State
  private listeners = new Set<() => void>()
  private engine?: AudioEngine
  private wake?: WakeLockSentinel
  private timers: number[] = []
  private clock?: number
  private generation = 0
  private since = 0
  private elapsed = 0
  private run = 0
  private continuing = false
  private testOnly = false
  private active = false
  private lastMeter = 0
  private peak = 0
  private out: Levels = [0, 0]
  private checkedUntil = 0
  private checkedRoute = ''

  constructor() {
    const prefs = { ...readPreferences() }
    if (this.activation) history.replaceState(null, '', location.pathname)
    if (this.ticket) {
      const code = new URLSearchParams(location.hash.slice(1)).get('lang')
      prefs.pair = ['zh', isLanguage(code) ? code : 'en']
      prefs.volumes = [0.85, 0.85]
      history.replaceState(null, '', location.pathname)
      prefs.mode = 'pair'
    }
    this.state = {
      prefs, guest: !!this.ticket, needsTap: false, stage: this.ticket ? 'guest' : 'idle',
      input: 0, output: [0, 0], seconds: 0, linePair: prefs.pair, lines: [],
      tested: 0, stereo: true, microphones: [], selected: '', review: false,
    }
  }
  get = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
  mount() {
    if (this.ticket) {
      // Enter the room immediately from the scanned URL. Do not await a Play gesture.
      void this.begin()
    } else if (this.activation) {
      const token = this.activation
      this.activation = null
      void fetch('/api/pair', { method: 'POST', body: token }).then(async r => {
        if (r.ok) await this.status()
        else this.problem('auth')
      }).catch(() => this.problem('offline'))
    } else void this.status()
    document.addEventListener('visibilitychange', this.onHide)
    navigator.mediaDevices?.addEventListener('devicechange', this.forgetRoute)
    window.addEventListener('pagehide', this.onHide)
    window.addEventListener('offline', this.onOffline)
    window.addEventListener('online', this.onOnline)
    return () => {
      document.removeEventListener('visibilitychange', this.onHide)
      navigator.mediaDevices?.removeEventListener('devicechange', this.forgetRoute)
      window.removeEventListener('pagehide', this.onHide)
      window.removeEventListener('offline', this.onOffline)
      window.removeEventListener('online', this.onOnline)
      this.end(false)
    }
  }
  private forgetRoute = () => { this.checkedRoute = '' }
  private onHide = (event: Event) => {
    if (event.type !== 'pagehide' && !document.hidden) return
    this.forgetRoute()
    if (['idle', 'guest', 'left'].includes(this.state.stage)) return
    if (this.state.guest) return this.problem('hidden')
    if (this.state.stage === 'paused') return
    if (this.state.stage === 'live') this.pause('hidden')
    else this.problem('hidden')
  }
  private onOffline = () => { if (this.cloud) this.problem('offline') }
  private onOnline = () => { void this.status() }
  private async status() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      if (!res.ok) return
      this.set({ status: await res.json() })
    } catch { this.set({ status: undefined }) }
  }
  configure(patch: Partial<Preferences>) {
    const prefs = { ...this.state.prefs, ...patch }
    this.set({ prefs })
    if (!this.state.guest) {
      try { localStorage.setItem('hi-there:preferences', JSON.stringify(prefs)) } catch { /* Memory only. */ }
    }
    if (patch.volumes) this.engine?.bus?.volume(prefs.volumes)
    if (patch.awake !== undefined) this.keepAwake()
  }
  dismiss() { this.set({ issue: undefined }) }
  clear() { this.set({ lines: [], review: false }) }
  reviewed() { this.set({ review: false }) }

  async begin({ test = false, resume = false, recheck = false } = {}) {
    const { prefs, guest, status, stage } = this.state
    if (!['idle', 'guest', 'paused', 'check'].includes(stage)) return
    if (!test && !navigator.onLine) return this.problem('offline')
    if (!guest && !test && !recheck) {
      if (status && !status.authorized) return this.set({ issue: 'auth' })
      if (status && !status.configured) { void this.status(); return this.set({ issue: 'key' }) }
    }
    this.testOnly = test
    this.continuing = resume
    this.releaseAudio()
    const generation = this.generation
    const mode = test ? 'stereo' : prefs.mode
    this.set({ stage: 'opening', issue: undefined, invite: undefined, tested: 0, speaking: undefined, review: false })
    const engine = this.engine = new AudioEngine({
      frame: level => {
        if (generation !== this.generation) return
        this.meter(level)
      },
      blocked: needsTap => {
        if (generation === this.generation) this.set({ needsTap })
      },
      interrupt: code => {
        if (generation === this.generation) this.problem(code)
      },
    })
    try {
      await engine.open(mode, prefs.volumes, guest, prefs.mic)
      if (!this.state.status && !test) await this.status()
      if (generation !== this.generation) return
      this.set({ microphones: engine.devices, selected: engine.selected, stereo: !!engine.bus?.stereo })
      if (guest) return this.connect('pair')
      if (mode === 'stereo') {
        // Only reuse a successful check across an explicit pause on a known, unchanged route.
        if (!recheck && resume && Date.now() < this.checkedUntil && this.checkedRoute && engine.route === this.checkedRoute && engine.bus?.stereo) {
          return this.startLive()
        }
        this.set({ stage: 'check' })
        if (engine.bus?.stereo) this.sequence()
      } else if (resume && this.cloud) this.startLive()
      else this.connect(mode)
    } catch (err) {
      if (generation === this.generation) this.problem(err instanceof AudioIssue ? err.code : 'audio')
    }
  }

  private meter(level: number) {
    this.peak = Math.max(this.peak, level)
    const now = performance.now()
    if (now - this.lastMeter < 84) return
    this.set({ input: this.peak, output: [...this.out] })
    this.lastMeter = now
    this.peak = 0
    this.out = [0, 0]
  }

  private sequence() {
    this.cancelSounds()
    this.timers.push(window.setTimeout(() => this.chirp(0), 360))
    this.timers.push(window.setTimeout(() => this.chirp(1), 1450))
  }
  private chirp(side: Side) {
    if (this.state.stage !== 'check') return
    this.set({ speaking: side })
    this.engine?.bus?.check(side)
    this.timers.push(window.setTimeout(() => {
      this.set({ speaking: undefined, tested: this.state.tested | (1 << side) })
    }, side === 0 ? 530 : 780))
  }
  replay(side: Side) {
    this.cancelSounds()
    this.chirp(side)
  }
  private cancelSounds() {
    this.timers.forEach(t => clearTimeout(t))
    this.timers = []
    this.engine?.bus?.clear()
  }
  changeMic(mic: string) {
    this.configure({ mic })
    void this.begin({ test: this.testOnly, resume: this.continuing, recheck: true })
  }
  checked() {
    if (this.state.stage !== 'check' || this.state.tested !== 3 || !this.state.stereo) return
    this.cancelSounds()
    if (this.testOnly) {
      const { status } = this.state
      if (status && !status.authorized) { this.cancel(); this.set({ issue: 'auth' }); return }
      if (status && !status.configured) { this.cancel(); this.set({ issue: 'key' }); return }
      this.testOnly = false
    }
    this.checkedRoute = this.engine?.route || ''
    this.startLive()
  }
  isTest() { return this.testOnly }
  private startLive() {
    if (this.cloud && this.engine) return void this.cloud.start(this.engine)
    this.connect(this.state.prefs.mode)
  }
  private connect(mode: Mode) {
    this.disconnect()
    if (!this.engine || !this.state.status) return this.problem('offline')
    if (!this.ticket && !window.RTCPeerConnection) return this.problem('audio')
    this.set({ stage: 'connecting' })
    const link: CloudLink = new CloudLink({ mode, pair: this.state.prefs.pair }, this.ticket, {
      event: msg => { if (this.cloud === link) this.event(msg) },
      play: (side, frame) => {
        if (this.cloud === link && this.active) this.play(side, new Int16Array(frame))
      },
    })
    this.cloud = link
    link.open(this.engine)
  }
  unlock() { this.engine?.unlock() }
  private play(side: Side, pcm: Int16Array) {
    if (this.state.guest && !this.engine?.canPlay) return
    this.out[side] = Math.max(this.out[side], rms(pcm))
    if (this.state.guest) this.meter(0)
    try { this.engine?.bus?.play(side, pcm) } catch { this.problem('slow') }
  }
  private event(msg: Update) {
    const { guest, prefs } = this.state
    switch (msg.type) {
      case 'invite':
        this.set({ stage: 'invite', invite: msg })
        break
      case 'paired':
        this.set({ stage: 'paired', invite: undefined, prefs: { ...prefs, pair: msg.pair } })
        if (!guest) this.startLive()
        break
      case 'connecting':
        if (this.engine) this.set({ stage: 'connecting' })
        break
      case 'ready':
        if (!this.engine || document.hidden) { this.pause('hidden'); return }
        if (!this.continuing) {
          this.elapsed = 0
          this.set({ lines: [], seconds: 0, linePair: prefs.pair })
        }
        this.continuing = true
        this.active = true
        this.run++
        this.since = Date.now()
        this.set({ stage: 'live', issue: undefined })
        this.clock = window.setInterval(() => this.set({ seconds: this.seconds() }), 500)
        this.keepAwake()
        break
      case 'source':
      case 'caption':
        if (this.active) this.set({ lines: appendText(this.state.lines, msg, this.run, this.seconds()) })
        break
      case 'paused':
        if (this.state.stage === 'live' || this.state.guest) this.pauseLocal()
        break
      case 'ended':
        this.end(!guest)
        break
      case 'error':
        this.problem(msg.code)
        break
    }
  }
  private seconds() {
    return Math.floor((this.elapsed + (this.active ? Date.now() - this.since : 0)) / 1000)
  }
  private keepAwake() {
    if (!this.active || !this.state.prefs.awake) {
      void this.wake?.release().catch(() => {})
      this.wake = undefined
    } else if (!this.wake && navigator.wakeLock) {
      void navigator.wakeLock.request('screen').then(lock => {
        if (!this.active || !this.state.prefs.awake) { void lock.release(); return }
        this.wake = lock
        lock.onrelease = () => { if (this.wake === lock) this.wake = undefined }
      }).catch(() => {})
    }
  }
  pause(reason?: Problem) {
    if (!this.active && this.state.stage !== 'connecting') return
    this.cloud?.pause()
    this.pauseLocal(reason)
  }
  private pauseLocal(reason?: Problem) {
    if (reason) this.forgetRoute()
    this.checkedUntil = Date.now() + 30_000
    if (this.state.guest) {
      this.stopClock()
      this.engine?.bus?.clear()
    } else this.releaseAudio()
    this.set({ stage: 'paused', issue: reason, input: 0, output: [0, 0] })
  }
  private stopClock() {
    if (this.active) {
      this.elapsed += Date.now() - this.since
      this.set({ seconds: Math.floor(this.elapsed / 1000) })
    }
    this.active = false
    clearInterval(this.clock)
    this.keepAwake()
  }
  private disconnect() {
    this.cloud?.close()
    this.cloud = undefined
  }
  private releaseAudio() {
    this.stopClock()
    this.cancelSounds()
    this.generation++
    this.engine?.close()
    this.engine = undefined
    this.peak = 0
    this.out = [0, 0]
  }
  private problem(issue: Problem) {
    const { stage, guest } = this.state
    const inCall = this.continuing || stage === 'live' || stage === 'paused'
    this.releaseAudio()
    this.disconnect()
    this.checkedRoute = ''
    this.set({
      issue, stage: guest ? 'left' : inCall ? 'paused' : 'idle',
      input: 0, output: [0, 0], invite: undefined, speaking: undefined,
    })
  }
  cancel() {
    this.releaseAudio()
    this.disconnect()
    this.set({ stage: this.state.guest ? 'left' : this.continuing ? 'paused' : 'idle', issue: undefined, invite: undefined })
  }
  end(review = true) {
    this.releaseAudio()
    this.disconnect()
    this.continuing = false
    this.checkedRoute = ''
    this.set({
      stage: this.state.guest ? 'left' : 'idle', issue: undefined, speaking: undefined,
      review: review && this.state.lines.length > 0, invite: undefined, input: 0, output: [0, 0],
    })
  }
}
