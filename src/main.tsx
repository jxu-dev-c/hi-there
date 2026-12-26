import { useEffect, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { CheckView, ClaimView, ErrorView, Help, HistoryView, Home, LanguageSheet, PairView, Settings, Sheet } from './ui'
import type { View } from './ui'
import { Guest, Live, Loading } from './live'
import { Session } from './session'
import './style.css'

const session = new Session()

function App() {
  const state = useSyncExternalStore(session.subscribe, session.get)
  const [view, show] = useState<View | null>(null)
  useEffect(() => session.mount(), [])
  useEffect(() => {
    if (state.review) { show('history'); session.reviewed() }
  }, [state.review])
  useEffect(() => { if (state.issue) show(null) }, [state.issue])
  const props = { state, session, show }
  const { stage, prefs, guest } = state
  const close = () => show(null)
  const cancel = () => { close(); session.cancel() }
  const loading = stage === 'opening' || stage === 'connecting'
  const active = stage === 'live' || stage === 'paused'
  return <>
    {active ? <Live {...props}/> : guest ? <Guest {...props}/> : <Home {...props}/>}
    {loading ? <Sheet title={guest ? 'Hi There' : '准备同传'} close={cancel} compact><Loading {...props}/></Sheet>
      : state.issue && !guest ? <ErrorView {...props}/>
      : stage === 'authorize' ? <Sheet title="配对这台手机" close={cancel}><ClaimView {...props}/></Sheet>
      : view === 'route' ? <Sheet title="检查收听方式" close={close}>
        <div className="guide"><p>若两边都听到三声，先关闭单声道音频与空间音频。蓝牙通话模式也可能把声音合并，可选内置麦克风后重试，或换成有线耳机。</p></div>
        <button className="secondary" onClick={close}>返回试听</button>
        {state.stage === 'check' && <div className="route-actions">{(['pair', 'text'] as const).map(mode =>
          <button key={mode} className="text-button" onClick={() => {
            session.end(false); session.configure({ mode }); close()
          }}>{mode === 'pair' ? '改用双机收听' : '改为仅看字幕'}</button>)}</div>}
      </Sheet>
      : stage === 'check' ? <Sheet title="确认左右声道" close={cancel}><CheckView {...props}/></Sheet>
      : (stage === 'invite' || stage === 'paired') && !guest ? <Sheet title={stage === 'invite' ? '扫码加入收听' : '对方已加入'} close={cancel}><PairView {...props}/></Sheet>
      : view === 'history' ? <Sheet title="对话记录" close={close}><HistoryView {...props}/></Sheet>
      : view === 'settings' ? <Sheet title="设置" close={close}><Settings {...props}/></Sheet>
      : view === 'help' ? <Sheet title={guest ? 'Hi There' : '使用指南'} close={close}><Help mode={prefs.mode}/></Sheet>
      : typeof view === 'number' ? <LanguageSheet {...props} side={view} close={close}/> : null}
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}
