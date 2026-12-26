import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  AlertCircle, ArrowLeftRight, Check, ChevronDown, ChevronRight, Copy, Ear, Headphones, History,
  Languages, LockKeyhole, Mic, MonitorSmartphone, ScanLine, Settings2, ShieldCheck, Smartphone,
  Trash2, Volume2, VolumeX, X, MessageSquareText, AudioLines, Sun, CheckCheck, Share,
} from 'lucide-react'
import { codes, languages, modes, sidelist } from '../shared/protocol'
import type { Mode, Side } from '../shared/protocol'
import { Hero, Mark, SoundBars } from './art'
import { duration } from './conversation'
import { issueText } from './messages'
import type { Session } from './session'
import type { Levels } from './audio'

export type Snapshot = ReturnType<Session['get']>
export type View = 'settings' | 'history' | 'help' | 'route' | Side
export type Props = { session: Session, state: Snapshot, show: (view: View) => void }

const greetings = { zh: '你好', en: 'Hello', ja: 'こんにちは', ko: '안녕', fr: 'Salut', es: 'Hola', it: 'Ciao', de: 'Hallo', pt: 'Olá', hi: 'नमस्ते', ar: 'مرحبًا', tr: 'Merhaba' }
const choices = {
  stereo: { label: '共用耳机', Icon: Headphones, sides: ['左耳', '右耳'], help: '共用一副立体声耳机，每人戴一只。' },
  pair: { label: '双机收听', Icon: MonitorSmartphone, sides: ['我的手机', '对方手机'], help: '各戴自己的耳机，对方扫码即开始同传。' },
  text: { label: '仅看字幕', Icon: MessageSquareText, sides: ['我方', '对方'], help: '把手机放在两人之间，面对面看译文。' },
} as const
export const sideLabel = (mode: Mode, i: Side) => choices[mode].sides[i]
export function IconButton({ label, onClick, children, className = '' }: {
  label: string, onClick: () => void, children: ReactNode, className?: string,
}) {
  return <button type="button" aria-label={label} title={label} className={'icon-button ' + className} onClick={onClick}>{children}</button>
}
export function Sheet({ title, children, close, compact = false }: {
  title: string, children: ReactNode, close: () => void, compact?: boolean,
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const begin = useRef<number | undefined>(undefined)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector('h2')?.focus({ preventScroll: true })
    return () => el.close()
  }, [])
  return <dialog className={'sheet' + (compact ? ' compact' : '')} ref={ref}
    onCancel={e => { e.preventDefault(); close() }} aria-labelledby={id}
    onClick={e => { if (e.target === e.currentTarget) close() }}>
    <section>
      <div className="sheet-head" onTouchStart={e => { begin.current = e.touches[0]?.clientY }}
        onTouchEnd={e => { if ((e.changedTouches[0]?.clientY ?? 0) - (begin.current ?? Infinity) > 64) close() }}>
        <div className="handle"/><h2 tabIndex={-1} id={id}>{title}</h2>
        <IconButton className="close" label="关闭" onClick={close}><X size={19}/></IconButton>
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  </dialog>
}

export function Brand() {
  return <div className="brand"><Mark/><span>Hi There</span></div>
}

