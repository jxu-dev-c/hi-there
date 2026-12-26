import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, Headphones, History, LoaderCircle, Pause, Play, Settings, Square, X, Volume2, VolumeX, ArrowDown } from 'lucide-react'
import { languages, sidelist } from '../shared/protocol'
import type { Language, Side } from '../shared/protocol'
import { Brand, IconButton, sideLabel } from './ui'
import type { Props, Snapshot } from './ui'
import { Hero, SoundBars } from './art'
import { listener } from './listener'
import { duration } from './conversation'

const waiting = {
  zh: '等待对方说话…', en: 'Waiting for speech…', ja: '相手の話を待っています…', ko: '상대방의 말을 기다리는 중…',
  fr: 'En attente de parole…', es: 'Esperando a que hablen…', it: 'In attesa di una voce…', de: 'Warte auf Sprache…',
  pt: 'Aguardando fala…', hi: 'बोलने की प्रतीक्षा है…', ar: 'في انتظار الكلام…', tr: 'Konuşma bekleniyor…',
}

const playLabel = {
  zh: '轻点收听', en: 'Tap to listen', ja: 'タップして聞く', ko: '탭하여 듣기',
  fr: 'Toucher pour écouter', es: 'Toca para escuchar', de: 'Zum Hören tippen', it: 'Tocca per ascoltare',
  pt: 'Toque para ouvir', hi: 'सुनने के लिए टैप करें', ar: 'اضغط للاستماع', tr: 'Dinlemek için dokun',
}

function GuestSound({ state, session }: Pick<Props, 'state' | 'session'>) {
  if (!state.needsTap) return null
  return <button className="primary unlock" onClick={() => session.unlock()}>
    <Volume2 size={23}/>{playLabel[state.prefs.pair[1]]}</button>
}

