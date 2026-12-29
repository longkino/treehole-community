import { useState, useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { Button } from './controls'
import { Modal } from './ui'
import './install.css'

type InstallEvent = Event & { prompt(): Promise<unknown> }
const standalone = matchMedia('(display-mode: standalone)')
let installed = false
let pending: InstallEvent | undefined

// The browser may offer installation while the login check is still pending.
// Keep its single-use event through navigation between the gate and the feed.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  pending = event as InstallEvent
})
window.addEventListener('appinstalled', () => {
  installed = true
  pending = undefined
})
async function enableOfflineMessage() {
  // In a restricted browser even reading navigator.serviceWorker can throw.
  if (window.isSecureContext && 'serviceWorker' in navigator)
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
}
if (import.meta.env.PROD) enableOfflineMessage().catch(() => {})

function subscribe(update: () => void) {
  standalone.addEventListener('change', update)
  window.addEventListener('appinstalled', update)
  return () => {
    standalone.removeEventListener('change', update)
    window.removeEventListener('appinstalled', update)
  }
}
function isInstalled() {
  return (
    installed || standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function instructions() {
  const agent = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1))
    return [
      '在 Safari 中打开树洞，轻点「共享」。',
      '选择「添加到主屏幕」。',
      '如有「作为网页 App 打开」，请开启后轻点「添加」。',
    ]
  if (/Android/.test(agent))
    return [
      '在 Chrome 中打开树洞，轻点右上角的菜单。',
      '在「安装并创建快捷方式」中轻点「安装」。部分版本显示为「添加到主屏幕」。',
      '按提示确认安装。',
    ]
  if (/Macintosh/.test(agent) && /Safari/.test(agent) && !/Chrome/.test(agent))
    return ['在 Safari 的「文件」菜单中选择「添加到程序坞」。', '确认名称，点击「添加」。']
  return [
    '用 Chrome 或 Edge 打开树洞。',
    '点击地址栏右侧的安装图标，或在浏览器菜单中找到安装选项。',
    '按提示确认安装。',
  ]
}

export function InstallButton({ className = '' }: { className?: string }) {
  const [help, show] = useState(false)
  const hidden = useSyncExternalStore(subscribe, isInstalled)
  if (hidden) return null
  async function install() {
    const event = pending
    if (event) {
      pending = undefined
      try {
        await event.prompt()
        return
      } catch {
        // The browser may have revoked this offer. Show manual steps instead.
      }
    }
    show(true)
  }
  return (
    <>
      <Button type="button" className={'install-button ' + className} aria-label="安装应用" onClick={install}>
        <Download size={17} aria-hidden="true" />
        <span>安装应用</span>
      </Button>
      {help && (
        <Modal title="安装应用" close={() => show(false)} kind="install-dialog">
          <div className="install-preview">
            <img src="/app-icon.svg" alt="" width="44" height="44" />
            <div>
              <strong>树洞</strong>
              <p>安装后可在独立窗口打开，使用时需要联网。</p>
            </div>
          </div>
          <ol className="install-steps">
            {instructions().map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Modal>
      )}
    </>
  )
}
