// Opt-in, billable test. The OS synthesizes both sides locally. No hardware microphone
// is opened and the tested speaker graph is tapped and muted before the real output.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { webkit, chromium, type Page } from 'playwright'
import { gateway } from '../server/gateway'
import { sites } from './site'
import assert from 'node:assert/strict'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')
const remote = process.argv.includes('--cloud')
if (!remote && !process.env.OPENAI_API_KEY) throw Error('OPENAI_API_KEY is required')
if (!remote && !existsSync('dist/index.html')) throw Error('Build the app before running this test.')
const cache = mkdtempSync(resolve(tmpdir(), 'hi-there-smoke-'))
function synth(voice: string, rate: number, text: string) {
  const file = resolve(cache, voice + '.aiff')
  execFileSync('say', ['-v', voice, '-r', String(rate), '-o', file, text], { timeout: 15_000 })
  return execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ar', '24000', '-ac', '1', '-f', 's16le', '-'])
}
const silence = (ms: number) => Buffer.alloc(ms * 48)
const app = remote ? { url: sites()[0]!, close: async () => {} } : await gateway({ port: Number(process.env.PORT || 4317) })
const browser = await (process.argv.includes('--chromium') ? chromium : webkit).launch({ headless: false })

// Measure each browser's own final output without playing it on the computer.
async function instrument(page: Page, input?: Buffer) {
  page.setDefaultTimeout(15_000)
  await page.addInitScript('window.__name = (thing) => thing')
  await page.addInitScript(encoded => {
    const stats = { micRequests: 0, closed: false, first: 0, last: 0, voiced: 0, peak: 0 }
    Object.assign(window, { smoke: stats })
    const connect = AudioNode.prototype.connect
    Object.defineProperty(GainNode.prototype, 'connect', { value: function(this: GainNode, target: AudioNode, ...args: number[]) {
      if (!(target instanceof AudioDestinationNode) || !this.gain.value) {
        return Reflect.apply(connect, this, [target, ...args])
      }
      const ctx = this.context
      const silent = ctx.createGain()
      silent.gain.value = 0
      const meter = ctx.createAnalyser()
      meter.fftSize = 1024
      const buf = new Float32Array(meter.fftSize)
      Reflect.apply(connect, this, [meter])
      meter.connect(silent).connect(target)
      const timer = setInterval(() => {
        if (ctx.state === 'closed') { clearInterval(timer); return }
        meter.getFloatTimeDomainData(buf)
        const peak = buf.reduce((a, x) => Math.max(Math.abs(x), a), 0)
        stats.peak = Math.max(peak, stats.peak)
        if (peak < 0.012) return
        stats.first ||= Date.now()
        stats.last = Date.now()
        stats.voiced++
      }, 20)
      return target
    } })
    const media = new EventTarget()
    Object.defineProperty(navigator, 'mediaDevices', { value: media })
    Object.defineProperty(media, 'enumerateDevices', { value: async () => [] })
    Object.defineProperty(media, 'getUserMedia', { value: async () => {
      stats.micRequests++
      if (!encoded) throw new Error('The listener must never capture audio')
      const ctx = new AudioContext()
      const stream = ctx.createMediaStreamDestination()
      const source = ctx.createBufferSource()
      const samples = new Int16Array(Uint8Array.from(atob(encoded), x => x.charCodeAt(0)).buffer)
      source.buffer = ctx.createBuffer(1, samples.length, 24000)
      source.buffer.getChannelData(0).set(Float32Array.from(samples, x => x / 32768))
      source.connect(stream)
      void ctx.resume()
      Object.assign(window, { speak: () => source.start() })
      const track = stream.stream.getAudioTracks()[0]!
      const stop = track.stop.bind(track)
      track.stop = () => { stop(); stats.closed = track.readyState === 'ended'; void ctx.close() }
      return stream.stream
    } })
  }, input?.toString('base64') || '')
}

