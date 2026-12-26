import { build } from 'vite'
import { webkit, chromium } from 'playwright'
import assert from 'node:assert/strict'

const result = await build({ configFile: false, logLevel: 'silent', build: {
  write: false, lib: { entry: 'src/audio.ts', name: 'AudioModule', formats: ['iife'] },
} })
const code = (Array.isArray(result) ? result[0] : result).output[0].code
for (const engine of [webkit, chromium]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: code })
    const peaks = await page.evaluate(async () => {
      async function render(volume, paused = false) {
        const context = new OfflineAudioContext(1, 48000, 48000)
        const bus = new AudioModule.OutputBus(context, volume)
        bus.play(new Int16Array(4800).fill(12000))
        if (paused) bus.clear()
        const output = await context.startRendering()
        return output.getChannelData(0).reduce((peak, n) => Math.max(peak, Math.abs(n)), 0)
      }
      return [await render(1), await render(0.5), await render(0), await render(1, true)]
    })
    assert.ok(peaks[0] > 0.1)
    assert.equal(peaks[1], peaks[0] * 0.5)
    assert.equal(peaks[2], 0)
    assert.equal(peaks[3], 0)
    console.log(engine.name(), 'local volume, mute and pause passed')

    const levels = await page.evaluate(async () => {
      const db = (data, from, to) => {
        let energy = 0
        for (let i = from; i < to; i++) energy += data[i] ** 2
        return 10 * Math.log10(energy / (to - from) + 1e-20)
      }
      // Two seconds. Speech-band tones play in the first, only the noise in the second.
      async function render({ volume = 1, spatial = false, mask = 0, voice = true, stop = false }) {
        const context = new OfflineAudioContext(2, 96000, 48000)
        const bus = new AudioModule.OutputBus(context, volume)
        bus.spatialize(spatial)
        bus.mask(mask)
        if (stop) bus.mask(0)
        if (voice) bus.play(Int16Array.from({ length: 21600 }, (_, i) =>
          [300, 700, 1100, 1900].reduce((sum, hz) => sum + 1600 * Math.sin(2 * Math.PI * hz * i / 24000), 0)))
        const out = await context.startRendering()
        const sides = [0, 1].map(side => out.getChannelData(side))
        return {
          voice: sides.map(x => db(x, 9600, 43200)), rest: sides.map(x => db(x, 72000, 96000)),
          finite: sides.every(x => x.every(Number.isFinite)),
          peak: Math.max(...sides.map(x => x.reduce((peak, n) => Math.max(peak, Math.abs(n)), 0))),
        }
      }
      return {
        plain: await render({}), front: await render({ spatial: true }),
        quiet: await render({ mask: 0.5, voice: false }), loud: await render({ mask: 1, voice: false }),
        muted: await render({ volume: 0, spatial: true, mask: 1 }), stopped: await render({ mask: 1, stop: true, voice: false }),
      }
    })
    const { plain, front, quiet, loud, muted, stopped } = levels
    for (const side of [0, 1]) {
      assert.ok(Math.abs(front.voice[side] - plain.voice[side]) < 2.5, `placing the voice keeps its volume ${front.voice}`)
      assert.ok(Math.abs(quiet.rest[side] + 41) < 1.5)
      assert.ok(Math.abs(loud.rest[side] + 26) < 1.5)
    }
    assert.ok(Math.abs(front.voice[0] - front.voice[1]) < 1.5, `the voice stays centred ${front.voice}`)
    assert.ok(front.finite && front.peak < 1)
    assert.equal(muted.peak, 0)
    assert.ok(stopped.rest[0] < -100)
    console.log(engine.name(), 'spatial voice and masking noise passed', JSON.stringify({ plain: plain.voice, front: front.voice }))
  } finally { await browser.close() }
}
