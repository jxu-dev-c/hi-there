import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  AlertCircle, Check, ChevronDown, ChevronRight, Copy, Ear, Headphones, History, Link2,
  LoaderCircle, LogOut, Mic, QrCode, Settings as Gear,
  Trash2, Volume2, VolumeX, X, MessageSquareText, Sun, CheckCheck, Share, Waves,
} from 'lucide-react'
import { hostSide, languages, modes, sidelist } from '../shared/protocol'
import type { Language, Mode, Side } from '../shared/protocol'
import { Hero, Mark } from './art'
import { Credit, CreditNote, KeyForm, SecretForm } from './credit'
import { useCopy, languageNames, useLocale } from './i18n'
import { Install } from './install'
import { LanguageMenu, Linked } from './language'
import { duration } from './conversation'
import { pocketTicket, type Session } from './session'

export type Snapshot = ReturnType<Session['get']>
export type View = 'settings' | 'history' | 'help' | 'immersion' | null
export type Props = { session: Session, state: Snapshot, show: (view: View) => void }

const choices = {
  pocket: { label: 'pocket', Icon: Headphones, help: 'pocketHint' },
  text: { label: 'captions', Icon: MessageSquareText, help: 'captionsHint' },
} as const
export function IconButton({ label, onClick, children, className = '' }: {
  label: string, onClick: () => void, children: ReactNode, className?: string,
}) {
  return <button type="button" aria-label={label} title={label} className={'icon-button ' + className} onClick={onClick}>{children}</button>
}
export function Sheet({ title, children, close, compact = false }: {
  title: string, children: ReactNode, close: () => void, compact?: boolean,
}) {
  const t = useCopy()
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
        <IconButton className="close" label={t.close} onClick={close}><X size={19}/></IconButton>
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  </dialog>
}

export function Brand() {
  return <div className="brand"><Mark/><span>Hi There</span></div>
}

export function Login({ state, session }: Props) {
  const t = useCopy()
  const { status, checking, loginError } = state
  return <main className="home">
    <header className="topbar"><h1><Brand/></h1><LanguageMenu/></header>
    <div className="home-body">
      <Hero mode={state.prefs.mode} pair={state.prefs.pair}/>
      <section className="setup sign-in">
        <h2>{t.tagline}</h2>
        <p>{status?.login === 'local' ? t.introLocal : t.introHosted}</p>
        {checking ? <p role="status">{t.checkingLogin}</p> : !status ?
          <button className="secondary" onClick={() => void session.status()}>{t.reconnect}</button>
          : !status.login ? <p role="alert">{t.noLogin}</p>
          : status.login === 'local' ? <>
            <Install first/>
            <KeyForm session={session} field="key"/>
            <p className="fine"><Linked text={t.createKey} href="https://platform.openai.com/api-keys"/></p>
          </>
          : status.login === 'password' ? <>
            {loginError && <p role="alert">{t[loginError]}</p>}
            <SecretForm label={t.password} submit={t.signIn} send={async password => {
              const code = await session.unlock('login', { password })
              return code ? code === 'auth' ? 'wrongPassword' : 'tryAgain' : undefined
            }}/>
            <JoinFromLink/>
          </>
          : <>
            {loginError && <p role="alert">{t[loginError]}</p>}
            <a className="secondary google" href="/api/login">
              <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
                <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.252-.164-1.84H9v3.482h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.909c1.702-1.567 2.683-3.875 2.683-6.615Z"/>
                <path fill="#34A853" d="M9 18c2.43 0 4.468-.806 5.957-2.184l-2.91-2.258c-.805.54-1.835.859-3.047.859-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A9 9 0 0 0 9 18Z"/>
                <path fill="#FBBC05" d="M3.964 10.706A5.41 5.41 0 0 1 3.682 9c0-.592.102-1.169.282-1.706V4.962H.957A9 9 0 0 0 0 9c0 1.452.348 2.827.957 4.038Z"/>
                <path fill="#EA4335" d="M9 3.583c1.321 0 2.508.454 3.44 1.346l2.582-2.582C13.464.895 11.426 0 9 0A9 9 0 0 0 .957 4.962l3.007 2.332C4.672 5.167 6.656 3.583 9 3.583Z"/>
              </svg>{t.googleSignIn}
            </a>
            <JoinFromLink/>
          </>}
      </section>
    </div>
  </main>
}

