export interface Immersion {
  on: boolean
  // Masking noise from 0 (none) to 1.
  mask: number
}

const key = 'hi-there:immersion'
const defaults: Immersion = { on: false, mask: 0.5 }

// Belongs to this device's headphones, so a scanned pocket device keeps it too.
export function readImmersion(): Immersion {
  try {
    const saved: Immersion = JSON.parse(localStorage.getItem(key) || 'null')
    if (typeof saved?.on === 'boolean' && saved.mask >= 0 && saved.mask <= 1) return { on: saved.on, mask: saved.mask }
  } catch { /* Storage may be unavailable or malformed. */ }
  return defaults
}
export function saveImmersion(value: Immersion) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Memory only. */ }
}

// The loudest setting stays below a typical translated voice (about -20 dBFS).
export const maskGain = (mask: number) => mask > 0 ? 10 ** ((-56 + 30 * mask) / 20) : 0

// Pink noise limited to the speech band, with unit RMS and a seamless loop.
// Independent ears sound diffuse, which keeps the noise apart from the voice.
export function maskingNoise(context: BaseAudioContext) {
  const rate = context.sampleRate
  const length = rate * 8
  const fade = Math.round(rate / 4)
  const buffer = context.createBuffer(2, length, rate)
  const low = 1 - Math.exp(-2 * Math.PI * 180 / rate)
  const high = 1 - Math.exp(-2 * Math.PI * 4500 / rate)
  // Slow filters need a moment to settle before the loop begins.
  const settle = Math.round(rate / 10)
  for (let side = 0; side < 2; side++) {
    const raw = new Float32Array(length + fade)
    let a = 0, b = 0, c = 0, rumble = 0, smooth = 0
    for (let i = -settle; i < raw.length; i++) {
      const white = Math.random() * 2 - 1
      a = 0.99765 * a + white * 0.099046
      b = 0.963 * b + white * 0.2965164
      c = 0.57 * c + white * 1.0526913
      const pink = a + b + c + white * 0.1848
      rumble += low * (pink - rumble)
      smooth += high * (pink - rumble - smooth)
      if (i >= 0) raw[i] = smooth
    }
    const out = buffer.getChannelData(side)
    let energy = 0
    for (let i = 0; i < length; i++) {
      const angle = Math.min(1, i / fade) * Math.PI / 2
      out[i] = raw[i]! * Math.sin(angle) + (i < fade ? raw[length + i]! * Math.cos(angle) : 0)
      energy += out[i]! ** 2
    }
    const scale = 1 / Math.sqrt(energy / length)
    for (let i = 0; i < length; i++) out[i]! *= scale
  }
  return buffer
}

// A small furnished room. Its reflections move the voice out of the head.
// Seeded, so the voice has the same tone and balance on every connection.
function room(context: BaseAudioContext) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(2, Math.round(rate * 0.28), rate)
  const soften = 1 - Math.exp(-2 * Math.PI * 3500 / rate)
  let seed = 1
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647 * 2 - 1
  for (let side = 0; side < 2; side++) {
    const out = buffer.getChannelData(side)
    let smooth = 0
    let energy = 0
    for (let i = Math.round(rate * (side ? 0.009 : 0.007)); i < out.length; i++) {
      const reflection = random() * Math.exp(-i / rate / 0.045)
      smooth += soften * (reflection - smooth)
      out[i] = smooth
      // Measured before softening, which leaves the speech band at unit gain.
      energy += reflection ** 2
    }
    const scale = 1 / Math.sqrt(energy)
    for (let i = 0; i < out.length; i++) out[i]! *= scale
  }
  return buffer
}

// Places a mono voice in front of the listener, where the other person stands.
export function inFront(context: BaseAudioContext, output: AudioNode): AudioNode {
  const input = context.createGain()
  const panner = context.createPanner()
  panner.panningModel = 'HRTF'
  panner.rolloffFactor = 0 // Direction only. Volume stays under the user's control.
  panner.positionZ.value = -1.5
  const reflections = context.createConvolver()
  reflections.normalize = false
  reflections.buffer = room(context)
  const wet = context.createGain()
  wet.gain.value = 0.28
  input.connect(panner).connect(output)
  input.connect(reflections).connect(wet).connect(output)
  return input
}
