import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  AlertCircle, Check, ChevronDown, ChevronRight, Copy, Ear, Headphones, History, Link2,
  LoaderCircle, LogOut, Mic, QrCode, Settings as Gear,
  Trash2, Volume2, VolumeX, X, MessageSquareText, Sun, CheckCheck, Share, Waves,
} from 'lucide-react'
import { codes, hostSide, languages, modes, sidelist } from '../shared/protocol'
import type { Language, Mode, Side } from '../shared/protocol'
import { Hero, Mark } from './art'
import { Credit, CreditNote, KeyForm, SecretForm } from './credit'
import { Install } from './install'
import { duration } from './conversation'
import { issueText } from './messages'
import { pocketTicket, type Session } from './session'

export type Snapshot = ReturnType<Session['get']>
export type View = 'settings' | 'history' | 'help' | 'immersion' | null
export type Props = { session: Session, state: Snapshot, show: (view: View) => void }

const choices = {
  pocket: { label: '口袋同传', Icon: Headphones, sides: ['我的耳机', '本机外放'], help: '我带两台设备，对方无需手机' },
  text: { label: '仅看字幕', Icon: MessageSquareText, sides: ['我方', '对方'], help: '面对面看译文，不播放声音' },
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

export function Login({ state, session }: Props) {
  const { status, checking, loginError } = state
  return <main className="home">
    <header className="topbar"><h1><Brand/></h1></header>
    <div className="home-body">
      <Hero mode={state.prefs.mode} pair={state.prefs.pair}/>
      <section className="setup sign-in">
        <h2>双人实时同传</h2>
        <p>{status?.login === 'local' ? '面对面看字幕。密钥只保存在这台设备上，语音直接发送至 OpenAI。' : '自带两台设备用口袋同传，一台也能看字幕。'}</p>
        {checking ? <p role="status">正在检查登录状态…</p> : !status ?
          <button className="secondary" onClick={() => void session.status()}>连接失败，点此重试</button>
          : !status.login ? <p role="alert">尚未配置登录方式，请检查服务端设置。</p>
          : status.login === 'local' ? <>
            <Install first/>
            <KeyForm session={session} field="key"/>
            <p className="fine"><a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">创建 API 密钥</a>，并在 OpenAI 项目中设置支出上限。</p>
          </>
          : status.login === 'password' ? <>
            {loginError && <p role="alert">{loginError}</p>}
            <SecretForm label="访问密码" submit="登录" send={async password => {
              const code = await session.unlock('login', { password })
              return code && (code === 'auth' ? '密码不正确。' : '暂时无法连接，请重试。')
            }}/>
            <JoinFromLink/>
          </>
          : <>
            {loginError && <p role="alert">{loginError}</p>}
            <a className="secondary google" href="/api/login">
              <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
                <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.252-.164-1.84H9v3.482h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.909c1.702-1.567 2.683-3.875 2.683-6.615Z"/>
                <path fill="#34A853" d="M9 18c2.43 0 4.468-.806 5.957-2.184l-2.91-2.258c-.805.54-1.835.859-3.047.859-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A9 9 0 0 0 9 18Z"/>
                <path fill="#FBBC05" d="M3.964 10.706A5.41 5.41 0 0 1 3.682 9c0-.592.102-1.169.282-1.706V4.962H.957A9 9 0 0 0 0 9c0 1.452.348 2.827.957 4.038Z"/>
                <path fill="#EA4335" d="M9 3.583c1.321 0 2.508.454 3.44 1.346l2.582-2.582C13.464.895 11.426 0 9 0A9 9 0 0 0 .957 4.962l3.007 2.332C4.672 5.167 6.656 3.583 9 3.583Z"/>
              </svg>使用 Google 登录
            </a>
            <JoinFromLink/>
          </>}
      </section>
    </div>
  </main>
}

function PocketSetup({ state, session }: Props) {
  const scan = ['roles', 'invite', 'pairing'].includes(state.stage)
  const { role } = state
  const paired = state.stage === 'paired' || state.stage === 'waiting'
  return <div className="home-body pocket-setup" aria-live="polite">
    {scan ? <div className="scan-step">
      <div className="step-copy">
        <span>口袋同传 · 1 / 2</span>
        <h2>这台设备用来做什么？</h2>
        <div role="group" className="device-roles" aria-label="本机角色">
          <button className="tint-0" aria-label="口袋机" aria-pressed={role === 'guest'} onClick={() => session.pairPocket('guest')}>
            <Headphones/><strong>口袋机</strong><small>连蓝牙耳机听</small>
          </button>
          <button className="tint-1" aria-label="收音机" aria-pressed={role === 'host'} onClick={() => session.pairPocket('host')}>
            <Mic/><strong>收音机</strong><small>收音并外放</small>
          </button>
        </div>
      </div>
      {role ? <>
        <p className="scan-hint">用另一台设备扫码，作为{role === 'host' ? '口袋机' : '收音机'}</p>
        {state.invite ? <PocketInvite invite={state.invite}/> : <div className="loading" role="status">
          <LoaderCircle className="spinner" size={29}/>正在生成配对码…
        </div>}
      </> : <div className="qr-prompt"><QrCode size={44}/>选好角色后，配对码会自动出现</div>}
    </div> : <>
      <Hero mode="pocket" pair={state.prefs.pair}/>
      <div className="step-copy">
        {paired ? <>
          <span>口袋同传 · 2 / 2</span>
          {state.stage === 'waiting' ? <><h2>已配对，等待口袋机</h2>
            <p>在口袋机上打开同一站点，连接会自动恢复。</p></> :
            <><h2>在口袋机上试音</h2>
              <p>两台设备已配对。请按口袋机上的提示试音。<br/>试音完成后，这里会自动显示语言选项。</p></>}
        </> : <>
          <span>口袋同传</span>
          <h2>你需要两台设备</h2>
          <p>收音机放在两人中间，收音并外放给对方。<br/>口袋机连接蓝牙耳机，播放给你的译文。</p>
        </>}
      </div>
    </>}
    <div className="step-actions">
      {scan || paired ? <button className="text-button" onClick={() => session.end()}>取消配对</button> : <>
        <button className="primary" onClick={() => session.chooseDevice()}>我有两台设备<ChevronRight size={20}/></button>
        <button className="text-button" onClick={() => session.configure({ mode: 'text' })}>只有一台，改用字幕</button>
      </>}
    </div>
  </div>
}

export function Home(props: Props) {
  const { state, session, show } = props
  const { mode, pair } = state.prefs
  const choose = (side: Side, code: Language) => {
    const other = side === 0 ? 1 : 0
    const next = [...pair] as typeof pair
    // Choosing the other person's language is also the shortcut for swapping.
    if (code === pair[other]) next[other] = pair[side]
    next[side] = code
    session.configure({ pair: next })
  }
  return <main className="home">
    <header className="topbar">
      <h1><Brand/><span className="sr">双人实时同声传译</span></h1>
      <IconButton label="设置" onClick={() => show('settings')}><Gear size={24}/></IconButton>
    </header>
    {mode === 'pocket' && ['idle', 'waiting', 'roles', 'pairing', 'invite', 'paired'].includes(state.stage) ? <PocketSetup {...props}/> :
    <div className="home-body">
      <Hero mode={mode} pair={pair}/>
      <div className="setup">
        {state.quick ? <p className="paired-note" role="status">已结束 · 2 分钟内可直接再开始</p>
          : mode === 'pocket' && <p className="paired-note" role="status"><Check size={17}/>耳机已就绪 · 本机外放给对方</p>}
        <div className="selectors">
          {sidelist.map(i => {
            const label = i === 0 ? 'I speak' : mode === 'pocket' ? 'You speak' : 'They speak'
            const lang = languages[pair[i]]
            return <label key={i} className={'language tint-' + i}>
              <span lang="en">{label}</span>
              <span aria-hidden="true" className="lang-name">
                <strong lang={lang.tag} dir="auto">{lang.local}</strong><ChevronDown size={22}/>
              </span>
              <select lang="en" aria-label={label} value={pair[i]} onChange={e => choose(i, e.target.value as Language)}>
                {codes.map(code => {
                  const { local, name, tag } = languages[code]
                  return <option key={code} value={code} lang={tag}>{local}{local !== name && ' · ' + name}</option>
                })}
              </select>
            </label>
          })}
        </div>
        <button className="primary start" lang="en" onClick={() => void session.begin()}><Mic size={26}/>Start</button>
      </div>
    </div>}
  </main>
}

function Toggle({ on, label, icon, change }: { on: boolean, label: string, icon: ReactNode, change: () => void }) {
  return <button onClick={change} className="row" role="switch" aria-checked={on}>
    {icon}{label}<span aria-hidden="true" className="toggle push"><span/></span>
  </button>
}
export function ImmersionSettings({ session, state }: Pick<Props, 'session' | 'state'>) {
  const { on, mask } = state.immersion
  useEffect(() => {
    session.previewImmersion(true)
    return () => session.previewImmersion(false)
  }, [session])
  return <>
    <div className="rows volume-rows">
      <Toggle label="沉浸收听" icon={<Waves size={20}/>} on={on} change={() => session.immerse({ on: !on })}/>
      {on && <div className="row tint-0">
        <span className="volume-label">掩蔽声</span>
        <input type="range" min="0" max="100" aria-label="掩蔽声音量" value={Math.round(mask * 100)}
          onChange={e => session.immerse({ mask: Number(e.target.value) / 100 })}/>
      </div>}
    </div>
    <p className="fine">译音会像从正前方传来，轻微的底噪会盖住耳机漏进来的原声。{on && '请对方说几句话，把掩蔽声调到刚好听不清原声即可。'}</p>
    <p className="fine">请同时打开耳机的降噪，并关闭通透模式和对话感知。周围的声音也会变得不明显，走路或过马路时请关闭。</p>
  </>
}
function JoinFromLink() {
  const [invalid, setInvalid] = useState(false)
  return <details className="join-link">
    <summary><Link2 size={18}/>用配对链接加入</summary>
    <form onSubmit={event => {
      event.preventDefault()
      const value = String(new FormData(event.currentTarget).get('link'))
      try {
        const url = new URL(value)
        const params = new URLSearchParams(url.hash.slice(1))
        const ticket = pocketTicket(params)
        if (url.origin === location.origin && ticket) {
          history.replaceState(null, '', '/#pocket=' + ticket)
          location.reload()
          return
        }
      } catch { /* Show the same hint for malformed and unrelated links. */ }
      setInvalid(true)
    }}>
      <input name="link" aria-label="配对链接" placeholder="粘贴另一台设备的链接" autoComplete="off" required/>
      <button className="text-button">加入</button>
    </form>
    {invalid && <p className="fine" role="alert">请粘贴来自本站的口袋同传配对链接。</p>}
  </details>
}

export function Settings({ session, state, show }: Props) {
  const { volume, mode, pair, awake } = state.prefs
  const [before, setBefore] = useState(0.85)
  const local = state.status?.login === 'local'
  return <>
    {!local && ['idle', 'waiting', 'roles', 'pairing', 'invite', 'paired', 'armed'].includes(state.stage) && <>
      <h3>收听方式</h3>
      <div className="rows modes" role="group" aria-label="收听方式">
        {modes.map(key => {
          const { Icon, label, help } = choices[key]
          return <button className="row" key={key} aria-label={label} aria-pressed={mode === key}
            onClick={() => { session.configure({ mode: key }); show(null) }}>
            <Icon size={23}/><span>{label}<small>{help}</small></span>
            {mode === key && <Check className="accent push" size={23}/>}
          </button>
        })}
      </div>
      {state.stage === 'idle' ? <JoinFromLink/> : state.stage !== 'roles' &&
        <button className="text-button danger" onClick={() => { session.end(); show(null) }}>{['paired', 'armed', 'waiting'].includes(state.stage) ? '断开口袋机' : '取消配对'}</button>}
    </>}
    {mode !== 'text' && <>
      <h3>译音音量</h3>
      <div className="rows volume-rows">
        <div className={'row tint-' + hostSide}>
          <span className="volume-label">本机 · {languages[pair[hostSide]].name}</span>
          <input type="range" min="0" max="100" aria-label="本机音量" value={Math.round(volume * 100)}
            onChange={e => session.configure({ volume: Number(e.target.value) / 100 })}/>
          <IconButton label={volume ? '静音' : '取消静音'} onClick={() => {
            if (volume) setBefore(volume)
            session.configure({ volume: volume ? 0 : before })
          }}>{volume ? <Volume2 size={20}/> : <VolumeX size={20}/>}</IconButton>
        </div>
      </div>
    </>}
    <h3>对话</h3>
    <div className="rows">
      {['idle','armed'].includes(state.stage) && <button className="row" onClick={() => show('history')}><History size={20}/>对话记录<ChevronRight size={18} className="push"/></button>}
      <Toggle label="同传时保持屏幕常亮" icon={<Sun size={20}/>} on={awake} change={() => session.configure({ awake: !awake })}/>
      {!state.guest && <button className="row" onClick={() => show('help')}><Ear size={20}/>使用指南<ChevronRight size={18} className="push muted"/></button>}
    </div>
    <h3>语音与隐私</h3>
    <div className="rows"><div className="row"><Mark/>GPT-Live 1.2
      <small className="push">{state.status?.configured ? '已配置' : state.status ? '待配置' : '离线'}</small></div>
      {state.status?.authorized && <Credit session={session} status={state.status}/>}</div>
    {state.status?.authorized && <CreditNote status={state.status}/>}
    <p className="fine">语音直接发送至 OpenAI。两路翻译同时计费，每分钟合计约 0.10 美元。暂停或结束会关闭两路连接。</p>
    <p className="fine">本应用不保存录音，译文仅保留在本页。开始前请征得对方同意。重要信息请当面核实。</p>
    {state.stage === 'idle' && state.status?.authorized &&
      <button className="text-button" onClick={() => { show(null); void session.logout() }}><LogOut size={18}/>{local ? '移除密钥' : '退出登录'}</button>}
    <Install/>
    <div className="version">Hi There　{__VERSION__}</div>
  </>
}

export function Help({ mode }: { mode: Mode }) {
  return <div className="guide">
    {mode === 'pocket' && <>
      <h3>1　选择本机角色</h3><p>选口袋机或收音机，另一台设备扫码后自动担任另一角色。可用相机扫码，或在已安装的应用内打开「设置 → 用配对链接加入」。</p>
      <h3>2　在口袋机上试音</h3><p>连接耳机，确认提示音只从耳机传出。系统可能在蓝牙断开后改为外放，摘下耳机前请先暂停。</p>
      <h3>3　在收音机上选择语言</h3><p>I speak 是你在耳机里听的语言，You speak 是本机外放给对方的语言。点 Start，把收音机放在两人中间。结束后 2 分钟内可直接再次开始，之后请重新扫码。</p>
    </>}
    {mode === 'text' && <>
      <h3>1　两人面对面坐好</h3><p>把手机放在桌面中央，手机底部朝向自己。为两人分别选择能看懂的语言。</p>
      <h3>2　看向自己的半屏</h3><p>对方的字幕默认倒转。需要并排查看时，点击翻转按钮。此模式只显示字幕，不播放声音。</p>
    </>}
    <h3>保持{mode === 'pocket' ? '收音机' : '主机'}在前台</h3><p>直接说话即可，无需按住按钮。一次只说一种语言，尽量避免两个人同时说话。锁屏或离开页面会暂停同传。</p>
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

function PocketInvite({ invite }: { invite: NonNullable<Snapshot['invite']> }) {
  const [copied, setCopied] = useState(false)
  return <div className="invite">
    <img src={invite.qr} alt="另一台设备的配对二维码"/>
    <p className="fine">请在 3 分钟内扫码</p>
    <button className="text-button" onClick={async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'Hi There', url: invite.url })
        else { await navigator.clipboard.writeText(invite.url); setCopied(true) }
      } catch { /* Native share was cancelled. */ }
    }}><Share size={17}/>{copied ? '已复制' : typeof navigator.share === 'function' ? '分享配对链接' : '复制配对链接'}</button>
  </div>
}

export function ErrorView({ state, session }: Props) {
  if (!state.issue) return null
  const [heading, detail] = issueText[state.issue]
  return <Sheet title={heading} close={() => session.dismiss()} compact>
    <div className="error-view" role="alert"><AlertCircle className="warm" size={36}/><p>{detail}</p>
      <button className="secondary" onClick={() => session.dismiss()}>知道了</button></div>
  </Sheet>
}