try {
  const fr = process.argv.includes('--fr')
  const fare = !fr && process.argv.includes('--fare')
  const question = fare ? '请问，明天上午去机场的第一班火车，票价是多少钱？' : '请问，明天上午去机场的第一班火车是几点？'
  const answer = fr ? 'Le premier train part à sept heures et demie. Vous pouvez acheter un billet à la gare.'
    : fare ? 'A single ticket costs fifteen dollars. You can buy one at the station.'
      : 'The first train leaves at seven thirty. You can buy tickets at the station.'
  const ask = Buffer.concat([silence(600), synth('Tingting', 200, question), silence(5900)])
  const input = Buffer.concat([ask, synth(fr ? 'Jacques' : 'Samantha', 165, answer), silence(7000)])
  const options = { locale: 'zh-CN', isMobile: true, viewport: { width: 393, height: 852 }, hasTouch: true, serviceWorkers: 'block' as const }
  const host = await browser.newPage(options)
  const guest = await browser.newPage(options)
  await host.goto(app.url)
  console.log('Sign in with Google in the host window to run the paid test.')
  await host.getByRole('button', { name:'我有两台设备', exact:true }).waitFor({ timeout: 180_000 })
  await instrument(host, input)
  await instrument(guest)
  await host.reload()
  await host.getByRole('button', { name:'我有两台设备' }).click()
  await host.getByRole('button', { name:'收音机' }).click()
  await host.locator('.invite img').waitFor()
  await host.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: async ({url}: ShareData) => { Object.assign(window, { invitation: url }) } })
  })
  await host.locator('.invite button').click()
  const invitation = await host.evaluate(() => Reflect.get(window, 'invitation'))
  assert.ok(invitation?.startsWith(app.url + '/#pocket='))
  await guest.goto(invitation)
  await guest.getByRole('button', { name:'播放提示音' }).click()
  await guest.getByRole('button', { name:'我在耳机里听到了' }).click()
  // Exclude the headphone test tone from translation timing and level checks.
  await guest.evaluate(() => { Object.assign(Reflect.get(window, 'smoke'), { first: 0, last: 0, voiced: 0, peak: 0 }) })
  if (fr) await host.getByRole('combobox', {name:'对方说'}).selectOption('fr')
  await host.getByRole('button', { name:'开始', exact:true }).click()
  await Promise.all([host,guest].map(p => p.locator('.live .live-actions').waitFor({ timeout:30_000 })))
  const start = await host.evaluate(() => {
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    Reflect.get(window, 'speak')()
    return Date.now()
  })
  await host.waitForTimeout(input.byteLength / 48)
  const translated = await Promise.all([host,guest].map(p => p.locator('.view-text').innerText()))
  await host.getByRole('button',{name:'暂停',exact:true}).click()
  const [a,b] = await Promise.all([host,guest].map(p => p.evaluate(() => Reflect.get(window, 'smoke'))))
  await host.getByRole('button',{name:'结束',exact:true}).click()
  await guest.locator('.guest-center h2').waitFor()
  console.log(JSON.stringify({ translated, host:a, guest:b }, null, 2))
  assert.equal(a.micRequests, 1)
  assert.equal(b.micRequests, 0)
  assert.ok(a.closed && a.voiced > 20 && b.voiced > 20)
  assert.ok(a.first >= start && a.last < b.first && b.first >= start + ask.byteLength / 48)
  assert.match(translated[1]!,fare ? /十五|15/ : /(?:七|7)\s*[点點时時]\s*(?:半|30分?|三十分?)|7[:：]30/)
  assert.match(translated[0]!,fr ? /aéroport/i : /airport/i)
  assert.match(translated[0]!,fr ? /heure|quand/i : fare ? /how much|fare|cost|price/i : /what time|when|how early/i)
  assert.doesNotMatch(translated[1]!,/airport|aéroport/i)
  assert.doesNotMatch(translated[0]!,/\p{Script=Han}/u)
} finally {
  await browser.close()
  await app.close()
  rmSync(cache, { recursive: true, force: true })
}
