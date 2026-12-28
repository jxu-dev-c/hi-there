import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

async function capture(page: Page, name: string) {
  await page.waitForTimeout(245)
  await page.screenshot({ path: 'test-results/' + page.context().browser()?.browserType().name() + '-' + name + '.png' })
}
async function synthetic(page: Page, kind = 'mic') {
  await page.addInitScript(mode => {
    const tracks: MediaStreamTrack[] = []
    const test = { peak: 0, opened: 0, frames: 0, get active() { return tracks.filter(t => t.readyState === 'live').length }, relayed: 0, played: 0, echoCancellation: false }
    Object.assign(window, { probe: test })
    const NativeSocket = window.WebSocket
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', e => {
          if (e.data instanceof ArrayBuffer && new Uint8Array(e.data)[4]) test.relayed++
        })
      }
    }
    // Only replace the OpenAI peer, keeping real Web Audio, the production
    // WebRTC negotiation logic, the guest WebSocket and relay in the test.
    let index = 0
    class Peer {
      side = index++ % 2
      iceGatheringState = 'complete'
      localDescription?: RTCSessionDescriptionInit
      context?: AudioContext
      ontrack?: (event: { track: MediaStreamTrack }) => void
      channel = {
        readyState:'open', onmessage: undefined as ((msg: { data: string }) => void) | undefined,
        send: () => { this.emit({type:'session.closed'}) },
      }
      createDataChannel() { return this.channel }
      addTrack() {}
      async createOffer() { return {type:'offer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'} }
      async setLocalDescription(desc: RTCSessionDescriptionInit) { this.localDescription = desc }
      emit(msg: object) { this.channel.onmessage?.({ data: JSON.stringify(msg) }) }
      async setRemoteDescription() {
        this.emit({ type:'session.started' })
        const ctx = this.context = new AudioContext()
        const dest = ctx.createMediaStreamDestination()
        const oscillator = ctx.createOscillator()
        const gain = ctx.createGain()
        gain.gain.value = mode === 'direction' || mode === 'echo' ? (this.side === 0 ? 0.03 : 0.12) : 0
        oscillator.connect(gain).connect(dest)
        oscillator.start()
        void ctx.resume()
        this.ontrack?.({ track:dest.stream.getAudioTracks()[0]! })
        if (mode === 'echo') {
          // The test decides what this microphone hears and each side translates.
          Object.assign(window, { [this.side ? 'forThem' : 'forMe']: (type: string, delta: string) =>
            this.emit({ type:`session.${type}_transcript.delta`, delta, start_ms:0, end_ms:60 }) })
          return
        }
        const words = this.side === 0 ? ['第一班火车','七点半发车。','你可以在车站买票。'] : ['What time',' is the first train',' to the airport?']
        setTimeout(() => this.emit({type:'session.input_transcript.delta',delta:'请问，机场首班车几点出发？',start_ms:0,end_ms:60}), 75)
        words.forEach((delta,i) => setTimeout(() => this.emit({
          type:'session.output_transcript.delta',start_ms:i*180 + 120,end_ms:i*180 + 300,delta,
        }),i*180 + 120))
      }
      close() { void this.context?.close(); this.context = undefined }
    }
    Object.defineProperty(window,'RTCPeerConnection',{value:Peer})
    // Count only audio queued on this phone, separately from relay traffic.
    const connect = AudioNode.prototype.connect
    const destinations = new WeakSet<AudioNode>()
    Object.defineProperty(GainNode.prototype,'connect',{value:function(this:GainNode, other:AudioNode, output?:number, input?:number){
      if (other instanceof AudioDestinationNode && this.gain.value > 0) {
        destinations.add(this)
        // Measure the input to the output gain without sounding the test tones.
        this.gain.value = 0
      }
      return Reflect.apply(connect,this,[other,output ?? 0,input ?? 0])
    }})
    Object.defineProperty(AudioBufferSourceNode.prototype,'connect',{value:function(this:AudioBufferSourceNode,other:AudioNode){
      if (this.buffer?.length === 960 && destinations.has(other)) {
        test.played++
        test.peak = Math.max(test.peak, ...this.buffer.getChannelData(0))
      }
      return Reflect.apply(connect,this,[other])
    }})
    const nativeFetch = window.fetch
    window.fetch = (input,init) => {
      if (input === '/api/rtc' && String(init?.body).includes('"start"')) {
        test.frames++
      }
      return nativeFetch(input,init)
    }
    const devices = new EventTarget()
    Object.defineProperty(navigator, 'mediaDevices', { value: devices })
    Object.defineProperty(devices, 'getUserMedia', { value: async ({ audio }: {audio: MediaTrackConstraints}) => {
      test.opened++
      test.echoCancellation = audio.echoCancellation === true ||
        !!(typeof audio.echoCancellation === 'object' && audio.echoCancellation.ideal)
      if (mode === 'deny') throw new DOMException('denied', 'NotAllowedError')
      if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 1100))
      const ctx = new AudioContext()
      const stream = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      gain.gain.value = 0.06
      osc.connect(gain).connect(stream)
      osc.start()
      void ctx.resume()
      const track = stream.stream.getAudioTracks()[0]!
      const stop = track.stop.bind(track)
      track.getSettings = () => ({ deviceId: 'builtin' })
      tracks.push(track)
      track.stop = () => { stop(); void ctx.close() }
      return stream.stream
    } })
    Object.defineProperty(devices, 'enumerateDevices', { value: async () => [
      { deviceId: 'builtin', label: 'iPhone 麦克风', kind: 'audioinput' },
      { deviceId: 'other', label: 'Headset', kind: 'audioinput' },
    ] })
  }, kind)
}
const stats = (page: Page) => page.evaluate(() => (window as unknown as { probe: { peak: number, opened: number, frames: number, active: number, played: number, relayed: number, echoCancellation: boolean } }).probe)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const tap = async (page: Page, name: string) => { await button(page, name).click({ timeout: 6500 }) }
const waitForWords = async (page: Page) => {
  await expect(page.getByText('第一班火车七点半发车。你可以在车站买票。')).toBeVisible()
  await expect(page.getByText('What time is the first train to the airport?')).toBeVisible()
}