export function Home({ state, session, show }: Props) {
  const { mode, pair } = state.prefs
  const [swap, setSwap] = useState(0)
  return <main className="home">
    <header className="topbar">
      <h1><Brand/><span className="sr">双人实时同声传译</span></h1>
      <div className="tools">
        <IconButton label="对话记录" onClick={() => show('history')}><History size={22}/></IconButton>
        <IconButton label="设置" onClick={() => show('settings')}><Settings2 size={22}/></IconButton>
      </div>
    </header>
    <div className="home-body">
      <div className="segmented" role="group" aria-label="收听方式"
        style={{ '--selected': modes.indexOf(mode) } as CSSProperties}>
        {modes.map(key => {
          const { Icon, label } = choices[key]
          return <button key={key} aria-pressed={key === mode} onClick={() => {
            session.dismiss(); session.configure({ mode: key })
          }}><Icon size={17} strokeWidth={2}/>{label}</button>
        })}
      </div>
      <Hero mode={mode} pair={[greetings[pair[0]], greetings[pair[1]]]} />
      <div className="selectors">
        {sidelist.map(i => {
          const l = languages[pair[i]]
          return <button key={i} className={'language tint-' + i} onClick={() => show(i)}
            aria-label={sideLabel(mode, i) + '语言，' + l.name}>
            <span className="ear-label">{mode === 'stereo'
              ? <b>{i === 0 ? 'L' : 'R'}</b> : mode === 'pair' ? <Smartphone size={15}/> : <Languages size={16}/>}
              {sideLabel(mode, i)}</span>
            <span className="lang-name" key={l.tag}><strong lang={l.tag} dir="auto">{l.local}</strong><ChevronDown size={18} /></span>
          </button>
        })}
        <IconButton label="交换两种语言" className="swap" onClick={() => {
          session.configure({ pair: [pair[1], pair[0]] }); setSwap(n => n + 1)
        }}><ArrowLeftRight size={22} style={{ transform: 'rotate(' + swap * 180 + 'deg)' }}/></IconButton>
      </div>
      <div className="explain">
        <p>{choices[mode].help}</p>
        {mode === 'stereo' ? <button className="text-button" onClick={() => void session.begin({ test: true })}>
          <AudioLines size={17}/>试听左右声道</button>
          : <button className="text-button" onClick={() => show('help')}>
            {mode === 'pair' ? '如何连接两台手机' : '如何使用面对面字幕'}<ChevronRight size={15}/></button>}
      </div>
      <div className="action-zone">
        <button className="primary start" onClick={() => void session.begin()}>
          {mode === 'pair' ? <ScanLine size={24}/> : <Mic size={23} strokeWidth={2.3}/>}
          {mode === 'pair' ? '连接另一台手机' : '开始同传'}
        </button>
        <p className="trust"><ShieldCheck size={14}/>OpenAI GPT-Live 1.2 · 约 0.10 美元/分钟</p>
      </div>
    </div>
  </main>
}

export function LanguageSheet({ session, state, side, close }: Props & { side: Side, close: () => void }) {
  const { pair, mode } = state.prefs
  const other = side === 0 ? 1 : 0
  return <Sheet title={sideLabel(mode, side) + (mode === 'text' ? '字幕语言' : '听懂的语言')} close={close}>
    <div className="rows languages">
      {codes.map(code => {
        const l = languages[code]
        return <button key={code} className="row" aria-pressed={pair[side] === code} onClick={() => {
          const next = [...pair] as typeof pair
          if (code === pair[other]) next[other] = pair[side]
          next[side] = code
          session.configure({ pair: next })
          close()
        }}>
          <span lang={l.tag} dir="auto">{l.local}</span>
          {l.name !== l.local && <small>{l.name}</small>}
          {pair[side] === code ? <Check className="accent push" size={21}/> : pair[other] === code ?
            <small className="push"><ArrowLeftRight size={15}/> 互换</small> : null}
        </button>
      })}
    </div>
  </Sheet>
}

