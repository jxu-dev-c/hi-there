// Opt-in, billable test. The OS synthesizes both sides locally. No hardware microphone
// is opened and the tested speaker graph is tapped and muted before the real output.
import { existsSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { webkit, chromium } from 'playwright'
import { permits } from '../server/credentials'
import { gateway } from '../server/gateway'
import assert from 'node:assert/strict'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')
const remote = process.argv.includes('--cloud')
if (!remote && !process.env.OPENAI_API_KEY) throw Error('OPENAI_API_KEY is required')
if (!remote && !existsSync('dist/index.html')) throw Error('Build the app before running this test.')
const cache = mkdtempSync(resolve(tmpdir(), 'hi-there-smoke-'))
function synth(voice: string, rate: number, text: string) {
  const file = resolve(cache, 'line.aiff')
  execFileSync('say', ['-v', voice, '-r', String(rate), '-o', file, text])
  return execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ar', '24000', '-ac', '1', '-f', 's16le', '-'])
}
const silence = (ms: number) => Buffer.alloc(ms * 48)
const app = remote ? { url: 'https://hi-there-ashy.vercel.app', close: async () => {} } : await gateway({ port: 0, configured: true })
const browser = await (process.argv.includes('--chromium') ? chromium : webkit).launch()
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
    const observe = new MutationObserver(() => {
      if (!start && document.querySelector('.live:not(.paused)')) {
        start = performance.now()
        startInput()
      }
    })
    observe.observe(document, { subtree: true, childList: true })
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
  if (remote) {
    const proof = permits(readFileSync('.local/cloud-issuer', 'utf-8')).issue('activate', 90)
    const res = await page.request.post(app.url + '/api/pair', {headers: {origin: app.url},data:proof})
    assert.equal(res.status(), 204)
  }
  if (remote && process.argv.includes('--rtc-debug')) {
    page.on('console', msg => {
      if (msg.text().startsWith('RTC:')) console.log(msg.text().slice(0, 230))
    })
    await page.addInitScript(() => {
      const Base = window.RTCPeerConnection
      if (!Base) return console.log('RTC: unavailable')
      for (const name of ['createOffer','setLocalDescription','setRemoteDescription','createDataChannel','addTrack'] as const) {
        const fn = Base.prototype[name]
        Object.defineProperty(Base.prototype, name, { value: function(this: RTCPeerConnection, ...args: unknown[]) {
          console.log('RTC: ' + name)
          try {
            const result = Reflect.apply(fn, this, args)
            if (result instanceof Promise) result.catch(e => console.log('RTC: ' + name, e.name, e.message))
            if (name === 'createDataChannel') {
              const dc = result as RTCDataChannel
              dc.addEventListener('open', () => console.log('RTC: channel open'))
              dc.addEventListener('message', e => { const m = JSON.parse(e.data); if (!m.type.includes('delta')) console.log('RTC: event',m.type,m.error?.code) })
              dc.addEventListener('close', () => console.log('RTC: channel closed'))
              this.addEventListener('iceconnectionstatechange', () => console.log('RTC: ICE',this.iceConnectionState))
              this.addEventListener('connectionstatechange', () => console.log('RTC: connection',this.connectionState))
            }
            return result
          } catch(e) { console.log('RTC: ' + name, (e as Error).message); throw e }
        } })
      }
    })
  }
  page.on('response', async r => {
    if (r.url().includes('/api/') && process.argv.includes('--rtc-debug')) console.log('RTC: request',new URL(r.url()).pathname,r.status())
    if (r.url().includes('/api/') && !r.ok()) console.log('API response',new URL(r.url()).pathname,r.status(),(await r.json().catch(()=>({}))).code)
  })
  await page.goto(app.url)
  if (remote) {
    assert.equal(await page.evaluate(async () => (await (await fetch('/api/status')).json()).authorized),true)
    console.log('Verified cloud host access')
  }
  assert.equal(await page.evaluate(() => Reflect.get(window, 'syntheticReady') && Object.hasOwn(navigator.mediaDevices, 'getUserMedia')), true)
  await page.getByRole('button', { name: '开始同传' }).click()
  await page.getByRole('button', { name: '左右分明，开始同传' }).click().catch(async error => {
    console.log(await page.locator('dialog h2').allTextContents())
    throw error
  })
  await Promise.race([
    page.getByRole('button', { name: '暂停', exact: true }).waitFor({ timeout: 27000 }),
    page.locator('dialog .error-view').waitFor({ timeout: 27000 }).then(() => { throw Error('Rejected call') }),
  ]).catch(async error => {
    console.log('Call state',await page.locator('dialog h2').allTextContents())
    throw error
  })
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
  assert.ok(stats.closed && (remote ? stats.frames === 0 : stats.frames > 350))
  assert.ok(stats.voiced.every((n: number) => n > 20))
  assert.ok(stats.first[1] > 0 && stats.first[0] > stats.first[1])
} finally {
  await browser.close()
  await app.close()
  rmSync(cache, { recursive: true, force: true })
}
