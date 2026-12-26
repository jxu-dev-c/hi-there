import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

async function capture(page: Page, name: string) {
  await page.waitForTimeout(245)
  await page.screenshot({ path: 'test-results/' + page.context().browser()?.browserType().name() + '-' + name + '.png' })
}
async function synthetic(page: Page, kind = 'mic') {
  await page.addInitScript(mode => {
    const tracks: MediaStreamTrack[] = []
    const test = { opened: 0, frames: 0, get active() { return tracks.filter(t => t.readyState === 'live').length }, relayed: 0, played: 0, echoCancellation: false }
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
        gain.gain.value = 0
        oscillator.connect(gain).connect(dest)
        oscillator.start()
        void ctx.resume()
        this.ontrack?.({ track:dest.stream.getAudioTracks()[0]! })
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
      if (other instanceof AudioDestinationNode && this.gain.value > 0) destinations.add(this)
      return Reflect.apply(connect,this,[other,output ?? 0,input ?? 0])
    }})
    Object.defineProperty(AudioBufferSourceNode.prototype,'connect',{value:function(this:AudioBufferSourceNode,other:AudioNode){
      if (this.buffer?.length === 960 && destinations.has(other)) test.played++
      return Reflect.apply(connect,this,[other])
    }})
    const nativeFetch = window.fetch
    window.fetch = (input,init) => {
      if (input === '/api/rtc' && String(init?.body).includes('"start"')) {
        test.frames++
        if (mode === 'device-notice') navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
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
const stats = (page: Page) => page.evaluate(() => (window as unknown as { probe: { opened: number, frames: number, active: number, played: number, relayed: number, echoCancellation: boolean } }).probe)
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
  await expect(button(page, 'Start')).toHaveCount(0)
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
  await expect(button(page, 'Start')).toBeVisible()
  await page.reload()
  await expect(button(page, 'Start')).toBeVisible()
  expect(await page.evaluate(() => document.cookie)).not.toContain('hi-session')
})

test('losing the host session closes the mic and returns to Google login', async ({ page, baseURL }) => {
  await synthetic(page)
  await page.goto('/')
  await expect(button(page, 'Start')).toBeVisible()
  const logout = await page.request.post('/api/logout', { headers: { origin: baseURL! } })
  expect(logout.status()).toBe(204)
  await tap(page, 'Start')
  await expect(page.getByRole('alert')).toContainText('登录已过期')
  await expect(page.getByRole('link', { name: '使用 Google 登录' })).toBeVisible()
  expect(await stats(page)).toMatchObject({ active: 0, frames: 0 })
})

test('home has only two native language menus, Start, and settings at every screen size', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button')).toHaveCount(2)
  await expect(page.getByRole('combobox')).toHaveCount(2)
  await expect(menu(page, 'I speak')).toHaveValue('zh')
  await expect(menu(page, 'They speak')).toHaveValue('en')
  await expect(menu(page, 'I speak').locator('option')).toHaveCount(12)
  for (const [w,h] of [[320,568],[375,667],[393,852],[430,932],[568,320],[667,375],[844,390],[1024,768],[1366,900]] as const) {
    await page.setViewportSize({ width: w, height: h })
    await expect(button(page, 'Start')).toBeInViewport({ ratio: 0.99 })
    const first = (await menu(page,'I speak').boundingBox())!
    const second = (await menu(page,'They speak').boundingBox())!
    expect(first.height).toBeGreaterThanOrEqual(56)
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(h)
    if (w === 393 || w === 1366 || w === 320 || w === 667) await capture(page,'home'+w)
  }
  await menu(page, 'I speak').selectOption('en')
  await expect(menu(page,'They speak')).toHaveValue('zh')
  await menu(page,'I speak').selectOption('pt')
  await page.reload()
  await expect(menu(page,'I speak')).toHaveValue('pt')
  await page.setViewportSize({width:393,height:852})
  await page.emulateMedia({ colorScheme:'dark' })
  await capture(page, 'dark')
  await tap(page, '设置')
  await expect(page.getByRole('group',{name:'收听方式'}).getByRole('button')).toHaveCount(2)
  await expect(button(page,'双机收听')).toHaveAttribute('aria-pressed','true')
  await expect(button(page,'仅看字幕')).toBeVisible()
  await capture(page,'settings')
  await page.getByRole('switch',{name:'同传时保持屏幕常亮'}).click()
  await tap(page,'对话记录')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('one Start opens a QR invitation, closing it releases the host mic without a paid connection', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await expect(page.locator('.mode-pair')).toBeVisible()
  await tap(page,'Start')
  await expect(page.getByText('扫码加入收听')).toBeVisible()
  await expect(page.locator('.invite img')).toBeVisible()
  expect(await stats(page)).toMatchObject({frames:0,opened:1,active:1,echoCancellation:true,played:0})
  await tap(page,'关闭')
  expect(await stats(page)).toMatchObject({frames:0,active:0})
})

