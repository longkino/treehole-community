import { useEffect, useId, useState } from 'react'
import { ChevronDown, GitBranch, Hand, Keyboard, Laptop, Plus, ShieldCheck } from 'lucide-react'
import { Button } from './controls'
import './codex-composer.css'

const shortcutPreference = 'treehole:codex-composer-shortcut-hint'

function readShortcutPreference() {
  try {
    return window.localStorage.getItem(shortcutPreference) !== 'hidden'
  } catch {
    return true
  }
}

export function CodexTools({ quote, length }: { quote: () => void; length: number }) {
  const [showShortcut, setShowShortcut] = useState(readShortcutPreference)
  const [showPermission, setShowPermission] = useState(false)
  const permissionId = useId()

  useEffect(() => {
    try {
      window.localStorage.setItem(shortcutPreference, showShortcut ? 'shown' : 'hidden')
    } catch {
      // Private browsing settings can disable local storage; the in-memory choice still works.
    }
  }, [showShortcut])

  return (
    <div className="codex-tools">
      <Button
        className="codex-tool-quote"
        type="button"
        aria-label="引用原文"
        data-hint="引用原文"
        onClick={quote}
      >
        <Plus size={18} strokeWidth={2} aria-hidden="true" />
      </Button>
      <div
        className="codex-permission-wrap"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setShowPermission(false)
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setShowPermission(false)
        }}
      >
        <Button
          className="codex-permission-toggle"
          type="button"
          aria-expanded={showPermission}
          aria-controls={showPermission ? permissionId : undefined}
          aria-describedby={showPermission ? permissionId : undefined}
          data-hint="默认权限"
          onClick={() => setShowPermission((visible) => !visible)}
        >
          <Hand size={16} aria-hidden="true" />
          <span>默认权限</span>
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
        {showPermission && (
          <div className="codex-permission-popover" id={permissionId} role="note">
            仅当前社区成员可见。发言显示你的社区昵称。
          </div>
        )}
      </div>
      <Button
        className="codex-shortcut-toggle"
        type="button"
        aria-label={showShortcut ? '隐藏快捷键提示' : '显示快捷键提示'}
        aria-pressed={showShortcut}
        data-hint={showShortcut ? '隐藏快捷键提示' : '显示快捷键提示'}
        onClick={() => setShowShortcut((visible) => !visible)}
      >
        <Keyboard size={15} aria-hidden="true" />
      </Button>
      {showShortcut && <span className="codex-key-tip">Ctrl / ⌘ + Enter 发送</span>}
      <span className="codex-tools-length" aria-live="polite">
        {length} / 500
      </span>
    </div>
  )
}

export function CodexStatus({ space, length }: { space: string; length: number }) {
  const remaining = Math.max(0, 500 - length)
  const circumference = 2 * Math.PI * 7
  const used = Math.min(500, Math.max(0, length))
  const offset = circumference * (1 - used / 500)
  return (
    <div className="codex-status">
      <span className="codex-local-status" data-hint="未发送的评论暂存在此设备">
        <Laptop size={15} aria-hidden="true" />
        <span>本地草稿</span>
      </span>
      <span className="codex-member-status" data-hint="仅当前社区成员可见">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>仅成员可见</span>
      </span>
      <span className="codex-status-space" data-hint={space} aria-label={`当前会话：${space}`}>
        <GitBranch size={15} aria-hidden="true" />
        <bdi>{space}</bdi>
      </span>
      <span
        className="codex-status-progress"
        role="img"
        aria-label={`还可输入 ${remaining} 个字`}
        data-hint={`还可输入 ${remaining} 字`}
      >
        <svg viewBox="0 0 18 18" aria-hidden="true">
          <circle className="codex-progress-track" cx="9" cy="9" r="7" />
          <circle
            className="codex-progress-value"
            cx="9"
            cy="9"
            r="7"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        </svg>
      </span>
    </div>
  )
}
