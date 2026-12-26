import workletUrl from './pcm-worklet.js?url'
import { FRAME_SAMPLES, RATE } from '../shared/protocol'
import type { Mode, Problem } from '../shared/protocol'
import { inFront, maskGain, maskingNoise } from './immersion'

export function rms(samples: Int16Array) {
  let energy = 0
  for (let i = 0; i < samples.length; i += 4) {
    const s = samples[i]! / 32768
    energy += s * s
  }
  return Math.min(1, Math.sqrt(energy * 4 / samples.length) * 7)
}

// A phone only has a playback queue for its own translation.
export class OutputBus {
  private gain: GainNode
  private next = 0
  private readonly silence = new Int16Array(FRAME_SAMPLES)
  private sources = new Set<AudioBufferSourceNode>()
  private front?: AudioNode
  private spatial = false
  private noise?: AudioBuffer
  private masking?: { source: AudioBufferSourceNode, gain: GainNode }

  constructor(private context: BaseAudioContext, volume: number) {
    this.gain = context.createGain()
    this.gain.gain.value = volume
    this.gain.connect(context.destination)
  }

  volume(value: number) {
    this.gain.gain.setTargetAtTime(value, this.context.currentTime, 0.012)
  }

  // Applies from the next frame, so queued speech plays out undisturbed.
  spatialize(on: boolean) {
    this.spatial = on
    if (on) this.front ??= inFront(this.context, this.gain)
  }

  // Covers what leaks past the earphones. It shares the translation's volume,
  // so muting also silences it and the balance between them stays the same.
  mask(level: number) {
    const { context } = this
    const now = context.currentTime
    if (!level) {
      this.masking?.gain.gain.setTargetAtTime(0, now, 0.15)
      this.masking?.source.stop(now + 1)
      this.masking = undefined
      return
    }
    if (!this.masking) {
      const source = context.createBufferSource()
      source.buffer = this.noise ??= maskingNoise(context)
      source.loop = true
      const gain = context.createGain()
      gain.gain.value = 0
      source.connect(gain).connect(this.gain)
      source.onended = () => { source.disconnect(); gain.disconnect() }
      source.start()
      this.masking = { source, gain }
    }
    this.masking.gain.gain.setTargetAtTime(maskGain(level), now, 0.15)
  }

  standby() {
    // Drop bunched idle frames after a network stall, so the first real
    // translation never waits behind a backlog of silence.
    if (this.next - this.context.currentTime < 0.14) this.play(this.silence)
  }

  play(pcm: Int16Array) {
    const { context } = this
    const now = context.currentTime
    if (this.next - now > 1.6) throw new Error('slow')
    const buffer = context.createBuffer(1, pcm.length, RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 32768
    const when = this.next < now + 0.004 ? now + 0.105 : this.next
    this.next = when + buffer.duration
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(this.spatial ? this.front! : this.gain)
    this.sources.add(source)
    source.onended = () => { source.disconnect(); this.sources.delete(source) }
    source.start(when)
    return source
  }

  clear() {
    for (const source of this.sources) { source.stop(); source.disconnect() }
    this.sources.clear()
    this.next = 0
  }
}

export class AudioIssue extends Error {
  constructor(public code: Problem) { super(code) }
}
interface AudioHooks {
  frame: (level: number) => void
  interrupt: (code: Problem) => void
}

export class AudioEngine {
  private ctx?: AudioContext
  private stream?: MediaStream
  private captures: AudioWorkletNode[] = []
  private sinks: HTMLAudioElement[] = []
  private closed = false
  private guarding = false
  private mutedTimer?: number
  private restoreSession?: () => void
  private routeChanged = () => this.interrupted('interrupted')
  bus?: OutputBus
  constructor(private hooks: AudioHooks) {}

  // Call in the initiating touch handler, before any fetch or permission promise.
  async open(mode: Mode, volume: number, guest: boolean) {
    if (!window.isSecureContext) throw new AudioIssue('insecure')
    if (!window.AudioContext) throw new AudioIssue('audio')
    if (guest) {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
      if (session) {
        const previous = session.type
        session.type = 'playback'
        this.restoreSession = () => { session.type = previous }
      }
    }
    const context = this.ctx = new AudioContext({ latencyHint: 'interactive' })
    if (mode !== 'text') this.bus = new OutputBus(context, volume)
    const resume = context.resume()
    // Start a real node in the user gesture to unlock Web Audio on iOS.
    const unlock = context.createBufferSource()
    unlock.buffer = context.createBuffer(1, 1, context.sampleRate)
    unlock.connect(context.destination)
    unlock.start()
    await resume
    if (this.closed) return
    if (guest) {
      if (!this.canPlay) throw new AudioIssue('audio')
      // Never resume private playback automatically after a route change.
      this.guarding = true
      navigator.mediaDevices?.addEventListener('devicechange', this.routeChanged)
      context.addEventListener('sinkchange', this.routeChanged)
      context.onstatechange = () => { if (!this.canPlay) this.routeChanged() }
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || !context.audioWorklet) throw new AudioIssue('insecure')
    await this.microphone()
    if (this.closed || !this.stream) return
    await context.audioWorklet.addModule(workletUrl)
    if (this.closed) return
    this.readPcm(this.stream, data => this.hooks.frame(rms(new Int16Array(data))))
    const track = this.stream.getAudioTracks()[0]!
    track.onended = () => this.interrupted('mic')
    track.onmute = () => { this.mutedTimer = window.setTimeout(() => this.interrupted('interrupted'), 1400) }
    track.onunmute = () => clearTimeout(this.mutedTimer)
    if (context.state !== 'running') await context.resume()
    if (this.closed) return
    this.guarding = true
    context.onstatechange = () => {
      if (context.state !== 'running') this.interrupted('interrupted')
    }
  }

