import { useEffect, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { ErrorView, Help, HistoryView, Home, ImmersionSettings, Login, Settings, Sheet } from './ui'
import type { View } from './ui'
import { Guest, Live, Loading } from './live'
import { Session } from './session'
import './style.css'

const session = new Session()

function App() {
  const state = useSyncExternalStore(session.subscribe, session.get)
  const [view, show] = useState<View>(null)
  useEffect(() => session.mount(), [])
  useEffect(() => { if (state.issue || !state.status?.authorized) show(null) }, [state.issue, state.status?.authorized])
  const props = { state, session, show }
  const { stage, prefs, guest } = state
  const close = () => show(null)
  const cancel = () => { close(); session.cancel() }
  const loading = stage === 'opening' || stage === 'connecting'
  const active = stage === 'live' || stage === 'paused'
  if (!guest && !state.status?.authorized && stage === 'idle') return <Login {...props}/>
  return <>
    {active ? <Live {...props}/> : guest ? <Guest {...props}/> : <Home {...props}/>}
    {loading && !guest ? <Sheet title="准备同传"  close={cancel} compact><Loading {...props}/></Sheet>
      : state.issue && !guest ? <ErrorView {...props}/>
      : view === 'history' ? <Sheet title="对话记录" close={close}><HistoryView {...props}/></Sheet>
      : view === 'settings' ? <Sheet title="设置" close={close}><Settings {...props}/></Sheet>
      : view === 'immersion' && guest && (active || stage === 'armed') ? <Sheet title="沉浸收听" close={close} compact><ImmersionSettings {...props}/></Sheet>
      : view === 'help' ? <Sheet title="使用指南" close={close}><Help mode={prefs.mode}/></Sheet>
      : null}
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('./sw.js').catch(() => {}) })
}