function Toggle({ on, label, icon, change }: { on: boolean, label: string, icon: ReactNode, change: () => void }) {
  return <button onClick={change} className="row" role="switch" aria-checked={on}>
    {icon}{label}<span aria-hidden="true" className="toggle push"><span/></span>
  </button>
}
export function Settings({ session, state, show }: Props) {
  const { volumes, mode, pair, awake, face } = state.prefs
  const [before, setBefore] = useState<Levels>([0.85, 0.85])
  const update = (i: Side, n: number) => {
    const next: Levels = [...volumes]
    next[i] = n
    session.configure({ volumes: next })
  }
  return <>
    {mode !== 'text' && <><h3>译音音量</h3><div className="rows volume-rows">
      {sidelist.filter(i => mode !== 'pair' || (i === 1) === state.guest).map(i =>
        <div className={'row tint-' + i} key={i}>
          <span className="volume-label">{sideLabel(mode, i)} · {languages[pair[i]].name}</span>
          <input type="range" min="0" max="100" aria-label={sideLabel(mode, i) + '音量'} value={Math.round(volumes[i] * 100)}
            onChange={e => update(i, Number(e.target.value) / 100)}/>
          <IconButton label={sideLabel(mode, i) + (volumes[i] ? '静音' : '取消静音')} onClick={() => {
            if (volumes[i]) { const next: Levels = [...before]; next[i] = volumes[i]; setBefore(next) }
            update(i, volumes[i] ? 0 : before[i])
          }}>{volumes[i] ? <Volume2 size={20}/> : <VolumeX size={20}/>}</IconButton>
        </div>)}
    </div></>}
    <h3>对话</h3>
    <div className="rows">
      {mode === 'stereo' && <Toggle label="翻转对方的字幕" icon={<Languages size={20}/>} on={face} change={() => session.configure({ face: !face })}/>}
      <Toggle label="同传时保持屏幕常亮" icon={<Sun size={20}/>} on={awake} change={() => session.configure({ awake: !awake })}/>
      {!state.guest && <button className="row" onClick={() => show('help')}><Ear size={20}/>使用指南<ChevronRight size={18} className="push muted"/></button>}
    </div>
    <h3>语音与隐私</h3>
    <div className="rows"><div className="row"><Mark/>GPT-Live 1.2
      <small className="push">{state.status?.configured ? '已配置' : state.status ? '待配置' : '离线'}</small></div></div>
    <p className="fine">{state.status?.transport === 'webrtc' ? '语音通过 WebRTC 直接发送至 OpenAI。' : '语音经本地服务实时发送至 OpenAI。'}两路翻译同时计费，每分钟合计约 0.10 美元。暂停或结束会关闭两路连接。</p>
    <p className="fine">本应用不保存录音，译文仅保留在本页。开始前请征得对方同意。重要信息请当面核实。</p>
    <div className="version">Hi There　1.0</div>
  </>
}

export function Help({ mode, cloud }: { mode: Mode, cloud?: boolean }) {
  return <div className="guide">
    {mode === 'stereo' && <>
      <h3>1　按语言分配左右耳</h3><p>每个人戴上自己听懂的语言对应的耳机。用中间的箭头可以互换左右耳。</p>
      <h3>2　边录音边试听</h3><p>左边一声，右边两声。两边听起来相同，请在「设置 → 辅助功能 → 音频与视觉」关闭单声道音频，把平衡移到中间，并关闭耳机的空间音频。</p>
      <h3>3　把手机放在两人中间</h3><p>优先使用 iPhone 内置麦克风。蓝牙通话模式可能合并左右声道，可改用有线立体声耳机或双机收听。</p>
    </>}
    {mode === 'pair' && <>
      <h3>1　两台手机分别连接耳机</h3><p>{cloud ? '建议两台手机连接同一 Wi-Fi。主手机负责收音，另一台只收听自己的译文。' : '两台手机和 Mac 连接同一 Wi-Fi。初次使用请在 Mac 打开本地连接页，为两台手机配置 HTTPS。'}</p>
      <h3>2　对方扫码加入</h3><p>选择各自的语言，点击「连接另一台手机」。对方用相机扫码打开链接，自动进入同传。若系统阻止声音播放，轻点一次即可收听。</p>
      <h3>3　使用主手机收音</h3><p>主手机放在两人中间。翻译分别发送到各自的手机，另一台手机不采集声音。</p>
    </>}
    {mode === 'text' && <>
      <h3>1　两人面对面坐好</h3><p>把手机放在桌面中央，手机底部朝向自己。为两人分别选择能看懂的语言。</p>
      <h3>2　看向自己的半屏</h3><p>对方的字幕默认倒转。需要并排查看时，点击翻转按钮。此模式只显示字幕，不播放声音。</p>
    </>}
    <h3>保持页面在前台</h3><p>直接说话即可，无需按住按钮。一次只说一种语言，尽量避免两个人同时说话。锁屏或离开页面会暂停同传。</p>
  </div>
}