const chooseMode = async (page: Page, name: string) => {
  await tap(page, '设置')
  await tap(page, name)
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
const menu = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true })

test.beforeEach(async ({ page }) => {
  const start = await page.request.get('/api/login', { maxRedirects: 0 })
  const params = new URL(start.headers().location!).searchParams
  const callback = await page.request.get('/api/callback', {
    params: { state: params.get('state')!, code: params.get('nonce')! }, maxRedirects: 0,
  })
  expect(callback.headers().location).toBe('/')
})

test('logout persists and old activation links never start a microphone or paid call', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await tap(page, '设置')
  await tap(page, '退出登录')
  const login = page.getByRole('link', { name: '使用 Google 登录' })
  await expect(login).toBeVisible()
  await page.goto('/#activate=retired')
  await page.reload()
  await expect(login).toHaveAttribute('href', '/api/login')
  await expect(button(page, '开始')).toHaveCount(0)
  expect(new URL(page.url()).hash).toBe('')
  expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
  await capture(page, 'login')
  await page.goto('/#login=denied')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('没有主机权限')
  // Intercept the first hop because browser redirects bypass Playwright routes.
  await page.route('/api/login', async route => {
    const start = await route.fetch({ maxRedirects: 0 })
    const params = new URL(start.headers().location!).searchParams
    const callback = new URL(params.get('redirect_uri')!)
    callback.searchParams.set('state', params.get('state')!)
    callback.searchParams.set('code', params.get('nonce')!)
    return route.fulfill({
      contentType: 'text/html', headers: { 'set-cookie': start.headers()['set-cookie']! },
      body: `<a href="${callback.href}">Test account</a>`,
    })
  })
  await login.click()
  await page.getByRole('link', { name: 'Test account' }).click()
  await expect(button(page, '我有两台设备')).toBeVisible()
  await page.reload()
  await expect(button(page, '我有两台设备')).toBeVisible()
  expect(await page.evaluate(() => document.cookie)).not.toContain('hi-session')
})

for (const mode of ['pocket', 'text']) {
  test('expired login stops ' + mode + ' and returns to Google login', async ({ page, baseURL }) => {
    await synthetic(page)
    await page.goto('/')
    const pocket = mode === 'pocket'
    await tap(page, pocket ? '我有两台设备' : '只有一台，改用字幕')
    const logout = await page.request.post('/api/logout', { headers: { origin: baseURL! } })
    expect(logout.status()).toBe(204)
    const rejected = page.waitForResponse(r => r.url().endsWith(pocket ? '/api/room' : '/api/rtc'))
    await tap(page, pocket ? '收音机' : '开始')
    expect((await rejected).status()).toBe(401)
    await expect(page.getByRole('alert')).toContainText('登录已过期')
    await expect(page.getByRole('link', { name: '使用 Google 登录' })).toBeVisible()
    expect(await stats(page)).toMatchObject({ active: 0, opened: pocket ? 0 : 1, frames: pocket ? 0 : 1 })
  })
}

test('caption mode has only native language menus, Start, and settings at every screen size', async ({ page }) => {
  await page.goto('/')
  await tap(page, '只有一台，改用字幕')
  await expect(page.getByRole('button')).toHaveCount(2)
  await expect(page.locator('.setup').getByRole('combobox')).toHaveCount(2)
  await expect(menu(page, '我说')).toHaveValue('zh')
  await expect(menu(page, '对方说')).toHaveValue('en')
  await expect(menu(page, '我说').locator('option')).toHaveCount(12)
  for (const [w,h] of [[320,568],[375,667],[393,852],[430,932],[568,320],[667,375],[844,390],[1024,768],[1366,900]] as const) {
    await page.setViewportSize({ width: w, height: h })
    await expect(button(page, '开始')).toBeInViewport({ ratio: 0.99 })
    const first = (await menu(page,'我说').boundingBox())!
    const second = (await menu(page,'对方说').boundingBox())!
    expect(first.height).toBeGreaterThanOrEqual(56)
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(h)
    if (w === 393 || w === 1366 || w === 320 || w === 667) await capture(page,'home'+w)
  }
  await menu(page, '我说').selectOption('en')
  await expect(menu(page,'对方说')).toHaveValue('zh')
  await menu(page,'我说').selectOption('pt')
  await page.reload()
  await expect(menu(page,'我说')).toHaveValue('pt')
  await page.setViewportSize({width:393,height:852})
  await page.emulateMedia({ colorScheme:'dark' })
  await capture(page, 'dark')
  await tap(page, '设置')
  await expect(page.getByRole('group',{name:'收听方式'}).getByRole('button')).toHaveCount(2)
  await expect(button(page,'仅看字幕')).toHaveAttribute('aria-pressed','true')
  await expect(button(page,'口袋同传')).toBeVisible()
  await capture(page,'settings')
  await page.getByRole('switch',{name:'同传时保持屏幕常亮'}).click()
  await tap(page,'对话记录')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('pocket is the default and settings offer only pocket and captions', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await expect(button(page, '我有两台设备')).toBeVisible()
  await expect(button(page, '开始')).toHaveCount(0)
  await tap(page, '设置')
  const modes = page.getByRole('group', { name: '收听方式' })
  await expect(modes.getByRole('button')).toHaveCount(2)
  await expect(button(page, '口袋同传')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '仅看字幕')).toHaveAttribute('aria-pressed', 'false')
  expect(await stats(page)).toMatchObject({ frames: 0, opened: 0 })
  await expect(page.getByRole('slider')).toHaveCount(1)
  await tap(page,'静音')
  await expect(page.getByRole('slider')).toHaveValue('0')
  await tap(page,'取消静音')
  await expect(page.getByRole('slider')).toHaveValue('85')
})

