// Opt-in, billable test. The OS synthesizes both sides locally. No hardware microphone
// is opened and the tested speaker graph is tapped and muted before the real output.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { webkit } from 'playwright'
import { gateway } from '../server/gateway'
import assert from 'node:assert/strict'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')
if (!process.env.OPENAI_API_KEY) throw Error('OPENAI_API_KEY is required')
if (!existsSync('dist/index.html')) throw Error('Build the app before running this test.')
const cache = mkdtempSync(resolve(tmpdir(), 'hi-there-smoke-'))
function synth(voice: string, rate: number, text: string) {
  const file = resolve(cache, 'line.aiff')
  execFileSync('say', ['-v', voice, '-r', String(rate), '-o', file, text])
  return execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ar', '24000', '-ac', '1', '-f', 's16le', '-'])
}
const silence = (ms: number) => Buffer.alloc(ms * 48)
const app = await gateway({ port: 0, configured: true })
const browser = await webkit.launch()
try {
  const fare = process.argv.includes('--fare')
  const question = fare ? '请问，明天上午去机场的第一班火车，票价是多少钱？' : '请问，明天上午去机场的第一班火车是几点？'
  const answer = fare ? 'A single ticket costs fifteen dollars. You can buy one at the station.' :
    'The first train leaves at seven thirty. You can buy tickets at the station.'
  const input = Buffer.concat([
    silence(600), synth('Tingting', 200, question), silence(3700),
    synth('Samantha', 165, answer), silence(6700),
  ])
  const page = await browser.newPage({ isMobile: true, viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  page.on('pageerror', e => console.warn('Page error', e.message))
  await page.addInitScript('window.__name = (thing) => thing')
  await page.addInitScript(encoded => {
    const Native = window.WebSocket
    let startInput: () => void
    let mic: MediaStreamTrack | undefined
    let start = 0
    const stats = { frames: 0, first: [-1, -1], voiced: [0, 0], peak: [0, 0], intervals: [[], []] as number[][], get closed() { return mic?.readyState === 'ended' } }
    Object.assign(window, { smoke: stats })
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', ({ data }) => {
          if (typeof data === 'string' && JSON.parse(data).type === 'ready') {
            start = performance.now()
            startInput()
          }
        })
      }
      send(data: string | Blob | BufferSource) {
        if (typeof data !== 'string') stats.frames++
        super.send(data)
      }
    }
    const connect = AudioNode.prototype.connect
    // Sample actual channel outputs after the production merger, before hardware.
    Object.defineProperty(ChannelMergerNode.prototype, 'connect', { value: function(destination: AudioDestinationNode) {
      const context = this.context as AudioContext
      const split = context.createChannelSplitter(2)
      Reflect.apply(connect, this, [split])
      const zero = context.createGain()
      zero.gain.value = 0
      for (const side of [0, 1]) {
        const meter = context.createAnalyser()
        meter.fftSize = 1024
        const buf = new Float32Array(1024)
        split.connect(meter, side)
        meter.connect(zero)
        setInterval(() => {
          if (!start) return
          meter.getFloatTimeDomainData(buf)
          const peak = buf.reduce((a, x) => Math.max(Math.abs(x), a), 0)
          stats.peak[side] = Math.max(peak, stats.peak[side]!)
          if (peak < 0.012) return
          const now = Math.round(performance.now() - start)
          if (stats.first[side] === -1) stats.first[side] = now
          stats.voiced[side]!++
          const index = Math.floor(now / 1000)
          stats.intervals[side]![index] = (stats.intervals[side]![index] ?? 0) + 1
        }, 20)
      }
      zero.connect(destination)
      return destination
    } })
    Object.defineProperty(navigator, 'mediaDevices', { value: new EventTarget() })
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [] })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const ctx = new AudioContext()
      const destination = ctx.createMediaStreamDestination()
      const source = ctx.createBufferSource()
      const samples = new Int16Array(Uint8Array.from(atob(encoded), x => x.charCodeAt(0)).buffer)
      source.buffer = ctx.createBuffer(1, samples.length, 24000)
      source.buffer.getChannelData(0).set(Float32Array.from(samples, x => x / 32768))
      source.connect(destination)
      void ctx.resume()
      startInput = () => source.start()
      const track = destination.stream.getAudioTracks()[0]!
      mic = track
      const stop = track.stop.bind(track)
      track.stop = () => { stop(); void ctx.close() }
      return destination.stream
    } })
    Object.assign(window, { syntheticReady: true })
  }, input.toString('base64'))
  await page.goto(app.url)
  assert.equal(await page.evaluate(() => Reflect.get(window, 'syntheticReady') && Object.hasOwn(navigator.mediaDevices, 'getUserMedia')), true)
  await page.getByRole('button', { name: '开始同传' }).click()
  await page.getByRole('button', { name: '左右分明，开始同传' }).click().catch(async error => {
    console.log(await page.locator('dialog h2').allTextContents())
    throw error
  })
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor({ timeout: 18000 })
  await page.waitForTimeout(input.byteLength / 48)
  const captions = await page.locator('.view-text').allTextContents()
  const issue = await page.locator('dialog h2').allTextContents()
  if (await page.getByRole('button', { name: '暂停', exact: true }).isVisible()) {
    await page.getByRole('button', { name: '暂停', exact: true }).click()
  }
  const stats = await page.evaluate(() => Reflect.get(window, 'smoke'))
  assert.deepEqual(issue, [])
  await page.getByRole('button', { name: '核对原话' }).click()
  const source = await page.locator('.line.tint-mic p').allTextContents()
  console.log(JSON.stringify({ source, captions, issue, stats }, null, 2))
  assert.match(source.join(''), /机场|機場/)
  assert.match(captions[0] || '', /airport/i)
  if (fare) {
    assert.match(captions[0] || '', /how much|fare|cost|price/i)
    assert.doesNotMatch(captions[0] || '', /what time|when|how early/i)
    assert.match(captions[1] || '', /十五|15/)
  } else {
    assert.match(captions[0] || '', /what time|when|how early/i)
    assert.doesNotMatch(captions[0] || '', /how much|fare|cost|price/i)
    assert.match(captions[1] || '', /七点半|7[:：]30|7点半/)
  }
  assert.ok(stats.closed && stats.frames > 350)
  assert.ok(stats.voiced.every((n: number) => n > 20))
  assert.ok(stats.first[1] > 0 && stats.first[0] > stats.first[1])
} finally {
  await browser.close()
  await app.close()
  rmSync(cache, { recursive: true, force: true })
}
