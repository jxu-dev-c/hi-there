import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

async function capture(page: Page, name: string) {
  await page.waitForTimeout(245)
  await page.screenshot({ path: 'test-results/' + page.context().browser()?.browserType().name() + '-' + name + '.png' })
}
async function synthetic(page: Page, kind = 'mic') {
  await page.addInitScript(mode => {
    const tracks: MediaStreamTrack[] = []
    const test = { opened: 0, frames: 0, get active() { return tracks.filter(t => t.readyState === 'live').length }, received: [0,0] }
    Object.assign(window, { probe: test })
    const NativeSocket = window.WebSocket
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', e => {
          if (e.data instanceof ArrayBuffer && new Uint8Array(e.data)[4]) test.received[1]!++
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
        if (mode === 'quiet') return
        words.forEach((delta,i) => setTimeout(() => this.emit({
          type:'session.output_transcript.delta',start_ms:i*180 + 120,end_ms:i*180 + 300,delta,
        }),i*180 + 120))
      }
      close() { void this.context?.close(); this.context = undefined }
    }
    Object.defineProperty(window,'RTCPeerConnection',{value:Peer})
    // Observe the speaker side after demultiplexing, never the raw microphone.
    const connect = AudioNode.prototype.connect
    const destinations = new WeakMap<AudioNode,number>()
    Object.defineProperty(GainNode.prototype,'connect',{value:function(this:GainNode, other:AudioNode, output?:number, input?:number){
      if(other instanceof ChannelMergerNode) destinations.set(this,input || 0)
      else if (mode !== 'deny' && other instanceof AudioDestinationNode && this.gain.value > 0) destinations.set(this,0)
      return Reflect.apply(connect,this,[other,output ?? 0,input ?? 0])
    }})
    Object.defineProperty(AudioBufferSourceNode.prototype,'connect',{value:function(this:AudioBufferSourceNode,other:AudioNode){
      const side = destinations.get(other)
      if (this.buffer?.length === 960 && side !== undefined) test.received[side]!++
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
    Object.defineProperty(devices, 'getUserMedia', { value: async () => {
      test.opened++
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
    if (mode === 'mono') Object.defineProperty(AudioDestinationNode.prototype, 'maxChannelCount', { get: () => 1 })
  }, kind)
}
const stats = (page: Page) => page.evaluate(() => (window as unknown as { probe: { opened: number, frames: number, active: number, received: number[] } }).probe)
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
  await expect(button(page,'共用耳机')).toHaveAttribute('aria-pressed','true')
  await page.getByRole('switch',{name:'同传时保持屏幕常亮'}).click()
  await tap(page,'对话记录')
  await expect(page.getByText('还没有对话记录')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('one Start shows both ear assignments until the first translation, without a sound check or confirmation', async ({ page }) => {
  await synthetic(page,'quiet')
  await page.goto('/')
  await tap(page,'Start')
  await expect(page.getByText('左耳自己戴')).toBeVisible()
  await expect(page.getByText('右耳给对方')).toBeVisible()
  await expect(page.getByText('戴好就可以说话了')).toBeVisible()
  await expect(page.locator('.assignment').first()).toHaveText('L中文左耳自己戴')
  await expect(page.locator('.assignment').last()).toHaveText('REnglish右耳给对方')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await capture(page, 'handoff')
  expect(await stats(page)).toMatchObject({ active:1, opened:1, frames:1 })
  await tap(page, '暂停')
  expect((await stats(page)).active).toBe(0)
  await tap(page, '继续同传')
  await expect(page.getByText('戴好就可以说话了')).toBeVisible()
  await tap(page,'结束')
  await expect(button(page,'Start')).toBeVisible()
  await menu(page,'They speak').selectOption('zh')
  await tap(page,'Start')
  await expect(page.locator('.assignment').first()).toHaveText('LEnglishWear the left')
  await expect(page.locator('.assignment').last()).toHaveText('R中文Pass the right')
  await expect(page.getByText('Start talking when ready')).toBeVisible()
  await tap(page, 'End')
  expect((await stats(page)).active).toBe(0)
})

test('large text keeps the full native menus and both ear instructions readable on a small screen', async ({ page }) => {
  await synthetic(page,'quiet')
  await page.setViewportSize({width:375,height:667})
  await page.goto('/')
  await page.addStyleTag({content: ':root { font-size: 200% }'})
  await menu(page,'I speak').selectOption('es')
  await menu(page,'They speak').selectOption('pt')
  await expect(button(page, 'Start')).toBeInViewport({ratio:1})
  await expect(menu(page, 'They speak')).toHaveValue('pt')
  await tap(page, 'Start')
  await expect(page.getByText('Ya pueden hablar')).toBeVisible()
  const [left, right] = await page.locator('.assignment').evaluateAll(cards => cards.map(card => card.getBoundingClientRect()))
  expect(right!.top).toBeGreaterThan(left!.bottom)
  await expect(button(page, 'Finalizar')).toBeInViewport({ratio:1})
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await tap(page, 'Finalizar')
  expect((await stats(page)).active).toBe(0)
})

test('sound test is local, streaming uses two channels, pause releases mic, resume and erase', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await tap(page, '设置')
  await capture(page,'settings')
  await tap(page, '试听左右耳')
  await expect(page.getByRole('heading', { name:'试听左右耳' })).toBeVisible()
  await capture(page,'check')
  await tap(page,'试听完成')
  expect(await stats(page)).toMatchObject({ active: 0, frames: 0 })
  await tap(page, 'Start')
  await waitForWords(page)
  await expect.poll(async () => (await stats(page)).received.every(x => x > 0)).toBe(true)
  const s = await stats(page)
  expect(s.active).toBe(1)
  expect(s.received.every(x => x > 0)).toBe(true)
  await capture(page,'live')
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

test('a device notification during Start does not interrupt the first sentence or the reply', async ({ page }) => {
  await synthetic(page, 'device-notice')
  await page.goto('/')
  await tap(page, 'Start')
  await waitForWords(page)
  const before = await stats(page)
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect.poll(async () => (await stats(page)).received.every((n, i) => n > before.received[i]! + 5)).toBe(true)
  expect(await stats(page)).toMatchObject({ opened: 1, active: 1, frames: 1 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await tap(page, '结束')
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
  expect((await stats(page)).received).toEqual([0,0])
  await expect(page.locator('.flipped')).toHaveCount(1)
  await capture(page,'face')
  await tap(page,'翻转对方的字幕')
  await expect(page.locator('.flipped')).toHaveCount(0)
  expect((await stats(page)).active).toBe(1)
  await tap(page,'结束')
  expect((await stats(page)).active).toBe(0)
})

test('a guest receives only their language and never opens the microphone', async ({ page, browser, baseURL }) => {
  await synthetic(page)
  await page.goto('/')
  await chooseMode(page,'双机收听')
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
    // No tap on either device after the guest opens the invitation URL.
    await expect(button(guest, 'Join')).toHaveCount(0)
    await guest.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
    await expect(page.getByText('第一班火车七点半发车。你可以在车站买票。')).toBeVisible()
    await expect(guest.getByText('What time is the first train to the airport?')).toBeVisible()
    expect((await stats(page)).received[1]).toBe(0)
    await expect.poll(async () => (await stats(guest)).received[1]).toBeGreaterThan(0)
    const listen = await stats(guest)
    expect(listen.opened).toBe(0)
    expect(listen.received[0]).toBe(0)
    expect(listen.received[1]).toBeGreaterThan(0)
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

test('mono route cannot start split playback, fallback is accessible', async ({ page }) => {
  await synthetic(page,'mono')
  await page.goto('/')
  await tap(page,'Start')
  await expect(page.getByRole('heading',{name:'耳机无法分开播放'})).toBeVisible()
  expect(await stats(page)).toMatchObject({ active:0,frames:0 })
  await tap(page,'改为仅看字幕')
  await waitForWords(page)
  expect((await stats(page)).received).toEqual([0,0])
  await tap(page,'结束')
  await tap(page, '设置')
  await expect(button(page,'仅看字幕')).toHaveAttribute('aria-pressed','true')
  expect((await stats(page)).active).toBe(0)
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

test('a muted ear can be restored with a single tap before starting', async ({ page }) => {
  await synthetic(page)
  await page.goto('/')
  await tap(page,'设置')
  await tap(page,'左耳静音')
  await tap(page,'关闭')
  await tap(page,'Start')
  await expect(page.getByText('耳机已静音')).toBeVisible()
  expect(await stats(page)).toMatchObject({ active:0, frames:0, opened:0 })
  await tap(page,'恢复音量并开始')
  await waitForWords(page)
  await expect.poll(async () => (await stats(page)).received.every(x => x > 0)).toBe(true)
  await tap(page,'结束')
  expect((await stats(page)).active).toBe(0)
})