function PocketSetup({ state, session }: Props) {
  const t = useCopy()
  const scan = ['roles', 'invite', 'pairing'].includes(state.stage)
  const { role } = state
  const paired = state.stage === 'paired' || state.stage === 'waiting'
  return <div className="home-body pocket-setup" aria-live="polite">
    {scan ? <div className="scan-step">
      <div className="step-copy">
        <span>{t.pocket} · 1 / 2</span>
        <h2>{t.roleQuestion}</h2>
        <div role="group" className="device-roles" aria-label={t.role}>
          <button className="tint-0" aria-label={t.pocketDevice} aria-pressed={role === 'guest'} onClick={() => session.pairPocket('guest')}>
            <Headphones/><strong>{t.pocketDevice}</strong><small>{t.pocketDeviceHint}</small>
          </button>
          <button className="tint-1" aria-label={t.micDevice} aria-pressed={role === 'host'} onClick={() => session.pairPocket('host')}>
            <Mic/><strong>{t.micDevice}</strong><small>{t.micDeviceHint}</small>
          </button>
        </div>
      </div>
      {role ? <>
        <p className="scan-hint">{role === 'host' ? t.scanAsPocket : t.scanAsMic}</p>
        {state.invite ? <PocketInvite invite={state.invite}/> : <div className="loading" role="status">
          <LoaderCircle className="spinner" size={29}/>{t.creatingCode}
        </div>}
      </> : <div className="qr-prompt"><QrCode size={44}/>{t.chooseRole}</div>}
    </div> : <>
      <Hero mode="pocket" pair={state.prefs.pair}/>
      <div className="step-copy">
        {paired ? <>
          <span>{t.pocket} · 2 / 2</span>
          {state.stage === 'waiting' ? <><h2>{t.waitingPocket}</h2>
            <p>{t.waitingPocketHelp}</p></> :
            <><h2>{t.testOnPocket}</h2>
              <p>{t.testOnPocketHelp}</p></>}
        </> : <>
          <span>{t.pocket}</span>
          <h2>{t.needTwo}</h2>
          <p>{t.needTwoHelp}</p>
        </>}
      </div>
    </>}
    <div className="step-actions">
      {scan || paired ? <button className="text-button" onClick={() => session.end()}>{t.cancelPairing}</button> : <>
        <button className="primary" onClick={() => session.chooseDevice()}>{t.haveTwo}<ChevronRight size={20}/></button>
        <button className="text-button" onClick={() => session.configure({ mode: 'text' })}>{t.onlyOne}</button>
      </>}
    </div>
  </div>
}