export function HistoryView({ state, session }: Props) {
  const [copied, setCopied] = useState(false)
  const [ask, setAsk] = useState(false)
  const [failed, setFailed] = useState(false)
  const { lines, linePair, seconds, stage } = state
  const [filter, setFilter] = useState(0)
  const reading = stage === 'live' || stage === 'paused'
  const list = useRef<HTMLDivElement>(null)
  const name = (side: Side | 'mic') => side === 'mic' ? '原话转写' : languages[linePair[side]].local
  const visible = lines.filter(line => !filter || (filter === 2) === (line.side === 'mic'))
  const text = visible.map(line => duration(line.elapsed) + '　' + name(line.side) + '　' + line.text).join('\n')
  const hasSource = lines.some(l => l.side === 'mic')
  useEffect(() => {
    if (reading && list.current) {
      const body = list.current.closest('.sheet-body')
      if (body) body.scrollTop = body.scrollHeight
    }
  }, [filter, reading])
  if (!lines.length) return <div className="empty"><History size={42} strokeWidth={1.45}/>
    <strong>还没有对话记录</strong><p>开始同传后，可在这里回看原话和译文。<br/>只保留本页最近一次对话。</p></div>
  return <>
    <div className="record-info"><span>{languages[linePair[0]].local} ↔ {languages[linePair[1]].local}</span>
      <span>{stage === 'live' ? '同传中 · ' : ''}{duration(seconds)}</span></div>
    {hasSource && <div className="segmented transcript-filter" role="group" aria-label="记录内容" style={{ '--selected': filter } as CSSProperties}>
      {['对照','仅译文','仅原话'].map((label,i) => <button key={label} aria-pressed={filter === i} onClick={() => {
        setFilter(i); setCopied(false); setAsk(false)
      }}>{label}</button>)}
    </div>}
    <div className="rows record" ref={list}>
      {visible.map((line, i) => <div className={'line tint-' + line.side} key={i}>
        <div><span>{line.side === 'mic' && <Mic size={14}/>}{name(line.side)}</span><time>{duration(line.elapsed)}</time></div>
        <p lang={line.side === 'mic' ? undefined : languages[linePair[line.side]].tag} dir="auto">{line.text}</p></div>)}
      {!visible.length && <p className="intro">正在等待译文…</p>}
    </div>
    <div className="record-tools">
      <button className="text-button" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2200) }
        catch { setFailed(true) }
      }}>{copied ? <CheckCheck size={18}/> : <Copy size={17}/>}{copied ? '已复制' : filter === 1 || !hasSource ? '复制译文' : filter === 2 ? '复制原话' : '复制对照'}</button>
      {!reading && <button className="text-button danger" onClick={() => { if (ask) session.clear(); else setAsk(true) }}>
        <Trash2 size={17}/>{ask ? '确认清除' : '清除记录'}</button>}
    </div>
    {failed && <textarea className="copy-fallback" aria-label="长按复制译文" value={text} readOnly onFocus={e => e.target.select()}/>}
    <p className="fine">{reading ? '转写和翻译可能有误，请当面核对重要信息。' : '刷新页面或开始下一次同传后，本次记录会消失。'}</p>
  </>
}