  testTone() {
    const samples = new Int16Array(RATE / 2)
    for (let i = 0; i < samples.length; i++) {
      const t = i / RATE
      samples[i] = 4200 * Math.sin(2 * Math.PI * 660 * t) * Math.sin(2 * Math.PI * t) ** 2
    }
    this.bus?.clear()
    const tone = this.bus!.play(samples)
    return new Promise<void>(resolve => tone.addEventListener('ended', () => resolve(), { once: true }))
  }

  get canPlay() { return this.ctx?.state === 'running' }

  get microphoneTrack() { return this.stream?.getAudioTracks()[0] }

  receive(track: MediaStreamTrack, frame: (pcm: ArrayBuffer) => void) {
    if (this.closed) return
    const stream = new MediaStream([track])
    // WebKit decodes RTC tracks directly. Never attach either remote voice to
    // a standalone player on iOS, where the system owns media routing.
    // Chromium's remote track produces silence without a decoder element.
    if (/\b(?:Chrome|Chromium)\//.test(navigator.userAgent)) {
      const sink = new Audio()
      sink.muted = true
      sink.srcObject = stream
      this.sinks.push(sink)
      void sink.play().catch(() => {})
    }
    this.readPcm(stream, frame)
  }

  private readPcm(stream: MediaStream, frame: (data: ArrayBuffer) => void) {
    const context = this.ctx!
    const source = context.createMediaStreamSource(stream)
    const capture = new AudioWorkletNode(context, 'mic-pcm', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
      processorOptions: { rate: RATE, samples: FRAME_SAMPLES },
    })
    this.captures.push(capture)
    capture.onprocessorerror = () => this.interrupted('mic')
    capture.port.onmessage = ({ data }) => { if (!this.closed) frame(data) }
    source.connect(capture)
    const silent = context.createGain()
    silent.gain.value = 0
    capture.connect(silent).connect(context.destination)
  }

  private async microphone() {
    const media = navigator.mediaDevices
    const capture = (id?: string) => media.getUserMedia({ video: false, audio: {
      ...(id ? { deviceId: { exact: id } } : {}),
      channelCount: { ideal: 1 }, echoCancellation: { ideal: true },
      noiseSuppression: { ideal: true }, autoGainControl: { ideal: false },
    } })
    // One shared microphone on the host. Prefer the phone between the two
    // speakers rather than a headset mic next to only one of them.
    const phone = async () => (await media.enumerateDevices().catch(() => [])).find(d =>
      d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications'
      && /iPhone|iPad|built[- ]?in|内建|内置/i.test(d.label)
      && !/Pods|Bluetooth|蓝牙/i.test(d.label))?.deviceId
    const preferred = await phone()
    if (this.closed) return
    let stream: MediaStream
    try {
      try { stream = await capture(preferred) }
      catch (e) {
        if (!preferred || !(e instanceof DOMException) || !['NotFoundError','OverconstrainedError','NotReadableError'].includes(e.name)) throw e
        stream = await capture()
      }
    } catch (error) {
      const name = (error as Error).name
      throw new AudioIssue(name === 'NotAllowedError' || name === 'SecurityError' ? 'permission' : 'mic')
    }
    if (this.closed) { stream.getTracks().forEach(t => t.stop()); return }
    this.stream = stream
    if (preferred) return
    const id = await phone()
    if (!id || this.closed || stream.getAudioTracks()[0]?.getSettings().deviceId === id) return
    try {
      const next = await capture(id)
      stream.getTracks().forEach(t => t.stop())
      if (this.closed) { next.getTracks().forEach(t => t.stop()); return }
      this.stream = next
    } catch { /* Keep the default microphone. */ }
  }

  private interrupted(code: Problem) {
    if (!this.closed && this.guarding) this.hooks.interrupt(code)
  }
  close() {
    this.closed = true
    this.guarding = false
    this.ctx?.removeEventListener('sinkchange', this.routeChanged)
    navigator.mediaDevices?.removeEventListener('devicechange', this.routeChanged)
    clearTimeout(this.mutedTimer)
    for (const capture of this.captures) {
      capture.port.close()
      capture.disconnect()
    }
    for (const sink of this.sinks) { sink.pause(); sink.srcObject = null }
    this.stream?.getTracks().forEach(track => track.stop())
    this.bus?.clear()
    void this.ctx?.close().catch(() => {})
    this.restoreSession?.()
  }
}
