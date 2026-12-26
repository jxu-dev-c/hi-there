import workletUrl from './pcm-worklet.js?url'
import { FRAME_SAMPLES, RATE, sidelist } from '../shared/protocol'
import type { Mode, Problem, Side } from '../shared/protocol'

export type Levels = [number, number]

export function rms(samples: Int16Array) {
  let energy = 0
  for (let i = 0; i < samples.length; i += 4) {
    const s = samples[i]! / 32768
    energy += s * s
  }
  return Math.min(1, Math.sqrt(energy * 4 / samples.length) * 7)
}

// Both the headphone check and live playback go through these exact same nodes.
// The silent input of a ChannelMerger stays present even when one speaker stops.
export class OutputBus {
  readonly gain: [GainNode, GainNode]
  private next: Levels = [0, 0]
  private sources = new Set<AudioBufferSourceNode>()
  get stereo() {
    const dest = this.context.destination
    return dest.maxChannelCount !== 1 && dest.channelCount >= 2
  }

  constructor(private context: BaseAudioContext, mode: Mode, levels: Levels) {
    const dest = context.destination
    this.gain = [context.createGain(), context.createGain()]
    const merger = context.createChannelMerger(2)
    merger.channelInterpretation = 'discrete'
    if (mode === 'stereo') {
      if (dest.maxChannelCount !== 1 && dest.channelCount !== 2) {
        try { dest.channelCount = 2 } catch { /* The physical route is checked by ear. */ }
      }
      merger.connect(dest)
    }
    for (const side of sidelist) {
      const gain = this.gain[side]
      gain.gain.value = levels[side]
      if (mode === 'stereo') gain.connect(merger, 0, side)
      if (mode === 'pair') gain.connect(dest)
    }
  }

  volume(values: Levels) {
    for (const side of sidelist) this.gain[side].gain.setTargetAtTime(values[side], this.context.currentTime, 0.012)
  }

  play(side: Side, pcm: Int16Array) {
    const { context } = this
    const now = context.currentTime
    if (this.next[side] - now > 1.6) throw new Error('slow')
    const buffer = context.createBuffer(1, pcm.length, RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 32768
    const when = this.next[side] < now + 0.004 ? now + 0.105 : this.next[side]
    this.schedule(side, buffer, when)
    this.next[side] = when + buffer.duration
  }

  private schedule(side: Side, buffer: AudioBuffer, when: number) {
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.gain[side])
    this.sources.add(source)
    source.onended = () => { source.disconnect(); this.sources.delete(source) }
    source.start(when)
  }

  // A quiet single pulse on L and a double pulse on R. No system TTS or API calls.
  check(side: Side) {
    const buffer = this.context.createBuffer(1, Math.round(0.28 * RATE), RATE)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) {
      const t = i / RATE
      const env = Math.min(t / 0.014, 1) * Math.exp(-t * 8) * Math.min((0.28 - t) / 0.05, 1)
      samples[i] = 0.24 * env * Math.sin(2 * Math.PI * (side === 0 ? 540 : 750) * t)
    }
    const when = this.context.currentTime + 0.04
    this.schedule(side, buffer, when)
    if (side === 1) this.schedule(side, buffer, when + 0.31)
  }

  clear() {
    for (const source of this.sources) { source.stop(); source.disconnect() }
    this.sources.clear()
    this.next = [0, 0]
  }
}

export class AudioIssue extends Error {
  constructor(public code: Problem) { super(code) }
}
export type Microphone = { id: string, name: string }
interface AudioHooks {
  frame: (data: ArrayBuffer, level: number) => void
  interrupt: (code: Problem) => void
  blocked: (needsGesture: boolean) => void
}

export class AudioEngine {
  private ctx?: AudioContext
  private stream?: MediaStream
  private captures: AudioWorkletNode[] = []
  private sinks: HTMLAudioElement[] = []
  private closed = false
  private guarding = false
  private deviceTimer?: number
  private mutedTimer?: number
  bus?: OutputBus
  devices: Microphone[] = []
  selected = ''
  route = ''
  constructor(private hooks: AudioHooks) {}

