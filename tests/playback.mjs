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
  } finally { await browser.close() }
}
