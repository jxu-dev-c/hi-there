import { CloudLink } from './cloud'
import { AudioEngine, AudioIssue, rms } from './audio'
import { appendText, readPreferences } from './conversation'
import type { Line, Preferences } from './conversation'
import { isLanguage } from '../shared/protocol'
import type { Mode, Pair, Problem, Update } from '../shared/protocol'

export type Stage = 'idle' | 'opening' | 'invite' | 'paired' | 'connecting'
  | 'live' | 'paused' | 'guest' | 'left'
type Status = { login: boolean, authorized: boolean, configured: boolean }
type Invite = { url: string, qr: string }
interface State {
  stage: Stage
  prefs: Preferences
  status?: Status
  checking: boolean
  loginError?: string
  issue?: Problem
  guest: boolean
  needsTap: boolean
  invite?: Invite
  lines: Line[]
  linePair: Pair
  seconds: number
  input: number
  output: number
}

export class Session {
  private cloud?: CloudLink
  private ticket = new URLSearchParams(location.hash.slice(1)).get('listen')
  private state: State
  private listeners = new Set<() => void>()
  private engine?: AudioEngine
  private wake?: WakeLockSentinel
  private clock?: number
  private generation = 0
  private since = 0
  private elapsed = 0
  private run = 0
  private continuing = false
  private active = false
  private lastMeter = 0
  private peak = 0
  private out = 0