  // Call in the initiating touch handler, before any fetch or permission promise.
  async open(mode: Mode, levels: Levels, guest: boolean, mic: string) {
    if (!window.isSecureContext) throw new AudioIssue('insecure')
    if (!window.AudioContext) throw new AudioIssue('audio')
    const context = this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.bus = new OutputBus(context, mode, levels)
    const resume = context.resume()
    // Start a real node in the user gesture to unlock Web Audio on iOS.
    const unlock = context.createBufferSource()
    unlock.buffer = context.createBuffer(1, 1, context.sampleRate)
    unlock.connect(context.destination)
    unlock.start()
    // Joining is independent of autoplay. A suspended context must never
    // block captions or make a listener authorize a microphone.
    if (guest) {
      const report = () => {
        if (!this.closed) this.hooks.blocked(context.state !== 'running')
      }
      context.onstatechange = report
      void resume.then(report, report)
      window.setTimeout(report, 220)
      this.guarding = true
      navigator.mediaDevices?.addEventListener('devicechange', this.routeChanged)
      return
    }
    await resume
    if (this.closed) return
    if (!guest) {
      if (!navigator.mediaDevices?.getUserMedia || !context.audioWorklet) throw new AudioIssue('insecure')
      await this.microphone(mic)
      if (this.closed || !this.stream) return
      await context.audioWorklet.addModule(workletUrl)
      if (this.closed) return
      this.readPcm(this.stream, data => this.hooks.frame(data, rms(new Int16Array(data))))
      const track = this.stream.getAudioTracks()[0]!
      track.onended = () => this.interrupted('mic')
      track.onmute = () => { this.mutedTimer = window.setTimeout(() => this.interrupted('interrupted'), 1400) }
      track.onunmute = () => clearTimeout(this.mutedTimer)
    }
    if (context.state !== 'running') await context.resume()
    if (this.closed) return
    this.guarding = true
    context.onstatechange = () => {
      if (context.state !== 'running') this.interrupted('interrupted')
    }
    navigator.mediaDevices?.addEventListener('devicechange', this.routeChanged)
  }

  get canPlay() { return this.ctx?.state === 'running' }

  unlock() {
    if (!this.ctx || this.closed) return
    void this.ctx.resume().then(() => this.hooks.blocked(!this.canPlay)).catch(() => this.hooks.blocked(true))
  }

  get microphoneTrack() { return this.stream?.getAudioTracks()[0] }

  // A muted media sink lets Chromium decode remote RTC tracks without sending
  // them to its default output. The only audible path is the tested OutputBus.
  receive(track: MediaStreamTrack, frame: (pcm: ArrayBuffer) => void) {
    if (this.closed) return
    const stream = new MediaStream([track])
    const sink = new Audio()
    sink.muted = true
    sink.srcObject = stream
    this.sinks.push(sink)
    void sink.play().catch(() => {})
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

  private async microphone(id: string) {
    const media = navigator.mediaDevices
    const get = (selected?: string) => media.getUserMedia({ video: false, audio: {
      ...(selected ? { deviceId: { exact: selected } } : {}),
      channelCount: { ideal: 1 }, echoCancellation: { ideal: false },
      noiseSuppression: { ideal: true }, autoGainControl: { ideal: true },
    } })
    let stream: MediaStream
    try {
      try { stream = await get(id || undefined) }
      catch (e) {
        if (!id || !(e instanceof DOMException) || !['NotFoundError','OverconstrainedError'].includes(e.name)) throw e
        stream = await get()
      }
    } catch (error) {
      const name = (error as Error).name
      throw new AudioIssue(name === 'NotAllowedError' || name === 'SecurityError' ? 'permission' : 'mic')
    }
    if (this.closed) { stream.getTracks().forEach(t => t.stop()); return }
    this.stream = stream
    const devices = await media.enumerateDevices().catch(() => [])
    if (this.closed) return
    this.devices = devices.filter(d => d.kind === 'audioinput' && d.deviceId)
      .map((d, i) => ({ id: d.deviceId, name: d.label || '麦克风 ' + (i + 1) }))
    const builtIn = this.devices.find(d => /iPhone|iPad|built[- ]?in|内建|内置/i.test(d.name) && !/Pods|Bluetooth|蓝牙/i.test(d.name))
    const current = stream.getAudioTracks()[0]!
    if (!id && builtIn && current.getSettings().deviceId !== builtIn.id) {
      try {
        const preferred = await get(builtIn.id)
        stream.getTracks().forEach(t => t.stop())
        if (this.closed) { preferred.getTracks().forEach(t => t.stop()); return }
        this.stream = preferred
      } catch { /* The automatic route is still usable after an ear check. */ }
    }
    this.selected = this.stream.getAudioTracks()[0]?.getSettings().deviceId || ''
    // enumerateDevices() often exposes no output identity on iOS. Never use the
    // microphone ID alone as evidence that headphones are still the output.
    const currentOutput = devices.find(d => d.kind === 'audiooutput' && d.deviceId === 'default')
    if (this.selected && currentOutput?.groupId && currentOutput.label) {
      this.route = JSON.stringify([this.selected, currentOutput.groupId, currentOutput.label])
    }
  }

  private routeChanged = () => {
    if (!this.guarding) return
    // Coalesce the input and output notifications for one Bluetooth change.
    this.bus?.clear()
    clearTimeout(this.deviceTimer)
    this.deviceTimer = window.setTimeout(() => this.interrupted('changed'), 50)
  }
  private interrupted(code: Problem) {
    if (!this.closed && this.guarding) this.hooks.interrupt(code)
  }
  close() {
    this.closed = true
    this.guarding = false
    clearTimeout(this.deviceTimer)
    clearTimeout(this.mutedTimer)
    navigator.mediaDevices?.removeEventListener('devicechange', this.routeChanged)
    for (const capture of this.captures) {
      capture.port.close()
      capture.disconnect()
    }
    for (const sink of this.sinks) { sink.pause(); sink.srcObject = null }
    this.stream?.getTracks().forEach(track => track.stop())
    this.bus?.clear()
    void this.ctx?.close().catch(() => {})
  }
}
