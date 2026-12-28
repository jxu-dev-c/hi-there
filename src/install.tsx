import { useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { useCopy } from './i18n'

interface InstallEvent extends Event { prompt(): Promise<unknown> }
let pending: InstallEvent | undefined
const listeners = new Set<() => void>()
const set = (event?: InstallEvent) => {
  pending = event
  for (const listener of listeners) listener()
}
// Chromium fires this once, possibly before React mounts.
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  set(event as InstallEvent)
})
window.addEventListener('appinstalled', () => set())

const installed = () => matchMedia('(display-mode: standalone)').matches || 'standalone' in navigator && navigator.standalone === true

export function Install({ first = false }: { first?: boolean }) {
  const t = useCopy()
  const event = useSyncExternalStore(listener => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => pending)
  if (installed()) return null
  if (event) return <button className="text-button" onClick={() => { void event.prompt(); set() }}><Download size={18}/>{t.install}</button>
  const { userAgent } = navigator
  // An installed iOS app does not share storage with the browser, so a key entered here would not follow.
  if (/iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1)) {
    return <p className="fine install-hint">{first ? t.installIosFirst : t.installIos}</p>
  }
  if (!/Safari/.test(userAgent) || /Chrome|Chromium|CriOS|FxiOS|Edg/.test(userAgent)) return null
  return <p className="fine install-hint">{t.installMac}</p>
}
