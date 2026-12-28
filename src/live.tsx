import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, Headphones, History, LoaderCircle, Pause, Play, Settings, Square, X, Volume2, VolumeX, ArrowDown, Waves } from 'lucide-react'
import { hostSide, languages, listenerSide } from '../shared/protocol'
import type { Side } from '../shared/protocol'
import { Brand, IconButton } from './ui'
import type { Props, Snapshot } from './ui'
import { SoundBars } from './art'
import { copies, useCopy } from './i18n'
import { LanguageMenu } from './language'
import { duration } from './conversation'

function Viewport({ state, side, flipped = false }: { state: Snapshot, side: Side, flipped?: boolean }) {
  const t = useCopy()
  const { prefs, lines, output } = state
  const code = prefs.pair[side]
  const text = useMemo(() => lines.filter(line => line.side === side)
    .map((line, i) => <p dir="auto" key={i}>{line.text}</p>), [lines, side])
  const scroll = useRef<HTMLDivElement>(null)
  const [latest, setLatest] = useState(true)
  useEffect(() => {
    if (scroll.current && latest) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [lines, latest, flipped])
  const sound = prefs.mode !== 'text'
  return <section className={'viewport tint-' + side + (flipped ? ' flipped' : '')} aria-label={languages[code].local}>
    <div className="view-heading">
      <div>{sound && (prefs.volume ? <Volume2 size={17}/> : <VolumeX size={17}/>)}
        {sound && <span>{side === listenerSide ? t.myHeadphones : t.outLoud} · </span>}<span lang={languages[code].tag}>{languages[code].local}</span>
      </div>
      {sound && <SoundBars level={output} />}
    </div>
    <div className="view-text" ref={scroll} lang={languages[code].tag}
      onScroll={e => { const el = e.currentTarget; setLatest(el.scrollHeight - el.scrollTop - el.clientHeight < 44) }}>
      {text.length ? text
        : <p className="placeholder" dir="auto">{copies[code].waitingSpeech}</p>}
    </div>
    {!latest && <IconButton label={t.latest} className="go-last" onClick={() => setLatest(true)}><ArrowDown size={18}/></IconButton>}
  </section>
}

function CallActions({ session, state }: Pick<Props, 'session' | 'state'>) {
  const t = useCopy()
  const { guest, stage } = state
  const active = stage === 'live'
  return (
    <div className="live-actions">
      {!guest ? <button className={active ? 'secondary pause' : 'primary'} onClick={() => {
        if (active) session.pause()
        else void session.begin({ resume: true })
      }}>{active ? <><Pause fill="currentColor" size={18}/>{t.pause}</> : <><Play size={19} fill="currentColor"/>{t.resume}</>}</button>
        : active ? <button className="secondary" onClick={() => session.pause()}><Pause size={18}/>{t.pause}</button> :
          <span className="muted">{t.resumeOnMic}</span>}
      <button className="stop" onClick={() => session.finish()}><Square size={15} fill="currentColor"/>{guest ? t.leave : t.end}</button>
    </div>
  )
}

export function Live({ session, state, show }: Props) {
  const t = useCopy()
  const { prefs, guest, stage, seconds } = state
  const active = stage === 'live'
  const single = prefs.mode !== 'text'
  const [face, setFace] = useState(true)
  return <main className={'live' + (active ? '' : ' paused')}>
    <header className="live-bar">
      <div className="status"><i/>{active ? t.live : t.paused}<time>{duration(seconds)}</time></div>
      <div className="tools">
        {!guest && <IconButton label={t.checkOriginal} onClick={() => show('history')}><History size={21}/></IconButton>}
        {!single && <IconButton label={t.flip} className={face ? 'pressed' : ''} onClick={() => setFace(!face)}><ArrowUpDown size={21}/></IconButton>}
        {guest && <IconButton label={t.immersion} className={state.immersion.on ? 'pressed' : ''} onClick={() => show('immersion')}><Waves size={21}/></IconButton>}
        {guest ? <IconButton label={t.voice} onClick={() => session.configure({ volume: prefs.volume ? 0 : 0.85 })}>
          {prefs.volume ? <Volume2 size={21}/> : <VolumeX size={21}/>}
        </IconButton> : <IconButton label={t.settings} onClick={() => show('settings')}><Settings size={22}/></IconButton>}
      </div>
    </header>
    <div className={'views' + (single ? ' single' : '')}>
      {single ? <Viewport state={state} side={guest ? listenerSide : hostSide}/> : <>
        <Viewport state={state} side={1} flipped={face}/>
        <div className="divider"><SoundBars level={state.input}/></div>
        <Viewport state={state} side={0}/>
      </>}
    </div>
    {single && <p className="solo-status">{guest ? t.listeningOnly : t.pocketConnected}</p>}
    <CallActions session={session} state={state}/>
  </main>
}

export function Guest({ session, state, show }: Props) {
  const t = useCopy()
  const { stage, issue } = state
  return <main className="guest-screen">
    <header className="topbar"><Brand/><LanguageMenu/></header>
    <div className="guest-center" aria-live="polite">
      <div className="round-symbol"><Headphones size={38}/></div>
      {stage === 'waiting' ? <>
        <h2>{t.waitingMic}</h2>
        <p>{t.waitingMicHelp}</p>
      </> : stage === 'left' ? <>
        <h2>{issue ? t.issues[issue][0] : t.listeningEnded}</h2>
        <p>{issue ? t.issues[issue][1] : t.listeningEndedHelp}</p>
        <button className="text-button" onClick={() => location.reload()}>{t.home}</button>
      </> : stage === 'paired' || stage === 'testing' ? <>
        <h2>{issue ? t.issues[issue][0] : t.connectHeadphones}</h2>
        <p>{issue ? t.stillPaired : t.connectHeadphonesHelp}</p>
        <button className="primary" disabled={stage === 'testing'} onClick={() => void session.testHeadphones()}>
          <Volume2 size={21}/>{stage === 'testing' ? t.testing : t.playTone}
        </button>
      </> : stage === 'tested' ? <>
        <h2>{t.onlyHeadphones}</h2>
        <p>{t.onlyHeadphonesHelp}</p>
        <button className="primary" onClick={() => void session.confirmHeadphones()}>{t.heard}</button>
        <button className="text-button" onClick={() => void session.testHeadphones()}>{t.playAgain}</button>
      </> : stage === 'armed' ? <>
        <h2>{t.ready}</h2>
        <p>{t.readyHelp}</p>
        <p className="fine">{state.quick ? t.endedNote : t.standbyNote}</p>
        <button className="text-button" onClick={() => show('immersion')}><Waves size={18}/>{t.immersion} · {state.immersion.on ? t.on : t.off}</button>
      </> : <h2>{t.connecting}</h2>}
      {stage !== 'left' && <button className="text-button muted" onClick={() => session.end()}>{t.unpair}</button>}
    </div>
  </main>
}

export function Loading({ session, state }: Props) {
  const t = useCopy()
  return <div className="loading" role="status"><LoaderCircle className="spinner" size={29}/>
    <strong>{state.stage === 'opening' ? t.preparingAudio : t.connecting}</strong>
    <button className="text-button" onClick={() => session.cancel()}><X size={16}/>{t.cancel}</button>
  </div>
}
