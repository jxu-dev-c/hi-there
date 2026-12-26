import { CloudLink } from './cloud'
import { AudioEngine, AudioIssue, rms } from './audio'
import { appendText, readPreferences } from './conversation'
import type { Line, Preferences } from './conversation'
import type { Access } from '../shared/relay'
import { isLanguage, validConfig } from '../shared/protocol'
import type { DeviceRole, Mode, Pair, Problem, Update } from '../shared/protocol'

const pocketKey = 'hi-there:pocket'
function savedPocket(): Access | undefined {
  try {
    const saved: Access = JSON.parse(localStorage.getItem(pocketKey) || 'null')
    if (validConfig(saved) && saved.mode === 'pocket' && ['host', 'guest'].includes(saved.grant?.role)
      && typeof saved.grant.room === 'string' && typeof saved.grant.proof === 'string') return saved
  } catch { /* Private storage may be unavailable. */ }
}

export type Stage = 'waiting' | 'idle' | 'opening' | 'roles' | 'pairing' | 'invite' | 'paired' | 'connecting'
  | 'testing' | 'tested' | 'armed' | 'live' | 'paused' | 'guest' | 'left'
type Status = { login: boolean, authorized: boolean, configured: boolean }
type Invite = Extract<Update, { type: 'invite' }>
interface State {
  stage: Stage
  prefs: Preferences
  status?: Status
  checking: boolean
  loginError?: string
  quick?: boolean
  issue?: Problem
  guest: boolean
  needsTap: boolean
  invite?: Invite
  role?: DeviceRole
  lines: Line[]
  linePair: Pair
  seconds: number
  input: number
  output: number
}

