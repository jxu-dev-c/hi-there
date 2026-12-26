import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { FRAME_SAMPLES, RATE } from '../shared/protocol'

for (const sampleRate of [16_000, 24_000, 44_100, 48_000, 96_000]) {
  test('Worklet preserves one second of speech at ' + sampleRate + ' Hz', () => {
    const frames: Int16Array[] = []
    let processor!: { process: (inputs: Float32Array[][]) => void }
    const sandbox = {
      sampleRate,
      AudioWorkletProcessor: class { port = { postMessage: (b: ArrayBuffer) => frames.push(new Int16Array(b)) } },
      registerProcessor: (_: string, C: new (v: unknown) => typeof processor) => {
        processor = new C({ processorOptions: { rate: RATE, samples: FRAME_SAMPLES } })
      },
    }
    vm.runInNewContext(readFileSync('src/pcm-worklet.js', 'utf8'), sandbox)
    const wave = Float32Array.from({ length: sampleRate }, (_, i) => Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.5)
    for (let i = 0; i < wave.length; i += 128) processor.process([[wave.slice(i, i + 128)]])
    assert.equal(frames.length, 25)
    assert.ok(frames.every(f => f.length === FRAME_SAMPLES))
    const signal = frames.flatMap(f => [...f])
    assert.equal(signal.filter((v, i) => v < 0 && signal[i - 1]! >= 0).length, 440)
    assert.ok(Math.abs(Math.max(...signal) - 16384) < 50)
  })
}