test('large text keeps the language menus and invitation readable on a small screen', async ({ page }) => {
  await synthetic(page)
  await page.setViewportSize({width:375,height:667})
  await page.goto('/')
  await page.addStyleTag({content: ':root { font-size: 200% }'})
  await tap(page, '我有两台设备')
  await tap(page, '收音机')
  await expect(page.locator('.invite img')).toBeInViewport({ratio:1})
  await tap(page, '取消配对')
  await tap(page, '只有一台，改用字幕')
  await menu(page,'我说').selectOption('es')
  await menu(page,'对方说').selectOption('pt')
  await expect(button(page,'开始')).toBeInViewport({ratio:1})
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  expect((await stats(page)).active).toBe(0)
})

test('conversation history, pause, resume and erase work without audio playback', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page,'仅看字幕')
  await tap(page, '开始')
  await waitForWords(page)
  expect(await stats(page)).toMatchObject({played:0, active:1})
  await tap(page, '核对原话')
  await expect(page.getByText('请问，机场首班车几点出发？')).toHaveCount(1)
  await tap(page, '仅译文')
  await expect(page.getByText('请问，机场首班车几点出发？')).toHaveCount(0)
  await tap(page, '仅原话')
  await expect(page.locator('dialog .line')).toHaveCount(1)
  await tap(page, '关闭')
  await tap(page, '暂停')
  await expect(page.getByText('已暂停')).toBeVisible()
  expect((await stats(page)).active).toBe(0)
  await tap(page, '继续同传')
  await expect(button(page, '暂停')).toBeVisible()
  await expect(page.getByText('第一班火车七点半发车。你可以在车站买票。')).toHaveCount(2)
  await tap(page, '结束')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await tap(page,'设置')
  await tap(page,'对话记录')
  await expect(page.getByRole('heading',{name:'对话记录'})).toBeVisible()
  expect((await stats(page)).active).toBe(0)
  await capture(page,'review')
  await tap(page,'清除记录')
  await tap(page,'确认清除')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('第一班')
})

test('text-only keeps translating through device notifications without playing audio', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page, '仅看字幕')
  await page.reload()
  await expect(page.locator('.mode-text')).toBeVisible()
  await tap(page, '开始')
  await expect(button(page,'暂停')).toBeVisible()
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await waitForWords(page)
  expect((await stats(page)).played).toBe(0)
  await expect(page.locator('.flipped')).toHaveCount(1)
  await capture(page,'face')
  await tap(page,'翻转对方的字幕')
  await expect(page.locator('.flipped')).toHaveCount(0)
  expect((await stats(page)).active).toBe(1)
  await tap(page,'结束')
  expect((await stats(page)).active).toBe(0)
})

test('permission denial and cancelled permission prompt leave no recording', async ({ page }) => {
  await synthetic(page,'deny')
  await page.goto('/')
  await tap(page, '只有一台，改用字幕')
  await tap(page,'开始')
  await expect(page.getByRole('heading',{name:'需要麦克风权限'})).toBeVisible()
  await tap(page,'知道了')
  expect((await stats(page)).active).toBe(0)
})

test('cancel while waiting for the OS microphone response stops a late track', async ({ page }) => {
  await synthetic(page,'slow')
  await page.goto('/')
  await tap(page, '只有一台，改用字幕')
  await tap(page,'开始')
  await tap(page, '取消')
  await page.waitForTimeout(1300)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await stats(page)).toMatchObject({ active:0, frames:0, opened:1 })
})