export class Session {
  private cloud?: CloudLink
  private pocket?: Access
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
    if (!this.ticket && prefs.mode === 'pocket') this.pocket = savedPocket()
    if (this.pocket) prefs.pair = this.pocket.pair
    const params = new URLSearchParams(location.hash.slice(1))
    const login = params.get('login')
    if (login || params.has('activate')) history.replaceState(null, '', location.pathname)
    if (this.ticket) {
      const code = params.get('lang')
      prefs.mode = params.get('mode') === 'pocket' ? 'pocket' : 'pair'
      prefs.pair = prefs.mode === 'pocket' ? [isLanguage(code) ? code : 'zh', 'en'] : ['zh', isLanguage(code) ? code : 'en']
      prefs.volume = 0.85
      history.replaceState(null, '', location.pathname)
    }
    this.state = {
      checking: true,
      loginError: login === 'denied' ? '这个账号没有主机权限，请换用已授权的 Google 账号。'
        : login ? '登录未完成，请重试。' : undefined,
      prefs, guest: !!this.ticket || this.pocket?.grant.role === 'guest', needsTap: false, stage: this.pocket ? 'waiting' : this.ticket ? 'guest' : 'idle',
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
      if (this.state.prefs.mode === 'pocket') this.pairPocket()
      else void this.begin()
    } else void this.status()
    const restore = () => {
      if (this.pocket && !this.cloud) this.connect('pocket')
    }
    restore()
    window.addEventListener('pageshow', restore)
    document.addEventListener('visibilitychange', this.onHide)
    // A camera or shared link may reuse the open tab and change only its fragment.
    const onInvite = () => {
      const params = new URLSearchParams(location.hash.slice(1))
      if ((this.state.quick || ['idle', 'roles', 'invite', 'left', 'waiting'].includes(this.state.stage)) && params.get('listen')) location.reload()
    }
    window.addEventListener('hashchange', onInvite)
    onInvite() // The navigation may have occurred between construction and mount.
    window.addEventListener('pagehide', this.onHide)
    window.addEventListener('offline', this.onOffline)
    window.addEventListener('online', this.onOnline)
    return () => {
      window.removeEventListener('pageshow', restore)
      document.removeEventListener('visibilitychange', this.onHide)
      window.removeEventListener('hashchange', onInvite)
      window.removeEventListener('pagehide', this.onHide)
      window.removeEventListener('offline', this.onOffline)
      window.removeEventListener('online', this.onOnline)
      this.releaseAudio()
      this.disconnect(false)
    }
  }
  private get pocketListener() {
    return this.state.guest && this.state.prefs.mode === 'pocket'
  }
  private onHide = (event: Event) => {
    if (this.pocket && event.type === 'pagehide') return this.suspendPocket()
    if (event.type !== 'pagehide' && (!document.hidden || this.pocketListener)) return
    if (this.pocket && ['waiting','paired','armed'].includes(this.state.stage)) return
    if (this.state.quick || ['idle', 'guest', 'left'].includes(this.state.stage)) return
    if (this.state.guest) return this.problem('hidden')
    if (this.state.stage === 'paused') return
    if (this.state.stage === 'live') this.pause('hidden')
    else this.problem('hidden')
  }
  private onOffline = () => {
    if (this.pocket) this.suspendPocket()
    else if (this.cloud) this.problem('offline')
  }
  private suspendPocket() {
    if (this.pocketListener) this.cloud?.recheck()
    else this.cloud?.standby()
    this.releaseAudio()
    this.disconnect(false)
    this.set({ stage: 'waiting' })
  }
  private onOnline = () => {
    void this.status()
    if (this.pocket && !this.cloud) this.connect('pocket')
  }
  private remember(access: Access) {
    this.pocket = access
    try {
      localStorage.setItem(pocketKey, JSON.stringify(access))
      // A scanner can have a different default mode on this browser.
      const prefs = readPreferences()
      if (prefs.mode !== 'pocket') localStorage.setItem('hi-there:preferences', JSON.stringify({ ...prefs, mode: 'pocket' }))
    } catch { /* Memory only. */ }
  }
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
    const changeMode = patch.mode && patch.mode !== this.state.prefs.mode
    if (changeMode) {
      if (this.pocket) {
        this.suspendPocket()
        this.pocket = undefined
        this.ticket = null
        this.set({ stage: 'idle', guest: false, role: undefined })
      } else this.end()
      if (patch.mode === 'pocket') this.pocket = savedPocket()
    }
    const prefs = { ...this.state.prefs, ...patch }
    if (changeMode && this.pocket) prefs.pair = this.pocket.pair
    this.set({ prefs })
    if (this.pocket && patch.pair) this.remember({ ...this.pocket, pair: prefs.pair })
    if (!this.state.guest && !this.ticket) {
      try { localStorage.setItem('hi-there:preferences', JSON.stringify(prefs)) } catch { /* Memory only. */ }
    }
    if (changeMode && this.pocket) this.connect('pocket')
    if (patch.volume !== undefined) this.engine?.bus?.volume(prefs.volume)
    if (patch.awake !== undefined) this.keepAwake()
  }
  dismiss() { this.set({ issue: undefined }) }
  clear() { this.set({ lines: [] }) }

  // Pairing and the earphone check require neither a microphone nor a paid call.
  chooseDevice() {
    if (this.state.stage === 'idle') this.set({ stage: 'roles' })
  }
  pairPocket(role?: DeviceRole) {
    const { prefs, stage, status, guest } = this.state
    if (prefs.mode !== 'pocket' || !['roles', 'pairing', 'invite', 'guest'].includes(stage)) return
    if (!guest && (!role || role === this.state.role)) return
    if (!navigator.onLine) return this.problem('offline')
    if (!guest && status && !status.configured) return this.problem('key')
    this.set({ role, invite: undefined })
    this.connect('pocket')
  }
  private createEngine(generation: number) {
    return this.engine = new AudioEngine({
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
  }
  async testHeadphones() {
    if (!this.pocketListener || !['paired', 'tested'].includes(this.state.stage)) return
    this.set({ stage: 'testing', issue: undefined })
    const generation = this.generation
    try {
      let engine = this.engine
      if (!engine) {
        engine = this.createEngine(generation)
        await engine.open('pocket', this.state.prefs.volume, true)
      }
      if (generation !== this.generation) return
      this.cloud?.keepPlaying()
      await engine.testTone()
      if (generation !== this.generation) return
      this.set({ stage: 'tested' })
    } catch {
      if (generation === this.generation) this.problem('audio')
    }
  }
  confirmHeadphones() {
    if (!this.pocketListener || this.state.stage !== 'tested' || !this.engine?.canPlay) return
    this.cloud?.confirmHeadphones()
    this.set({ stage: 'armed' })
  }

  async begin({ resume = false } = {}) {
    const { prefs, guest, status, stage } = this.state
    if (prefs.mode === 'pocket') {
      if (guest || !this.cloud || (stage !== 'armed' && stage !== 'paused')) return
    } else if (!['idle', 'guest', 'paused'].includes(stage)) return
    if (!navigator.onLine) return this.problem('offline')
    if (!guest) {
      if (prefs.mode !== 'pocket' && !status?.authorized) return this.problem('auth')
      if (status && !status.configured) { void this.status(); return this.set({ issue: 'key' }) }
    }
    if (!guest && !window.RTCPeerConnection) return this.problem('audio')
    this.continuing = resume
    this.releaseAudio()
    const generation = this.generation
    const { mode } = prefs
    this.set({ stage: 'opening', issue: undefined, quick: false })
    const engine = this.createEngine(generation)
    try {
      await engine.open(mode, prefs.volume, guest)
      if (generation !== this.generation) return
      if (this.cloud) this.startLive()
      else this.connect(mode)
    } catch (err) {
      if (generation !== this.generation) return
      const issue = err instanceof AudioIssue ? err.code : 'audio'
      // A denied microphone request doesn't invalidate a checked earpiece.
      if (mode === 'pocket' && !resume && issue === 'permission') {
        this.releaseAudio()
        this.set({ stage: 'armed', issue })
      } else this.problem(issue)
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
    if (!this.cloud || !this.engine) return this.problem('offline')
    void this.cloud.start(this.engine, this.state.prefs.pair)
  }
  private connect(mode: Mode) {
    this.disconnect()
    if (mode !== 'pocket' && !this.engine) return this.problem('offline')
    this.set({ stage: this.pocket ? 'waiting' : mode === 'pocket' ? 'pairing' : 'connecting' })
    const link: CloudLink = new CloudLink({ mode, pair: this.state.prefs.pair }, this.ticket, {
      event: msg => { if (this.cloud === link) this.event(msg) },
      silence: () => {
        if (this.cloud === link && this.pocketListener && this.engine?.canPlay) this.engine.bus?.standby()
      },
      play: frame => {
        if (this.cloud === link && this.active) this.play(new Int16Array(frame))
      },
    })
    this.cloud = link
    if (this.pocket) link.attach(this.pocket)
    else if (mode === 'text') this.startLive()
    else link.openRoom(this.state.role)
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
        if (!this.pocket && this.cloud?.pairing) this.remember(this.cloud.pairing)
        if (prefs.mode === 'pair' && this.state.quick) {
          this.set({ stage: guest ? 'paired' : 'idle' })
          break
        }
        this.set({ stage: 'paired', guest: msg.role === 'guest', prefs: { ...prefs, pair: this.pocket?.pair ?? msg.pair } })
        if (this.pocketListener && this.engine?.canPlay) {
          this.cloud?.keepPlaying()
          if (this.cloud?.headphonesReady) this.set({ stage: 'armed' })
        }
        if (msg.role === 'host' && prefs.mode === 'pair') this.startLive()
        break
      case 'away':
        if (!this.pocket) {
          if (this.state.quick) this.set({ stage: 'invite' })
          else this.problem('missingPeer')
          return
        }
        if (guest) {
          this.stopClock()
          this.engine?.bus?.clear()
        } else this.releaseAudio()
        this.set({ stage: 'waiting', input: 0, output: 0 })
        break
      case 'recheck':
        if (this.pocket && !guest) {
          this.releaseAudio()
          this.set({ stage: 'paired', input: 0, output: 0 })
        }
        break
      case 'standby':
        if (guest) {
          this.stopClock()
          this.continuing = false
          this.engine?.bus?.clear()
          if (prefs.mode === 'pair') this.set({ stage: 'paired', output: 0, quick: true })
          else if (this.cloud?.headphonesReady) this.set({ stage: 'armed', output: 0, quick: true })
        }
        break
      case 'headphones':
        if (!guest && this.state.stage === 'paired') this.set({ stage: 'armed' })
        break
      case 'connecting':
        if (this.engine) this.set({ stage: 'connecting' })
        break
      case 'ready':
        if (!this.engine || (document.hidden && !this.pocketListener)) { this.pause('hidden'); return }
        if (guest) this.set({ prefs: { ...prefs, pair: msg.pair } })
        if (!this.continuing) {
          this.elapsed = 0
          this.set({ lines: [], seconds: 0, linePair: msg.pair })
        }
        this.continuing = true
        this.active = true
        this.run++
        this.since = Date.now()
        this.set({ stage: 'live', issue: undefined, quick: false })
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
    if (!this.active || !this.state.prefs.awake || this.pocketListener) {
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
  private disconnect(leave = true) {
    this.cloud?.close(leave)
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
    if (issue === 'auth' && !guest) return this.signedOut('登录已过期，请重新登录。')
    if (issue === 'pairing' || this.state.quick) {
      this.end()
      if (issue === 'pairing') this.set({ issue })
      return
    }
    if (this.pocket && this.cloud && issue !== 'invalid' && issue !== 'missingPeer') {
      if (guest) {
        this.cloud.recheck()
        this.releaseAudio()
        this.set({ stage: 'paired', issue, output: 0 })
      } else {
        this.cloud.standby()
        this.releaseAudio()
        this.set({ stage: 'armed', issue, input: 0, output: 0 })
      }
      return
    }
    if (this.state.prefs.mode === 'pocket') {
      this.end()
      this.set({ issue })
      return
    }
    const inCall = this.continuing || stage === 'live' || stage === 'paused'
    this.releaseAudio()
    this.disconnect()
    this.set({
      issue, stage: guest ? 'left' : inCall ? 'paused' : 'idle',
      input: 0, output: 0, invite: undefined,
    })
  }
  finish() {
    if (!this.pocket && (this.state.guest || this.state.prefs.mode !== 'pair' || !this.cloud)) return this.end()
    if (this.state.guest) {
      this.cloud?.finish()
      this.releaseAudio()
      this.set({ stage: 'paired', issue: undefined, output: 0, quick: true })
      return
    }
    this.cloud?.finish()
    this.releaseAudio()
    this.continuing = false
    this.set({ stage: this.pocket ? 'armed' : 'idle', quick: true, issue: undefined, input: 0, output: 0 })
  }
  cancel() {
    if (this.state.quick) return this.end()
    if (this.state.prefs.mode === 'pocket') return this.finish()
    this.releaseAudio()
    this.disconnect()
    this.set({ stage: this.state.guest ? 'left' : this.continuing ? 'paused' : 'idle', issue: undefined, invite: undefined })
  }
  end() {
    if (this.pocket) {
      this.pocket = undefined
      try { localStorage.removeItem(pocketKey) } catch { /* Memory only. */ }
    }
    this.releaseAudio()
    this.disconnect()
    this.continuing = false
    this.set({
      quick: false, guest: !!this.ticket, stage: this.ticket ? 'left' : 'idle', issue: undefined,
      invite: undefined, role: undefined, input: 0, output: 0,
    })
  }
}
