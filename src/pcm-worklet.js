// The browser may run at 16, 44.1 or 48 kHz after an iOS route change.
// Integrate each output sample over the corresponding input interval, carrying
// fractional boundaries (and the partially filled frame) across render quanta.
class MicrophonePCM extends AudioWorkletProcessor {
  constructor({ processorOptions: { rate, samples } }) {
    super()
    this.width = sampleRate / rate
    this.left = this.width
    this.sum = 0
    this.block = new Int16Array(samples)
    this.at = 0
  }
  process(inputs) {
    const input = inputs[0][0]
    if (!input) return true
    for (let i = 0; i < input.length; i++) {
      let available = 1
      while (available > 1e-8) {
        const take = Math.min(available, this.left)
        this.sum += input[i] * take
        available -= take
        this.left -= take
        if (this.left < 1e-8) {
          this.block[this.at++] = Math.max(-32768, Math.min(32767, Math.round(this.sum / this.width * 32768)))
          this.left = this.width
          this.sum = 0
          if (this.at === this.block.length) {
            const full = this.block
            this.block = new Int16Array(full.length)
            this.at = 0
            this.port.postMessage(full.buffer, [full.buffer])
          }
        }
      }
    }
    // The worklet output stays zero. The local mic is never played to either listener.
    return true
  }
}
registerProcessor('mic-pcm', MicrophonePCM)