  constructor() {
    const prefs = { ...readPreferences() }
    const params = new URLSearchParams(location.hash.slice(1))
    const login = params.get('login')
    if (login || params.has('activate') || this.ticket) history.replaceState(null, '', location.pathname)
    if (this.ticket) {
      const code = params.get('lang')
      prefs.pair = ['zh', isLanguage(code) ? code : 'en']
      prefs.volume = 0.85
      prefs.mode = 'pair'
    }
    this.state = {
      checking: true,
      loginError: login === 'denied' ? '这个账号没有主机权限，请换用已授权的 Google 账号。'
        : login ? '登录未完成，请重试。' : undefined,
      prefs, guest: !!this.ticket, needsTap: false, stage: this.ticket ? 'guest' : 'idle',
      input: 0, output: 0, seconds: 0, linePair: prefs.pair, lines: [],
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
    } else void this.status()
    document.addEventListener('visibilitychange', this.onHide)
    window.addEventListener('pagehide', this.onHide)
    window.addEventListener('offline', this.onOffline)
    window.addEventListener('online', this.onOnline)
    return () => {
      document.removeEventListener('visibilitychange', this.onHide)
      window.removeEventListener('pagehide', this.onHide)
      window.removeEventListener('offline', this.onOffline)
      window.removeEventListener('online', this.onOnline)
      this.end()
    }
  }
  private onHide = (event: Event) => {
    if (event.type !== 'pagehide' && !document.hidden) return
    if (['idle', 'guest', 'left'].includes(this.state.stage)) return
    if (this.state.guest) return this.problem('hidden')
    if (this.state.stage === 'paused') return
    if (this.state.stage === 'live') this.pause('hidden')
    else this.problem('hidden')
  }
  private onOffline = () => { if (this.cloud) this.problem('offline') }
  private onOnline = () => { if (!this.state.guest) void this.status() }
  private signedOut(loginError?: string) {
    this.end()
    this.clear()
    this.set({ status: { login: true, authorized: false, configured: !!this.state.status?.configured }, loginError })
  }
  async logout() {
    try {
      const res = await fetch('/api/logout', { method: 'POST' })
      if (!res.ok) throw Error()
      this.signedOut()
    } catch { this.set({ issue: 'offline' }) }
  }
  async status() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw Error()
      const status: Status = await res.json()
      if (!status.authorized && this.state.status?.authorized) this.signedOut('登录已过期，请重新登录。')
      this.set({ status, checking: false })
    } catch { this.set({ status: undefined, checking: false }) }
  }
  configure(patch: Partial<Preferences>) {
    const prefs = { ...this.state.prefs, ...patch }
    this.set({ prefs })
    if (!this.state.guest) {
      try { localStorage.setItem('hi-there:preferences', JSON.stringify(prefs)) } catch { /* Memory only. */ }
    }
    if (patch.volume !== undefined) this.engine?.bus?.volume(prefs.volume)
    if (patch.awake !== undefined) this.keepAwake()
  }
  dismiss() { this.set({ issue: undefined }) }
  clear() { this.set({ lines: [] }) }

  async begin({ resume = false } = {}) {
    const { prefs, guest, status, stage } = this.state
    if (!['idle', 'guest', 'paused'].includes(stage)) return
    if (!navigator.onLine) return this.problem('offline')
    if (!guest) {
      if (!status) return void this.status()
      if (!status.authorized) return this.problem('auth')
      if (!status.configured) { void this.status(); return this.set({ issue: 'key' }) }
    }
    this.continuing = resume
    this.releaseAudio()
    const generation = this.generation
    const { mode } = prefs
    this.set({ stage: 'opening', issue: undefined, invite: undefined })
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
      await engine.open(mode, prefs.volume, guest)
      if (generation !== this.generation) return
      if (resume && this.cloud) this.startLive()
      else this.connect(mode)
    } catch (err) {
      if (generation === this.generation) this.problem(err instanceof AudioIssue ? err.code : 'audio')
    }
  }

  private meter(level: number) {
    this.peak = Math.max(this.peak, level)
    const now = performance.now()
    if (now - this.lastMeter < 84) return
    this.set({ input: this.peak, output: this.out })
    this.lastMeter = now
    this.peak = 0
    this.out = 0
  }

  private startLive() {
    if (this.cloud && this.engine) return void this.cloud.start(this.engine)
    this.connect(this.state.prefs.mode)
  }
  private connect(mode: Mode) {
    this.disconnect()
    if (!this.engine) return this.problem('offline')
    if (!this.ticket && !window.RTCPeerConnection) return this.problem('audio')
    this.set({ stage: 'connecting' })
    const link: CloudLink = new CloudLink({ mode, pair: this.state.prefs.pair }, this.ticket, {
      event: msg => { if (this.cloud === link) this.event(msg) },
      play: frame => {
        if (this.cloud === link && this.active) this.play(new Int16Array(frame))
      },
    })
    this.cloud = link
    link.open(this.engine)
  }
  unlock() { this.engine?.unlock() }
  private play(pcm: Int16Array) {
    if (this.state.guest && !this.engine?.canPlay) return
    this.out = Math.max(this.out, rms(pcm))
    if (this.state.guest) this.meter(0)
    try { this.engine?.bus?.play(pcm) } catch { this.problem('slow') }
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
        this.end()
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
    if (this.state.guest) {
      this.stopClock()
      this.engine?.bus?.clear()
    } else this.releaseAudio()
    this.set({ stage: 'paused', issue: reason, input: 0, output: 0 })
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
    this.generation++
    this.engine?.close()
    this.engine = undefined
    this.peak = 0
    this.out = 0
  }
  private problem(issue: Problem) {
    const { stage, guest } = this.state
    if (issue === 'auth' && !guest) {
      return this.signedOut('登录已过期，请重新登录。')
    }
    const inCall = this.continuing || stage === 'live' || stage === 'paused'
    this.releaseAudio()
    this.disconnect()
    this.set({
      issue, stage: guest ? 'left' : inCall ? 'paused' : 'idle',
      input: 0, output: 0, invite: undefined,
    })
  }
  cancel() {
    this.releaseAudio()
    this.disconnect()
    this.set({ stage: this.state.guest ? 'left' : this.continuing ? 'paused' : 'idle', issue: undefined, invite: undefined })
  }
  end() {
    this.releaseAudio()
    this.disconnect()
    this.continuing = false
    this.set({
      stage: this.state.guest ? 'left' : 'idle', issue: undefined,
      invite: undefined, input: 0, output: 0,
    })
  }
}
