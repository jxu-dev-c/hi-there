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

export function Install() {
  const event = useSyncExternalStore(listener => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => pending)
  if (installed()) return null
  if (event) return <button className="text-button" onClick={() => { void event.prompt(); set() }}><Download size={18}/>安装应用</button>
  // Safari installs only from its own menus.
  const { userAgent } = navigator
  if (!/Safari/.test(userAgent) || /Chrome|Chromium|CriOS|FxiOS|Edg/.test(userAgent)) return null
  return <p className="fine install-hint">{/iPhone|iPad/.test(userAgent) || navigator.maxTouchPoints > 1
    ? '安装：点「分享」，选择「添加到主屏幕」。' : '安装：在 Safari 菜单栏选择「文件 → 添加到程序坞」。'}</p>
}