test('an expired pocket link never opens the microphone or starts a call', async ({ page }) => {
  await synthetic(page, 'deny')
  await page.goto('/#pocket=00000000-0000-0000-0000-000000000000')
  await expect(page.getByText('配对码已失效')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
})

test('switching away pauses, a lost network releases the microphone, and the conversation can resume', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page,'仅看字幕')
  await tap(page,'开始')
  await waitForWords(page)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect(page.getByText('切到后台，已暂停')).toBeVisible()
  expect((await stats(page)).active).toBe(0)
  await tap(page,'知道了')
  await tap(page,'继续同传')
  await expect(button(page,'暂停')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect(page.getByRole('heading',{name:'连接已中断'})).toBeVisible()
  expect((await stats(page)).active).toBe(0)
  await tap(page,'知道了')
  await tap(page,'继续同传')
  await expect(button(page,'暂停')).toBeVisible()
  await tap(page,'结束')
})

async function pocketInvite(page: Page, role = '收音机') {
  await page.goto('/')
  await expect(menu(page, '我说')).toHaveCount(0)
  await expect(button(page, '我有两台设备')).toBeInViewport()
  await capture(page, 'pocket-intro' + page.viewportSize()?.width)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: async ({ url }: { url: string }) => { document.body.dataset.invite = url } })
  })
  await tap(page, '我有两台设备')
  await expect(page.locator('.invite img')).toHaveCount(0)
  await tap(page, role)
  await expect(page.locator('.invite img')).toBeInViewport({ ratio: 1 })
  await capture(page, 'pocket-scan' + page.viewportSize()?.width)
  await tap(page, '分享配对链接')
  const url = await page.locator('body').getAttribute('data-invite')
  expect(url).toMatch(/\/#pocket=[0-9a-f-]{36}$/)
  expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
  return url!
}

test('pocket setup pairs before language selection and sends only my audio and captions to headphones', async ({ page, browser }) => {
  await synthetic(page, 'direction')
  const url = await pocketInvite(page)
  const guest = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  try {
    await synthetic(guest, 'deny')
    await guest.addInitScript(() => Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } }))
    await guest.goto(url)
    await expect(page.getByText('在口袋机上试音')).toBeVisible()
    await capture(page, 'pocket-check')
    await tap(guest, '播放提示音')
    await expect(button(guest, '我在耳机里听到了')).toBeVisible()
    await capture(guest, 'pocket-confirm')
    expect(await guest.evaluate(() => Reflect.get(navigator, 'audioSession').type)).toBe('playback')
    await expect(button(page, '开始')).toHaveCount(0)
    await tap(guest, '我在耳机里听到了')
    await expect(menu(page, '我说')).toHaveValue('zh')
    await menu(page, '我说').selectOption('fr')
    await menu(page, '对方说').selectOption('ja')
    await capture(page, 'pocket-languages')
    expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
    expect(await stats(guest)).toMatchObject({ opened: 0, frames: 0 })
    await guest.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const negotiation = page.waitForRequest(request => request.url().endsWith('/api/rtc'))
    await tap(page, '开始')
    expect((await negotiation).postDataJSON().config).toEqual({ mode: 'pocket', pair: ['fr', 'ja'] })
    await expect(page.getByRole('region', { name: '日本語' })).toContainText('What time')
    await expect(guest.getByRole('region', { name: 'Français' })).toContainText('第一班火车')
    await expect(page.getByText(/第一班/)).toHaveCount(0)
    await expect(guest.getByText(/What time|请问/)).toHaveCount(0)
    await expect.poll(async () => (await stats(page)).peak).toBeGreaterThan(0.08)
    await expect.poll(async () => (await stats(guest)).peak).toBeGreaterThan(0.01)
    expect((await stats(guest)).peak).toBeLessThan(0.06)
    expect(await stats(guest)).toMatchObject({ opened: 0, frames: 0 })
    expect(await stats(page)).toMatchObject({ opened: 1, active: 1, frames: 1, echoCancellation: true })
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      Object.defineProperty(document, 'hidden', { value: false })
    })
    await expect(page.getByText('切到后台，已暂停')).toBeVisible()
    expect((await stats(page)).active).toBe(0)
    await tap(page, '知道了')
    await tap(page, '继续同传')
    await expect(button(guest, '暂停')).toBeVisible()
    await guest.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
    await expect(guest.getByText('音频被中断')).toBeVisible()
    await expect(page.getByText('在口袋机上试音')).toBeVisible()
    expect((await stats(page)).active).toBe(0)
    await tap(guest, '播放提示音')
    await tap(guest, '我在耳机里听到了')
    await expect(menu(page, '我说')).toHaveValue('fr')
    await expect(button(page, '开始')).toBeVisible()
  } finally { await guest.close() }
})

