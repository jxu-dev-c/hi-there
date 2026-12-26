import { memo } from 'react'
import type { Mode, Pair, Side } from '../shared/protocol'
import buds from './earbuds.webp'

export function Mark() {
  return <svg width="36" height="34" viewBox="0 0 36 34" fill="none" className="mark" aria-hidden="true">
    <defs>
      <linearGradient id="cool-mark" x2="0" y2="1"><stop stopColor="#49ACFF"/><stop offset="1" stopColor="#1258F4"/></linearGradient>
      <linearGradient id="warm-mark" x2="0" y2="1"><stop stopColor="#FFAB4C"/><stop offset="1" stopColor="#FF6029"/></linearGradient>
    </defs>
    <g strokeWidth="4.3" strokeLinecap="round">
      <path d="M2.6 14v6 M8.8 9.5v15 M15 4v26" stroke="url(#cool-mark)"/>
      <path d="M21.2 10v14 M27.4 6.6v20.8 M33.6 13.5v7" stroke="url(#warm-mark)"/>
    </g>
  </svg>
}

function ribbons(side: Side) {
  // Each path fans out around two offset wave crests before tapering into the centre.
  return Array.from({ length: 34 }, (_, i) => {
    const t = i / 33
    const k = t - 0.5
    const d = `M -5 ${135 + k * 56 + side * 17}
      C 58 ${127 - k * 180}, 99 ${40 + t * 164 + side * 23}, 156 ${117 + k * 90 + side * 27}
      S 247 ${284 - t * 175 - side * 42}, 313 ${153 - k * 120 - side * 26}
      S 391 ${41 + t * 87 + side * 8}, 437 ${109 + t * 66 - side * 12}
      Q 475 ${154 + k * 15} 506 ${149 + k * 10}`
    return <path key={i} d={d} strokeWidth={i % 6 === 0 ? 1.15 : 0.72}
      opacity={0.18 + Math.sin(t * Math.PI) * 0.26} />
  })
}
const Waves = memo(function Waves() {
  return <svg className="waves" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none" fill="none">
    <defs>
      <linearGradient id="blue-wave"><stop stopColor="#63bbff" stopOpacity="0.08"/><stop offset=".38" stopColor="#58b3ff"/><stop offset=".76" stopColor="#276bff"/><stop offset="1" stopColor="#6183ff" stopOpacity="0"/></linearGradient>
      <linearGradient id="orange-wave"><stop stopColor="#ffbc59" stopOpacity="0.1"/><stop offset=".38" stopColor="#ffad49"/><stop offset=".76" stopColor="#ff7427"/><stop offset="1" stopColor="#ff8145" stopOpacity="0"/></linearGradient>
    </defs>
    <g stroke="url(#blue-wave)">{ribbons(0)}</g>
    <g transform="translate(1000 0) scale(-1 1)" stroke="url(#orange-wave)">{ribbons(1)}</g>
  </svg>
})

function Phone({ side }: { side: Side }) {
  return <div className={'phone-mini tint-' + side}>
    <span className="island"/><div className="phone-wave"><SoundBars level={0.67} /></div>
    <i/><i/><i/>
  </div>
}

const greetings = { zh: '你好', en: 'Hello', ja: 'こんにちは', ko: '안녕', fr: 'Salut', es: 'Hola', it: 'Ciao', de: 'Hallo', pt: 'Olá', hi: 'नमस्ते', ar: 'مرحبًا', tr: 'Merhaba' }

export function Hero({ mode, pair }: { mode: Mode, pair: Pair }) {
  return <div className={'art mode-' + mode} aria-hidden="true">
    <div className="halo blue-halo"/><div className="halo orange-halo"/>
    <Waves/>
    <div className="objects" key={mode}>
      {mode === 'stereo' && <>
        <div className="bud bud-left"><img src={buds} alt="" draggable="false" width="1536" height="1024" /></div>
        <div className="bud bud-right"><img src={buds} alt="" draggable="false" width="1536" height="1024" /></div>
      </>}
      {mode === 'pair' && <><Phone side={0}/><Phone side={1}/></>}
      {mode === 'text' && <>{pair.map((code, i) =>
        <div key={i} className={'speech-art tint-' + i}><span>{greetings[code]}</span></div>)}</>}
    </div>
  </div>
}

export function SoundBars({ level, live = false }: { level: number, live?: boolean }) {
  return <span className={'bars' + (live ? ' animated' : '')} aria-hidden="true">
    {[0.16, 0.3, 0.6, 0.42, 0.9, 0.72, 0.37, 1, 0.62, 0.86, 0.36, 0.48, 0.22].map((factor, index) =>
      <span key={index} style={{ height: (12 + factor * 88 * level) + '%', animationDelay: -index * 0.17 + 's' }}/>)}
  </span>
}