export function CheckView({ state, session, show }: Props) {
  const { speaking, tested, microphones, selected, stereo, prefs } = state
  const volumesOff = prefs.volumes.includes(0)
  return <div className="sound-check">
    <p className="intro">请戴好耳机，确认每人只听到自己这一侧。</p>
    <div className="listen-check">
      {sidelist.map(i => <button className={'listen tint-' + i} key={i} disabled={!stereo}
        data-playing={speaking === i} onClick={() => session.replay(i)}>
        {speaking === i ? <SoundBars level={1} live/> : <Volume2 size={27}/>}
        <strong>{i === 0 ? '左耳 · 一声' : '右耳 · 两声'}</strong>
        <span>{speaking === i ? '播放中' : '轻点重听'}</span>
      </button>)}
    </div>
    <label className="mic-choose"><Mic size={18}/><span>{microphones.find(m => m.id === selected)?.name || '系统麦克风'}</span>
      <SoundBars level={Math.max(0.04, state.input)}/>{microphones.length > 1 && <>
        <ChevronDown size={16}/><select aria-label="选择麦克风" value={selected} onChange={e => session.changeMic(e.target.value)}>
          {microphones.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}
        </select></>}
    </label>
    {!stereo && <p className="error-text">系统只提供单声道，请更换设备或收听方式。</p>}
    {volumesOff && <button className="text-button" onClick={() => {
      session.configure({ volumes: [0.85, 0.85] }); session.changeMic(prefs.mic)
    }}>声道已静音，恢复音量并重试</button>}
    <button className="primary" disabled={!stereo || tested !== 3 || speaking !== undefined || volumesOff}
      onClick={() => session.checked()}><Check size={20}/>左右分明，开始同传</button>
    {session.isTest() && <button className="secondary local-finish" onClick={() => session.cancel()}>试听完成</button>}
    <button className="text-button" onClick={() => show('route')}>两边都听到了，怎么办？</button>
  </div>
}

export function PairView({ state }: Props) {
  const [copied, setCopied] = useState(false)
  const invite = state.invite
  if (!invite) return null
  return <div className="invite">
      <p className="intro">请对方扫码，打开链接即开始同传。</p>
      <img src={invite.qr} alt="另一台手机的单次收听二维码"/>
      <p className="fine">仅限一人 · 3 分钟内有效</p>
      <button className="text-button" onClick={async () => {
        try {
          if (navigator.share) await navigator.share({ title: 'Hi There', url: invite.url })
          else { await navigator.clipboard.writeText(invite.url); setCopied(true) }
        } catch { /* Native share was cancelled. */ }
      }}><Share size={17}/>{copied ? '已复制' : typeof navigator.share === "function" ? '分享收听链接' : '复制收听链接'}</button>
  </div>
}

export function ClaimView({ state, session }: Props) {
  const [pin, setPin] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  return <form className="claim" onSubmit={async e => {
    e.preventDefault()
    setPending(true)
    try {
      const status = await session.authorize(pin)
      if (status !== 204) setMessage(status === 429 ? '尝试次数过多，请稍等一分钟。' : '配对码不正确，请重新输入。')
    } catch { setMessage('连接中断，请确认 Mac 在线。') }
    finally { setPending(false) }
  }}>
    <p className="intro">{state.status?.transport === 'webrtc' ? '请扫描私人测试二维码，或输入配套的 8 位测试码。无需输入 OpenAI 密钥。' : '请输入 Mac 连接页显示的 8 位配对码。手机上无需输入 OpenAI 密钥。'}</p>
    <input type="text" aria-label="配对码" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin}
      onChange={e => { setMessage(''); setPin(e.target.value.replace(/\D/g, '')) }} placeholder="00000000" />
    {message && <p className="error-text" role="alert">{message}</p>}
    <button className="primary" disabled={pin.length !== 8 || pending}><LockKeyhole size={19}/>{pending ? '配对中…' : '配对这台手机'}</button>
  </form>
}

export function ErrorView({ state, session }: Props) {
  if (!state.issue) return null
  const [heading, base] = issueText[state.issue]
  const online = state.status?.transport === 'webrtc'
  const detail = online && state.issue === 'offline' ? '请确认网络畅通，并允许 WebRTC 音频连接。换一个网络后可重试。'
    : online && state.issue === 'key' ? '请检查 Vercel 生产环境的语音配置。'
    : online && state.issue === 'missingPeer' ? '两路翻译已停止。请将两台手机连接同一 Wi-Fi，保持页面在前台，重新扫码。' : base
  return <Sheet title={heading} close={() => session.dismiss()} compact>
    <div className="error-view" role="alert"><AlertCircle className="warm" size={36}/><p>{detail}</p>
      <button className="secondary" onClick={() => session.dismiss()}>知道了</button></div>
  </Sheet>
}