test('the loudspeaker heard by its own microphone never reaches the headphones', async ({ page, browser }) => {
  await synthetic(page, 'echo')
  const url = await pocketInvite(page)
  const guest = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  try {
    await synthetic(guest, 'deny')
    await guest.goto(url)
    await tap(guest, '播放提示音')
    await tap(guest, '我在耳机里听到了')
    await tap(page, '开始')
    await expect(button(guest, '暂停')).toBeVisible()
    await expect.poll(async () => (await stats(page)).peak).toBeGreaterThan(0.08)
    const emit = (to: 'forMe' | 'forThem', type: 'input' | 'output', text: string) => page.evaluate(
      ([to, type, text]) => Reflect.get(window, to!)(type, text), [to, type, text])
    const mine = guest.getByRole('region', { name: '中文' })
    const resetPeak = () => guest.evaluate(() => { Reflect.get(window, 'probe').peak = 0 })

    await emit('forMe', 'input', '请问去机场的第一班火车是几点？')
    await emit('forThem', 'output', 'What time is the first train to the airport?')
    await emit('forMe', 'input', ' What time is the first train to the airport?')
    await emit('forMe', 'output', '去机场的首班车几点？')
    // Let queued sound drain, then require continued but silent playback.
    await guest.waitForTimeout(600)
    await resetPeak()
    const { played } = await stats(guest)
    await expect.poll(async () => (await stats(guest)).played).toBeGreaterThan(played + 10)
    expect((await stats(guest)).peak).toBeLessThan(0.001)
    await expect(mine).not.toContainText('首班车')

    await emit('forMe', 'input', ' It leaves at half past seven, from platform two.')
    await emit('forMe', 'output', '七点半从二号站台发车。')
    await expect(mine).toContainText('七点半从二号站台发车。')
    await expect.poll(async () => (await stats(guest)).peak).toBeGreaterThan(0.01)
    await expect(mine).not.toContainText('首班车')
    // Release the one-call lease before the next test.
    const released = page.waitForResponse(r => r.url().endsWith('/api/rtc') && r.request().postData()!.includes('release'))
    await tap(page, '结束')
    await released
  } finally { await guest.close() }
})

test('pocket links can be redeemed inside the installed app and reloading retains the pairing', async ({ page, browser, baseURL }) => {
  await synthetic(page)
  await page.setViewportSize({ width: 320, height: 568 })
  const url = await pocketInvite(page)
  const guest = await browser.newPage()
  try {
    await synthetic(guest, 'deny')
    await guest.goto(baseURL!)
    await guest.getByText('用配对链接加入').click()
    const field = guest.getByLabel('配对链接', { exact: true })
    await field.fill('https://example.com/#pocket=invalid')
    await tap(guest, '加入')
    await expect(guest.getByRole('alert')).toBeVisible()
    await field.fill(url)
    await tap(guest, '加入')
    await expect(button(guest, '播放提示音')).toBeVisible()
    await expect(page.getByText('在口袋机上试音')).toBeVisible()
    await guest.reload()
    await tap(guest, '播放提示音')
    await tap(guest, '我在耳机里听到了')
    await expect(button(page, '开始')).toBeVisible()
    await menu(page, '对方说').selectOption('fr')
    await page.reload()
    await expect(menu(page, '对方说')).toHaveValue('fr')
    await chooseMode(page, '仅看字幕')
    await chooseMode(page, '口袋同传')
    await expect(menu(page, '对方说')).toHaveValue('fr')
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(page.getByText('已配对，等待口袋机')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(menu(page, '对方说')).toHaveValue('fr')
    expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
    await tap(guest, '解除配对')
    await expect(button(page, '我有两台设备')).toBeVisible()
    await page.reload()
    await tap(page, '只有一台，改用字幕')
    await expect(page.locator('.mode-text')).toBeVisible()
  } finally { await guest.close() }
})

test('pocket setup can be cancelled or switched without opening audio', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await page.reload()
  for (const [width, height] of [[320,568],[430,932],[568,320],[844,390]] as const) {
    await page.setViewportSize({ width, height })
    await expect(button(page, '我有两台设备')).toBeInViewport({ ratio: 0.99 })
    await tap(page, '我有两台设备')
    await tap(page, '收音机')
    await expect(page.locator('.invite img')).toBeInViewport({ ratio: 0.99 })
    await expect(button(page, '取消配对')).toBeInViewport({ ratio: 0.99 })
    await expect(page.locator('.home-body').getByRole('combobox')).toHaveCount(0)
    await tap(page, '取消配对')
  }
  await tap(page, '我有两台设备')
  await tap(page, '口袋机')
  await expect(page.locator('.invite img')).toBeVisible()
  await chooseMode(page, '仅看字幕')
  await expect(menu(page, '对方说')).toHaveValue('en')
  expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
})

test('a denied microphone can be retried without repeating the earphone check', async ({ page, browser }) => {
  await synthetic(page, 'deny')
  const url = await pocketInvite(page)
  const guest = await browser.newPage()
  try {
    await synthetic(guest, 'deny')
    await guest.goto(url)
    await tap(guest, '播放提示音')
    await tap(guest, '我在耳机里听到了')
    await tap(page, '开始')
    await expect(page.getByText('需要麦克风权限')).toBeVisible()
    await tap(page, '知道了')
    await expect(button(page, '开始')).toBeVisible()
    await expect(guest.getByText('搞定！可以熄屏了')).toBeVisible()
    await tap(page, '设置')
    await tap(page, '断开口袋机')
    await expect(guest.getByText('收听已结束')).toBeVisible()
    expect(await stats(page)).toMatchObject({ opened: 1, active: 0, frames: 0 })
  } finally { await guest.close() }
})