function Viewport({ state, side, flipped = false }: { state: Snapshot, side: Side, flipped?: boolean }) {
  const { prefs, lines, output, guest } = state
  const code = prefs.pair[side]
  const text = useMemo(() => lines.filter(line => line.side === side)
    .map((line, i) => <p dir="auto" key={i}>{line.text}</p>), [lines, side])
  const scroll = useRef<HTMLDivElement>(null)
  const [latest, setLatest] = useState(true)
  useEffect(() => {
    if (scroll.current && latest) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [lines, latest, flipped])
  const sound = prefs.mode !== 'text'
  const ear = prefs.mode === 'stereo' && prefs.pair[0] !== 'zh'
    ? (side === 0 ? 'L' : 'R') : sideLabel(prefs.mode, side)
  return <section className={'viewport tint-' + side + (flipped ? ' flipped' : '')} aria-label={languages[code].local}>
    <div className="view-heading">
      <div>{sound && (prefs.volumes[side] ? <Volume2 size={17}/> : <VolumeX size={17}/>)}
        {!guest && <span>{ear} · </span>}<span lang={languages[code].tag}>{languages[code].local}</span>
      </div>
      {sound && <SoundBars level={output[side]} />}
    </div>
    <div className="view-text" ref={scroll} lang={languages[code].tag}
      onScroll={e => { const el = e.currentTarget; setLatest(el.scrollHeight - el.scrollTop - el.clientHeight < 44) }}>
      {text.length ? text
        : <p className="placeholder" dir="auto">{waiting[code]}</p>}
    </div>
    {!latest && <IconButton label="回到最新译文" className="go-last" onClick={() => setLatest(true)}><ArrowDown size={18}/></IconButton>}
  </section>
}

function CallActions({ session, state }: Pick<Props, 'session' | 'state'>) {
  const { guest, prefs, stage } = state
  const active = stage === 'live'
  const language = prefs.pair[guest ? 1 : 0]
  const copy = listener(language)
  const [, , , end, resume] = instructions[language]
  return (
    <div className="live-actions" lang={languages[language].tag}>
      {!guest ? <button className={active ? 'secondary pause' : 'primary'} onClick={() => {
        if (active) session.pause()
        else void session.begin({ resume: true })
      }}>{active ? <><Pause fill="currentColor" size={18}/>{copy.pause}</> : <><Play size={19} fill="currentColor"/>{resume}</>}</button>
        : active ? <button className="secondary" onClick={() => session.pause()}><Pause size={18}/>{copy.pause}</button> :
          <span className="muted">{copy.waiting}</span>}
      <button className="stop" onClick={() => session.end()}><Square size={15} fill="currentColor"/>{guest ? copy.leave : end}</button>
    </div>
  )
}

// These directions face the owner of the phone. Left and right never change,
// even when the languages are swapped or the owner's script runs right to left.
type Directions = [left: string, right: string, ready: string, end: string, resume: string, cancel: string]
const instructions: Record<Language, Directions> = {
  zh: ['左耳自己戴', '右耳给对方', '戴好就可以说话了', '结束', '继续同传', '取消'],
  en: ['Wear the left', 'Pass the right', 'Start talking when ready', 'End', 'Resume', 'Cancel'],
  ja: ['左は自分用', '右は相手に', '着けたら話し始めてください', '終了', '再開', 'キャンセル'],
  ko: ['왼쪽은 내가', '오른쪽은 상대방이', '착용 후 바로 말하세요', '종료', '계속', '취소'],
  fr: ['Gardez le gauche', 'Passez le droit', 'Vous pouvez parler', 'Fin', 'Reprendre', 'Annuler'],
  es: ['Usa el izquierdo', 'Pasa el derecho', 'Ya pueden hablar', 'Finalizar', 'Reanudar', 'Cancelar'],
  de: ['Links für dich', 'Rechts fürs Gegenüber', 'Ihr könnt jetzt sprechen', 'Ende', 'Weiter', 'Abbrechen'],
  it: ['Usa il sinistro', 'Passa il destro', 'Ora potete parlare', 'Fine', 'Riprendi', 'Annulla'],
  pt: ['Use o esquerdo', 'Passe o direito', 'Podem começar a falar', 'Encerrar', 'Retomar', 'Cancelar'],
  hi: ['बायाँ आप पहनें', 'दायाँ उन्हें दें', 'अब आप बात कर सकते हैं', 'समाप्त', 'जारी रखें', 'रद्द करें'],
  ar: ['ضع السماعة اليسرى', 'أعطِ اليمنى للطرف الآخر', 'يمكنكما التحدث الآن', 'إنهاء', 'متابعة', 'إلغاء'],
  tr: ['Solu takın', 'Sağı verin', 'Konuşmaya başlayabilirsiniz', 'Bitir', 'Devam et', 'İptal'],
}

export function Handoff({ session, state }: Props) {
  const { pair } = state.prefs
  const owner = pair[0]
  const guide = instructions[owner]
  const copy = listener(owner)
  const ready = state.stage === 'live'
  return <main className="home handoff">
    <header className="topbar">
      <Brand/>
      {ready && <div className="status" lang={languages[owner].tag}><i/>{copy.live}<time>{duration(state.seconds)}</time></div>}
    </header>
    <div className="home-body">
      <Hero mode="stereo" pair={pair}/>
      <div className="setup" lang={languages[owner].tag}>
        <div className="assignments" role="status">
          {sidelist.map(i => <div key={i} className={'assignment tint-' + i}>
            <span><b lang="en">{i === 0 ? 'L' : 'R'}</b><span lang={languages[pair[i]].tag} dir="auto">{languages[pair[i]].local}</span></span>
            <strong dir="auto">{guide[i]}</strong>
          </div>)}
        </div>
        <div className="ready" role="status">
          {ready ? <SoundBars level={Math.max(0.08, state.input)}/> : <LoaderCircle className="spinner" size={22}/>}
          <span dir="auto">{ready ? guide[2] : copy.connecting}</span>
        </div>
        {ready ? <CallActions session={session} state={state}/> :
          <button className="secondary cancel-start" onClick={() => session.cancel()}>{guide[5]}</button>}
      </div>
    </div>
  </main>
}

export function Live({ session, state, show }: Props) {
  const { prefs, guest, stage, seconds } = state
  const active = stage === 'live'
  const language = prefs.pair[guest ? 1 : 0]
  const copy = listener(language)
  const single = prefs.mode === 'pair'
  const [face, setFace] = useState(prefs.mode === 'text' || prefs.face)
  useEffect(() => { if (prefs.mode === 'stereo') setFace(prefs.face) }, [prefs.mode, prefs.face])
  return <main lang={guest ? languages[prefs.pair[1]].tag : 'zh-Hans'} className={'live' + (active ? '' : ' paused')}>
    <header className="live-bar">
      <div className="status" lang={languages[language].tag}><i/>{active ? copy.live : copy.paused}<time>{duration(seconds)}</time></div>
      <div className="tools">
        {!guest && <IconButton label="核对原话" onClick={() => show('history')}><History size={21}/></IconButton>}
        {!single && <IconButton label="翻转对方的字幕" className={face ? 'pressed' : ''} onClick={() => {
          if (prefs.mode === 'stereo') session.configure({ face: !face })
          else setFace(!face)
        }}><ArrowUpDown size={21}/></IconButton>}
        {guest ? <IconButton label={copy.volume} onClick={() => session.configure({ volumes: [0, prefs.volumes[1] ? 0 : 0.85] })}>
          {prefs.volumes[1] ? <Volume2 size={21}/> : <VolumeX size={21}/>}
        </IconButton> : <IconButton label="设置" onClick={() => show('settings')}><Settings size={22}/></IconButton>}
      </div>
    </header>
    <div className={'views' + (single ? ' single' : '')}>
      {single ? <Viewport state={state} side={guest ? 1 : 0}/> : <>
        <Viewport state={state} side={1} flipped={face}/>
        <div className="divider"><SoundBars level={state.input}/></div>
        <Viewport state={state} side={0}/>
      </>}
    </div>
    {guest && <GuestSound state={state} session={session}/>}
    {single && <p className="solo-status">{guest ? copy.mutedMic : '对方已连接 · 使用这台手机收音'}</p>}
    <CallActions session={session} state={state}/>
  </main>
}

export function Guest({ session, state }: Props) {
  const { stage, prefs } = state
  const language = prefs.pair[1]
  const copy = listener(language)
  return <main className="guest-screen" lang={languages[language].tag}>
    <header className="topbar"><Brand/></header>
    <div className="guest-center" dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <div className="round-symbol"><Headphones size={38}/></div>
      {stage === 'left' ? <><h2>{copy.ended}</h2><p>{copy.again}</p></> :
        <>
          <h2>{languages[language].local}</h2>
          <p role="status">{stage === 'paired' ? copy.waiting : copy.connecting}</p>
          <GuestSound state={state} session={session}/>
          <p className="muted">{copy.mutedMic}</p>
          <button className="text-button" onClick={() => session.end()}>{copy.leave}</button>
        </>}
    </div>
  </main>
}
export function Loading({ session, state }: Props) {
  return <div className="loading" role="status"><LoaderCircle className="spinner" size={29}/>
    <strong>{state.guest ? listener(state.prefs.pair[1]).connecting : state.stage === 'opening' ? '准备音频…' : '正在连接…'}</strong>
    <button className="text-button" onClick={() => session.cancel()}><X size={16}/>{state.guest ? listener(state.prefs.pair[1]).leave : '取消'}</button>
  </div>
}