export function Home(props: Props) {
  const t = useCopy()
  const locale = useLocale()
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
      <h1><Brand/><span className="sr">{t.tagline}</span></h1>
      <div className="tools"><LanguageMenu/>
        <IconButton label={t.settings} onClick={() => show('settings')}><Gear size={24}/></IconButton></div>
    </header>
    {mode === 'pocket' && ['idle', 'waiting', 'roles', 'pairing', 'invite', 'paired'].includes(state.stage) ? <PocketSetup {...props}/> :
    <div className="home-body">
      <Hero mode={mode} pair={pair}/>
      <div className="setup">
        {state.quick ? <p className="paired-note" role="status">{t.restart}</p>
          : mode === 'pocket' && <p className="paired-note" role="status"><Check size={17}/>{t.headphonesReady}</p>}
        <div className="selectors">
          {sidelist.map(i => {
            const label = i === 0 ? t.iSpeak : t.theySpeak
            const lang = languages[pair[i]]
            return <label key={i} className={'language tint-' + i}>
              <span>{label}</span>
              <span aria-hidden="true" className="lang-name">
                <strong lang={lang.tag} dir="auto">{lang.local}</strong><ChevronDown size={22}/>
              </span>
              <select aria-label={label} value={pair[i]} onChange={e => choose(i, e.target.value as Language)}>
                {languageNames(locale).map(({ code, tag, label }) => <option key={code} value={code} lang={tag}>{label}</option>)}
              </select>
            </label>
          })}
        </div>
        <button className="primary start" onClick={() => void session.begin()}><Mic size={26}/>{t.start}</button>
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
  const t = useCopy()
  const { on, mask } = state.immersion
  useEffect(() => {
    session.previewImmersion(true)
    return () => session.previewImmersion(false)
  }, [session])
  return <>
    <div className="rows volume-rows">
      <Toggle label={t.immersion} icon={<Waves size={20}/>} on={on} change={() => session.immerse({ on: !on })}/>
      {on && <div className="row tint-0">
        <span className="volume-label">{t.masking}</span>
        <input type="range" min="0" max="100" aria-label={t.maskingVolume} value={Math.round(mask * 100)}
          onChange={e => session.immerse({ mask: Number(e.target.value) / 100 })}/>
      </div>}
    </div>
    <p className="fine">{t.immersionHelp}{on && ' ' + t.maskingHelp}</p>
    <p className="fine">{t.immersionNote}</p>
  </>
}
function JoinFromLink() {
  const t = useCopy()
  const [invalid, setInvalid] = useState(false)
  return <details className="join-link">
    <summary><Link2 size={18}/>{t.joinLink}</summary>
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
      <input name="link" aria-label={t.pairingLink} placeholder={t.pasteLink} autoComplete="off" required/>
      <button className="text-button">{t.join}</button>
    </form>
    {invalid && <p className="fine" role="alert">{t.badLink}</p>}
  </details>
}

export function Settings({ session, state, show }: Props) {
  const t = useCopy()
  const { volume, mode, pair, awake } = state.prefs
  const names = languageNames(useLocale())
  const [before, setBefore] = useState(0.85)
  const local = state.status?.login === 'local'
  return <>
    <div className="rows"><LanguageMenu row/></div>
    {!local && ['idle', 'waiting', 'roles', 'pairing', 'invite', 'paired', 'armed'].includes(state.stage) && <>
      <h3>{t.listening}</h3>
      <div className="rows modes" role="group" aria-label={t.listening}>
        {modes.map(key => {
          const { Icon, label, help } = choices[key]
          return <button className="row" key={key} aria-label={t[label]} aria-pressed={mode === key}
            onClick={() => { session.configure({ mode: key }); show(null) }}>
            <Icon size={23}/><span>{t[label]}<small>{t[help]}</small></span>
            {mode === key && <Check className="accent push" size={23}/>}
          </button>
        })}
      </div>
      {state.stage === 'idle' ? <JoinFromLink/> : state.stage !== 'roles' &&
        <button className="text-button danger" onClick={() => { session.end(); show(null) }}>{['paired', 'armed', 'waiting'].includes(state.stage) ? t.disconnectPocket : t.cancelPairing}</button>}
    </>}
    {mode !== 'text' && <>
      <h3>{t.voiceVolume}</h3>
      <div className="rows volume-rows">
        <div className={'row tint-' + hostSide}>
          <span className="volume-label">{t.thisDevice} · {names.find(({ code }) => code === pair[hostSide])!.name}</span>
          <input type="range" min="0" max="100" aria-label={t.deviceVolume} value={Math.round(volume * 100)}
            onChange={e => session.configure({ volume: Number(e.target.value) / 100 })}/>
          <IconButton label={volume ? t.mute : t.unmute} onClick={() => {
            if (volume) setBefore(volume)
            session.configure({ volume: volume ? 0 : before })
          }}>{volume ? <Volume2 size={20}/> : <VolumeX size={20}/>}</IconButton>
        </div>
      </div>
    </>}
    <h3>{t.conversation}</h3>
    <div className="rows">
      {['idle','armed'].includes(state.stage) && <button className="row" onClick={() => show('history')}><History size={20}/>{t.history}<ChevronRight size={18} className="push"/></button>}
      <Toggle label={t.keepAwake} icon={<Sun size={20}/>} on={awake} change={() => session.configure({ awake: !awake })}/>
      {!state.guest && <button className="row" onClick={() => show('help')}><Ear size={20}/>{t.guide}<ChevronRight size={18} className="push muted"/></button>}
    </div>
    <h3>{t.privacy}</h3>
    <div className="rows"><div className="row"><Mark/>GPT-Live 1.2
      <small className="push">{state.status?.configured ? t.configured : state.status ? t.notConfigured : t.offline}</small></div>
      {state.status?.authorized && <Credit session={session} status={state.status}/>}</div>
    {state.status?.authorized && <CreditNote status={state.status}/>}
    <p className="fine">{t.costNote}</p>
    <p className="fine">{t.privacyNote}</p>
    {state.stage === 'idle' && state.status?.authorized &&
      <button className="text-button" onClick={() => { show(null); void session.logout() }}><LogOut size={18}/>{local ? t.removeKey : t.signOut}</button>}
    <Install/>
    <div className="version">Hi There　{__VERSION__}</div>
  </>
}

export function Help({ mode }: { mode: Mode }) {
  const t = useCopy()
  const pocket = mode === 'pocket'
  return <div className="guide">
    {(pocket ? t.pocketGuide : t.captionsGuide).map(([heading, text], i) => <section key={i}><h3>{i + 1}　{heading}</h3><p>{text}</p></section>)}
    <h3>{pocket ? t.keepMicOpen : t.keepPhoneOpen}</h3><p>{t.keepOpenHelp}</p>
  </div>
}

export function HistoryView({ state, session }: Props) {
  const t = useCopy()
  const [copied, setCopied] = useState(false)
  const [ask, setAsk] = useState(false)
  const [failed, setFailed] = useState(false)
  const { lines, linePair, seconds, stage } = state
  const [filter, setFilter] = useState(0)
  const reading = stage === 'live' || stage === 'paused'
  const list = useRef<HTMLDivElement>(null)
  const name = (side: Side | 'mic') => side === 'mic' ? t.original : languages[linePair[side]].local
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
    <strong>{t.noHistory}</strong><p>{t.noHistoryHelp}</p></div>
  return <>
    <div className="record-info"><span>{languages[linePair[0]].local} ↔ {languages[linePair[1]].local}</span>
      <span>{stage === 'live' ? t.live + ' · ' : ''}{duration(seconds)}</span></div>
    {hasSource && <div className="segmented transcript-filter" role="group" aria-label={t.show} style={{ '--selected': filter } as CSSProperties}>
      {[t.both, t.translationOnly, t.originalOnly].map((label,i) => <button key={label} aria-pressed={filter === i} onClick={() => {
        setFilter(i); setCopied(false); setAsk(false)
      }}>{label}</button>)}
    </div>}
    <div className="rows record" ref={list}>
      {visible.map((line, i) => <div className={'line tint-' + line.side} key={i}>
        <div><span>{line.side === 'mic' && <Mic size={14}/>}{name(line.side)}</span><time>{duration(line.elapsed)}</time></div>
        <p lang={line.side === 'mic' ? undefined : languages[linePair[line.side]].tag} dir="auto">{line.text}</p></div>)}
      {!visible.length && <p className="intro">{t.waitingTranslation}</p>}
    </div>
    <div className="record-tools">
      <button className="text-button" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2200) }
        catch { setFailed(true) }
      }}>{copied ? <CheckCheck size={18}/> : <Copy size={17}/>}{copied ? t.copied : filter === 1 || !hasSource ? t.copyTranslation : filter === 2 ? t.copyOriginal : t.copyBoth}</button>
      {!reading && <button className="text-button danger" onClick={() => { if (ask) session.clear(); else setAsk(true) }}>
        <Trash2 size={17}/>{ask ? t.confirmClear : t.clear}</button>}
    </div>
    {failed && <textarea className="copy-fallback" aria-label={t.holdToCopy} value={text} readOnly onFocus={e => e.target.select()}/>}
    <p className="fine">{reading ? t.verifyNote : t.historyNote}</p>
  </>
}

function PocketInvite({ invite }: { invite: NonNullable<Snapshot['invite']> }) {
  const t = useCopy()
  const [copied, setCopied] = useState(false)
  return <div className="invite">
    <img src={invite.qr} alt={t.qrAlt}/>
    <p className="fine">{t.scanSoon}</p>
    <button className="text-button" onClick={async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'Hi There', url: invite.url })
        else { await navigator.clipboard.writeText(invite.url); setCopied(true) }
      } catch { /* Native share was cancelled. */ }
    }}><Share size={17}/>{copied ? t.copied : typeof navigator.share === 'function' ? t.shareLink : t.copyLink}</button>
  </div>
}

export function ErrorView({ state, session }: Props) {
  const t = useCopy()
  if (!state.issue) return null
  const [heading, detail] = t.issues[state.issue]
  return <Sheet title={heading} close={() => session.dismiss()} compact>
    <div className="error-view" role="alert"><AlertCircle className="warm" size={36}/><p>{detail}</p>
      <button className="secondary" onClick={() => session.dismiss()}>{t.ok}</button></div>
  </Sheet>
}