test('the initiating phone can play in a pocket while the scanning phone captures and speaks', async ({ page, browser }) => {
  await synthetic(page, 'deny')
  const first = await pocketInvite(page)
  await tap(page, '口袋机')
  await expect(button(page, '口袋机')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('用另一台设备扫码，作为收音机')).toBeVisible()
  await tap(page, '分享配对链接')
  const url = await page.locator('body').getAttribute('data-invite')
  expect(url).not.toEqual(first)
  const mic = await browser.newPage({ viewport: { width: 393, height: 852 }, isMobile: true })
  try {
    await synthetic(mic, 'direction')
    await mic.goto(url!)
    await expect(mic.getByText('在口袋机上试音')).toBeVisible()
    await tap(page, '播放提示音')
    await tap(page, '我在耳机里听到了')
    await expect(page.getByText('搞定！可以熄屏了')).toBeVisible()
    await capture(page, 'pocket-done')
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const negotiation = mic.waitForRequest(r => r.url().endsWith('/api/rtc'))
    await tap(mic, '开始')
    const { grant, id } = (await negotiation).postDataJSON()
    expect(grant.role).toBe('host')
    expect(grant.room).toBe(id)
    await expect(mic.getByText(/What time/)).toBeVisible()
    await expect(page.getByText(/第一班火车/)).toBeVisible()
    await expect.poll(async () => (await stats(page)).peak).toBeGreaterThan(0.01)
    expect((await stats(page)).peak).toBeLessThan(0.06)
    expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
    expect(await stats(mic)).toMatchObject({ opened: 1, frames: 1 })
    await tap(page, '暂停')
    await expect(page.getByText('请在收音机上继续同传')).toBeVisible()
    await expect(button(mic, '继续同传')).toBeVisible()
    expect((await stats(mic)).active).toBe(0)
    await tap(mic, '继续同传')
    await expect(button(page, '暂停')).toBeVisible()
    await tap(mic, '结束')
    await expect(button(mic, '开始')).toBeVisible()
    await expect(page.getByText('搞定！可以熄屏了')).toBeVisible()
    expect((await stats(mic)).active).toBe(0)
    await tap(mic, '开始')
    await expect(button(page, '暂停')).toBeVisible()
    await tap(mic, '结束')
    await tap(page, '解除配对')
    await expect(mic.getByText('收听已结束')).toBeVisible()
  } finally { await mic.close() }
})

test('pocket standby stays paired before Start with a hidden listener and no browser intervals', async ({ page, browser }) => {
  test.setTimeout(55_000)
  await synthetic(page, 'direction')
  const url = await pocketInvite(page)
  const pocket = await browser.newPage()
  try {
    await synthetic(pocket, 'deny')
    await pocket.addInitScript(() => {
      const interval = window.setInterval.bind(window)
      // Simulate iOS throttling JS timers. The relay still has its normal
      // 17-second heartbeat limit. Neither phone has started translation.
      window.setInterval = ((fn: TimerHandler, ms: number) => interval(() => {
        if (!document.hidden && typeof fn === 'function') fn()
      }, ms)) as typeof window.setInterval
    })
    await pocket.goto(url)
    await tap(pocket, '播放提示音')
    await tap(pocket, '我在耳机里听到了')
    await expect(button(page, '开始')).toBeVisible()
    await pocket.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const before = await stats(pocket)
    await page.waitForTimeout(31_000)
    await expect(pocket.getByText('搞定！可以熄屏了')).toBeVisible()
    await expect(menu(page, '我说')).toBeVisible()
    expect(await stats(page)).toMatchObject({ opened: 0, frames: 0 })
    const idle = await stats(pocket)
    expect(idle).toMatchObject({ opened: 0, frames: 0, peak: 0 })
    expect(idle.played - before.played).toBeGreaterThan(450)
    expect(idle.relayed - before.relayed).toBeGreaterThan(450)
    await tap(page, '开始')
    await expect(pocket.getByText(/第一班火车/)).toBeVisible()
    await expect.poll(async () => (await stats(pocket)).peak).toBeGreaterThan(0.01)
    await tap(page, '结束')
    await expect(button(page, '开始')).toBeVisible()
    await expect(pocket.getByText('搞定！可以熄屏了')).toBeVisible()
    expect((await stats(page)).active).toBe(0)
    await chooseMode(page, '仅看字幕')
    await expect(menu(page, '对方说')).toBeVisible()
    await expect(page.getByText(/2 分钟内/)).toHaveCount(0)
  } finally { await pocket.close() }
})