test('upgrading retains languages, forgets the retired mode, and uses one local volume', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('hi-there:preferences',JSON.stringify({
    mode:'stereo', pair:['zh','fr'], volumes:[0.4,0.2], face:true, awake:false, mic:'old-device',
  })))
  await page.reload()
  await expect(menu(page,'They speak')).toHaveValue('fr')
  await expect(page.locator('.mode-pair')).toBeVisible()
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('hi-there:preferences')!)))
    .toEqual({mode:'pair', pair:['zh','fr'], volume:0.85, awake:false})
  await tap(page,'设置')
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
  await menu(page,'I speak').selectOption('es')
  await menu(page,'They speak').selectOption('pt')
  await expect(button(page,'Start')).toBeInViewport({ratio:1})
  await tap(page,'Start')
  await expect(page.locator('.invite img')).toBeInViewport({ratio:1})
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await tap(page, '关闭')
  expect((await stats(page)).active).toBe(0)
})

test('conversation history, pause, resume and erase work without audio playback', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page,'仅看字幕')
  await tap(page, 'Start')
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
  await tap(page, 'Start')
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

test('a guest receives only their language and never opens the microphone', async ({ page, browser, baseURL }) => {
  await synthetic(page,'device-notice')
  await page.goto('/')
  await tap(page,'Start')
  await expect(page.getByText('扫码加入收听')).toBeVisible()
  await capture(page,'invite')
  expect((await stats(page)).frames).toBe(0)
  await page.evaluate(() => {
    Object.defineProperty(navigator,'share',{value: async ({url}: {url:string}) => { document.body.dataset.invite = url }})
  })
  await page.locator('.invite button').click()
  const url = await page.locator('body').getAttribute('data-invite')
  expect(url).toContain(baseURL + '/#listen=')
  const guest = await browser.newPage({ viewport:{ width: 375,height:667 }, isMobile:true, hasTouch:true })
  try {
    await synthetic(guest,'deny')
    await guest.goto(url!)
    expect((await (await guest.request.get(baseURL + '/api/status')).json()).authorized).toBe(false)
    // No tap on either device after the guest opens the invitation URL.
    await expect(button(guest, 'Join')).toHaveCount(0)
    await guest.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
    await expect(page.getByText('第一班火车七点半发车。你可以在车站买票。')).toBeVisible()
    await expect(guest.getByText('What time is the first train to the airport?')).toBeVisible()
    const before = await stats(page)
    await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
    await expect.poll(async () => (await stats(page)).played).toBeGreaterThan(before.played + 5)
    expect(await stats(page)).toMatchObject({ opened:1,active:1,frames:1,relayed:0,echoCancellation:true })
    await expect.poll(async () => (await stats(guest)).relayed).toBeGreaterThan(0)
    expect((await stats(guest)).opened).toBe(0)
    await capture(page,'live')
    await expect(page.getByText('What time', { exact: false })).toHaveCount(0)
    await expect(guest.getByText('第一班', { exact:false })).toHaveCount(0)
    await expect(guest.getByText('请问，机场首班车几点出发？')).toHaveCount(0)
    await tap(guest, 'Pause')
    await expect(button(page,'继续同传')).toBeVisible()
    await tap(page,'继续同传')
    await expect(button(guest,'Pause')).toBeVisible()
    await tap(guest,'Leave')
    await expect(page.getByText('另一台设备已离开')).toBeVisible()
    expect((await stats(page)).active).toBe(0)
  } finally { await guest.close() }
})

test('permission denial and cancelled permission prompt leave no recording', async ({ page }) => {
  await synthetic(page,'deny')
  await page.goto('/')
  await tap(page,'Start')
  await expect(page.getByRole('heading',{name:'需要麦克风权限'})).toBeVisible()
  await tap(page,'知道了')
  expect((await stats(page)).active).toBe(0)
})

test('cancel while waiting for the OS microphone response stops a late track', async ({ page }) => {
  await synthetic(page,'slow')
  await page.goto('/')
  await tap(page,'Start')
  await tap(page, '取消')
  await page.waitForTimeout(1300)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await stats(page)).toMatchObject({ active:0, frames:0, opened:1 })
})

test('localized listener entry does not request any microphone or permission', async ({ page }) => {
  await synthetic(page,'deny')
  const cases = [['ja','通訳が終了しました'],['fr','Session terminée'],['ar','انتهت الجلسة'],['pt','Sessão encerrada']] as const
  for (const [language, ended] of cases) {
    await page.goto('/#listen=example&lang=' + language)
    await expect(page.getByText(ended)).toBeVisible()
    expect(new URL(page.url()).hash).toBe('')
    expect((await stats(page)).opened).toBe(0)
    await page.goto('about:blank')
  }
})

test('switching away pauses, a lost network releases the microphone, and the conversation can resume', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page,'仅看字幕')
  await tap(page,'Start')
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
