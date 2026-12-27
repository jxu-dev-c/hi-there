import { useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'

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
  const event = useSyncExternalStore(listener => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => pending)
  if (installed()) return null
  if (event) return <button className="text-button" onClick={() => { void event.prompt(); set() }}><Download size={18}/>安装应用</button>
  const { userAgent } = navigator
  // An installed iOS app does not share storage with the browser, so a key entered here would not follow.
  if (/iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1)) {
    return <p className="fine install-hint">点「分享 → 添加到主屏幕」安装{first && '，再从主屏幕打开并填写密钥'}。</p>
  }
  if (!/Safari/.test(userAgent) || /Chrome|Chromium|CriOS|FxiOS|Edg/.test(userAgent)) return null
  return <p className="fine install-hint">在 Safari 菜单栏选择「文件 → 添加到程序坞」安装。</p>
}