test('immersive listening is off by default, stays on the pocket device and covers only live audio', async ({ page, browser }) => {
  await synthetic(page, 'direction')
  const url = await pocketInvite(page)
  const pocket = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  try {
    await synthetic(pocket, 'deny')
    // Count the looped masking noise that has started and not been told to stop.
    await pocket.addInitScript(() => {
      const playing = new Set<AudioBufferSourceNode>()
      Object.defineProperty(window, 'masking', { get: () => playing.size })
      const { start, stop } = AudioBufferSourceNode.prototype
      AudioBufferSourceNode.prototype.start = function (...args) { if (this.loop) playing.add(this); start.apply(this, args) }
      AudioBufferSourceNode.prototype.stop = function (...args) { playing.delete(this); stop.apply(this, args) }
    })
    const masking = () => pocket.evaluate(() => Reflect.get(window, 'masking') as number)
    const toggle = pocket.getByRole('switch', { name: '沉浸收听' })
    const slider = pocket.getByRole('slider', { name: '掩蔽声音量' })
    await pocket.goto(url)
    await tap(pocket, '播放提示音')
    await tap(pocket, '我在耳机里听到了')
    await tap(pocket, '沉浸收听 · 未开启')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(slider).toHaveCount(0)
    expect(await masking()).toBe(0)
    await toggle.click()
    await slider.fill('70')
    expect(await masking()).toBe(1) // Preview while adjusting.
    await capture(pocket, 'immersion')
    await tap(pocket, '关闭')
    expect(await masking()).toBe(0)

    await tap(page, '开始')
    await expect(pocket.getByText(/第一班火车/)).toBeVisible()
    expect(await masking()).toBe(1)
    await capture(pocket, 'immersion-live')
    await tap(pocket, '沉浸收听')
    await toggle.click()
    expect(await masking()).toBe(0)
    await toggle.click()
    await tap(pocket, '关闭')
    expect(await masking()).toBe(1)
    await tap(page, '暂停')
    await expect(pocket.getByText('请在收音机上继续同传')).toBeVisible()
    expect(await masking()).toBe(0)
    await tap(page, '继续同传')
    await expect(button(pocket, '暂停')).toBeVisible()
    expect(await masking()).toBe(1)
    await tap(page, '结束')
    await expect(button(pocket, '沉浸收听 · 已开启')).toBeVisible()
    expect(await masking()).toBe(0)

    await pocket.reload()
    await tap(pocket, '播放提示音')
    await tap(pocket, '我在耳机里听到了')
    await tap(pocket, '沉浸收听 · 已开启')
    await expect(slider).toHaveValue('70')
    expect(await stats(pocket)).toMatchObject({ opened: 0, frames: 0 })
    expect(await page.evaluate(() => localStorage.getItem('hi-there:immersion'))).toBeNull()
  } finally { await pocket.close() }
})

test('the credit bar starts from an entered balance and falls with real spend', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await tap(page, '只有一台，改用字幕')
  await tap(page, '设置')
  await expect(page.getByText(/^本月已用 \$/)).toBeVisible()
  await expect(page.getByRole('meter')).toHaveCount(0)
  await tap(page, '填入余额')
  await page.getByLabel('当前余额（美元）').fill('4')
  await tap(page, '保存')
  const meter = page.getByRole('meter', { name: 'API 余额' })
  await expect(meter).toHaveAttribute('aria-valuenow', '4')
  await expect(page.getByText('约可同传 40分钟')).toBeVisible()
  await meter.scrollIntoViewIfNeeded()
  await capture(page, 'credit')
  await page.route('/api/usage', async route => {
    const res = await route.fetch()
    const body = await res.json()
    body.days[0].cost += 3.5
    await route.fulfill({ json: body })
  })
  await page.reload()
  await tap(page, '设置')
  await expect(meter).toHaveAttribute('aria-valuenow', '0.5')
  await expect(meter).toHaveClass(/low/)
  await meter.scrollIntoViewIfNeeded()
  await capture(page, 'credit-low')
  await page.route('/api/usage', route => route.fulfill({ status: 502, json: { code: 'admin' } }))
  await page.reload()
  await tap(page, '设置')
  await expect(page.getByRole('alert')).toContainText('Admin Key 无效')
  await expect(page.getByRole('link', { name: '在 OpenAI 查看' })).toBeVisible()
})

const titles = { en: 'Settings', ja: '設定', ko: '설정', fr: 'Réglages', es: 'Ajustes', de: 'Einstellungen', it: 'Impostazioni', pt: 'Ajustes', hi: 'सेटिंग', ar: 'الإعدادات', tr: 'Ayarlar' }
test('the app language changes on the start screen or in settings, and no Chinese is left over', async ({ page }) => {
  const han = () => page.locator('body').evaluate(body => {
    const copy = body.cloneNode(true) as HTMLElement
    // Language names stay in their own script. The artwork greets in both languages.
    copy.querySelectorAll('select, .lang-name, .language-menu, .art, script').forEach(el => el.remove())
    const labels = [...copy.querySelectorAll('*')].flatMap(el => ['aria-label', 'title', 'alt', 'placeholder'].map(name => el.getAttribute(name) ?? ''))
    return (copy.textContent + labels.join()).match(/\p{Script=Han}+/gu)
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await menu(page, '界面语言').selectOption('en')
  await expect(button(page, 'I have two devices')).toBeVisible()
  expect(await han()).toBeNull()
  await tap(page, 'I have one. Use captions')
  await tap(page, 'Settings')
  const dialog = page.getByRole('dialog')
  const choose = dialog.getByRole('combobox')
  for (const [code, title] of Object.entries(titles)) {
    await choose.selectOption(code)
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText(title)
    await expect(page.locator('html')).toHaveAttribute('dir', code === 'ar' ? 'rtl' : 'ltr')
    if (code !== 'ja') expect(await han()).toBeNull()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393)
    await capture(page, 'settings-' + code)
    // The longest labels still leave Start on the smallest screen.
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(page.locator('.start')).toBeInViewport({ ratio: 0.99 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    const [brand, pill, gear] = await Promise.all(['.brand', '.pill', '.topbar .icon-button']
      .map(async selector => (await page.locator(selector).boundingBox())!))
    const [first, last] = code === 'ar' ? [gear!, brand!] : [brand!, gear!]
    expect(first.x + first.width).toBeLessThanOrEqual(pill!.x)
    expect(pill!.x + pill!.width).toBeLessThanOrEqual(last.x)
    expect(first.x).toBeGreaterThanOrEqual(0)
    expect(last.x + last.width).toBeLessThanOrEqual(320)
    expect(brand!.height).toBeLessThan(40)
    await capture(page, 'home-' + code)
    await page.setViewportSize({ width: 393, height: 852 })
    await page.getByRole('button', { name: title, exact: true }).click()
  }
  await choose.selectOption('fr')
  await page.reload()
  await expect(page).toHaveTitle('Hi There · Interprétation en direct à deux')
  await expect(button(page, 'Démarrer')).toBeVisible()
})

test('a new visitor gets their browser language, and "I speak" follows it', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'es-MX' })
  try {
    const page = await context.newPage()
    await page.goto(copy(1) + 'hi-there/')
    await expect(page.getByLabel('Clave de API de OpenAI')).toBeVisible()
    await capture(page, 'login-es')
    await menu(page, 'Idioma de la app').selectOption('de')
    await page.route('https://api.openai.com/**', route => route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }))
    await page.getByLabel('OpenAI-API-Schlüssel').fill('sk-synthetic-audio-only-0000')
    await tap(page, 'Sichern und starten')
    await expect(menu(page, 'Ich spreche')).toHaveValue('de')
    await expect(menu(page, 'Gegenüber')).toHaveValue('en')
    await menu(page, 'Ich spreche').selectOption('it')
    await menu(page, 'App-Sprache').selectOption('ko')
    await expect(menu(page, '나')).toHaveValue('it')
  } finally { await context.close() }
})

// The fixture serves the web edition and a password copy on the next two ports.
const copy = (offset: number) => 'http://localhost:' + (Number(process.env.FIXTURE_PORT || 4475) + offset) + '/'
test('a self-hosted copy signs in with its password', async ({ page }) => {
  await page.goto(copy(2))
  await page.getByLabel('访问密码').fill('not the password')
  await tap(page, '登录')
  await expect(page.getByRole('alert')).toHaveText('密码不正确。')
  await capture(page, 'password')
  await page.getByLabel('访问密码').fill('correct-horse-battery-staple')
  await tap(page, '登录')
  await expect(button(page, '我有两台设备')).toBeVisible()
  await tap(page, '设置')
  await expect(page.getByText('OPENAI_ADMIN_KEY')).toBeVisible()
  await tap(page, '退出登录')
  await expect(page.getByLabel('访问密码')).toBeVisible()
})

test('the web edition keeps the key on this device and calls only OpenAI', async ({ page }) => {
  await synthetic(page)
  const calls: string[] = []
  let refuse = ''
  await page.route('https://api.openai.com/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ headers })
    const key = (await req.allHeaders()).authorization
    calls.push(path + ' ' + key)
    if (path.endsWith('/models')) return route.fulfill({ headers, status: key!.includes('rejected') ? 401 : 200, json: {} })
    if (path.endsWith('/costs')) return route.fulfill({ headers, status: key!.includes('admin') ? 200 : 403, json: { data: [], has_more: false } })
    if (refuse) return route.fulfill({ headers, status: 429, json: { error: { code: refuse } } })
    const { session, transport } = req.postDataJSON()
    expect(session).toMatchObject({ model: 'gpt-live-1.2', store: false })
    return route.fulfill({ headers, json: { transport } })
  })
  const other: string[] = []
  page.on('request', req => { if (/\/api\//.test(new URL(req.url()).pathname)) other.push(req.url()) })
  const home = copy(1) + 'hi-there/'
  await page.goto(home)
  const key = page.getByLabel('OpenAI API 密钥')
  await key.fill('sk-rejected-by-openai-0000')
  await tap(page, '保存并开始')
  await expect(page.getByRole('alert')).toContainText('OpenAI 拒绝了这个密钥')
  await capture(page, 'web-key')
  await key.fill('sk-synthetic-audio-only-0000')
  await tap(page, '保存并开始')
  await expect(button(page, '开始')).toBeVisible()
  await page.reload()
  refuse = 'credit_balance_exhausted'
  await tap(page, '开始')
  await expect(page.getByRole('alert')).toContainText('余额')
  await tap(page, '知道了')
  refuse = ''
  await tap(page, '开始')
  await waitForWords(page)
  await tap(page, '结束')
  await tap(page, '设置')
  await expect(page.getByRole('group', { name: '收听方式' })).toHaveCount(0)
  await page.getByLabel('Admin Key（可选）').fill('sk-proj-without-usage-access')
  await tap(page, '保存')
  await expect(page.getByRole('alert')).toContainText('Admin Key 无效')
  await page.getByLabel('Admin Key（可选）').fill('sk-admin-usage-read-only')
  await tap(page, '保存')
  await expect(button(page, '填入余额')).toBeVisible()
  await tap(page, '移除密钥')
  await expect(key).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('hi-there:keys'))).toBeNull()
  expect(calls.filter(call => call.startsWith('/v1/live/connections'))).toHaveLength(4)
  expect(other).toEqual([])
  // Every installed file has to stay inside the published folder.
  const manifest = await (await page.request.get(home + 'manifest.webmanifest')).json()
  for (const path of [manifest.start_url, manifest.scope]) expect(new URL(path, home).href).toBe(home)
  for (const icon of manifest.icons) expect((await page.request.get(new URL(icon.src, home).href)).status()).toBe(200)
})
