import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Ellipsis, SmilePlus } from 'lucide-react'
import { Button, Form, TextField } from './controls'
import { Menu, Modal } from './ui'
import { emojiGroups, emojiName, emojiOptions, parseEmoji } from './emoji.js'
import type { EmojiReaction } from './model'
import './emoji.css'

export function EmojiIcon({ emoji }: { emoji: string }) {
  return (
    <span className="emoji-icon" aria-hidden="true">
      {emoji}
    </span>
  )
}

type Props = { items: EmojiReaction[]; onPick: (emoji: string) => void; busy: boolean }

// Reuse Menu's keyboard navigation, Escape handling and focus restoration.
// Only the open picker needs to fit itself inside a scrollable thread.
function Choices({ items, onPick, busy, more }: Props & { more: () => void }) {
  const first = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const panel = first.current!.parentElement!
    const anchor = panel.parentElement!
    const clip = anchor.closest('.conversation')
    const viewport = window.visualViewport
    function fit() {
      const trigger = anchor.getBoundingClientRect()
      const bounds = clip?.getBoundingClientRect()
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const left = Math.max(x, bounds?.left ?? x) + 4
      const right = Math.min(x + (viewport?.width ?? innerWidth), bounds?.right ?? Infinity) - 4
      const top = Math.max(y, bounds?.top ?? y) + 4
      const bottom = Math.min(y + (viewport?.height ?? innerHeight), bounds?.bottom ?? Infinity) - 4
      panel.style.width = Math.min(346, Math.max(100, right - left)) + 'px'
      panel.style.maxHeight = Math.max(40, bottom - top) + 'px'
      const width = panel.offsetWidth
      const height = panel.offsetHeight
      const center = trigger.left + (trigger.width - width) / 2
      const above = trigger.top - height - 6
      const below = trigger.bottom + 6
      panel.style.left = Math.max(left, Math.min(center, right - width)) - trigger.left + 'px'
      panel.style.top =
        (above >= top ? above : Math.max(top, Math.min(below, bottom - height))) - trigger.top + 'px'
    }
    fit()
    window.addEventListener('resize', fit)
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      window.removeEventListener('resize', fit)
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
    }
  }, [])
  return (
    <>
      {emojiOptions.map(({ emoji, name }, index) => (
        <Button
          key={emoji}
          ref={index === 0 ? first : undefined}
          aria-label={name}
          aria-pressed={items.some((item) => item.emoji === emoji && item.mine)}
          disabled={busy}
          onClick={() => onPick(emoji)}
        >
          <EmojiIcon emoji={emoji} />
          {name}
        </Button>
      ))}
      <Button aria-label="更多表情" aria-haspopup="dialog" disabled={busy} onClick={more}>
        <Ellipsis size={24} aria-hidden="true" />
        更多
      </Button>
    </>
  )
}

// A single Tab stop keeps the system keyboard input within easy reach.
// Follow the actual grid layout, including when the phone rotates.
function moveInGrid(event: KeyboardEvent<HTMLDivElement>) {
  const current = event.target
  if (!(current instanceof HTMLButtonElement) || event.metaKey || event.ctrlKey || event.altKey) return
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const index = buttons.indexOf(current)
  const nextRow = buttons.findIndex((el) => el.offsetTop !== buttons[0].offsetTop)
  const cols = nextRow > 0 ? nextRow : buttons.length
  const target = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    ArrowUp: index - cols,
    ArrowDown: index + cols,
    Home: 0,
    End: buttons.length - 1,
  }[event.key]
  if (target !== undefined) buttons[Math.min(buttons.length - 1, Math.max(0, target))].focus()
}

function AllEmoji({ items, onPick, busy, close }: Props & { close: () => void }) {
  const [group, choose] = useState<{ name: string; emojis: string[] }>(emojiGroups[0])
  const [focus, setFocus] = useState(0)
  const [text, setText] = useState('')
  const [composing, setComposing] = useState(false)
  const hint = useId()
  const value = composing ? null : parseEmoji(text.trim())
  const invalid = !!text.trim() && !composing && !value
  const mine = items.find((item) => item.mine)?.emoji
  const send = (emoji: string) => {
    if (busy) return
    onPick(emoji)
    close()
  }
  return (
    <Modal title="更多表情" kind="emoji-dialog" close={close}>
      <div className="emoji-categories" role="group" aria-label="表情分类">
        {emojiGroups.map((category) => (
          <Button
            key={category.name}
            aria-pressed={group === category}
            onClick={() => {
              setFocus(0)
              choose(category)
            }}
          >
            {category.name}
          </Button>
        ))}
      </div>
      <div className="emoji-grid" key={group.name} role="group" aria-label={group.name} onKeyDown={moveInGrid}>
        {group.emojis.map((emoji, index) => (
          <Button
            key={emoji}
            aria-label={emojiName(emoji)}
            aria-pressed={mine === emoji}
            tabIndex={index === focus ? 0 : -1}
            onFocus={() => setFocus(index)}
            disabled={busy}
            onClick={() => send(emoji)}
          >
            <EmojiIcon emoji={emoji} />
          </Button>
        ))}
      </div>
      <Form
        className="emoji-compose"
        onSubmit={(e) => {
          e.preventDefault()
          if (value) send(value)
        }}
      >
        <TextField
          value={text}
          aria-label="输入表情"
          aria-invalid={invalid}
          aria-describedby={hint}
          placeholder="输入或粘贴表情"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="send"
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        <Button type="submit" className="button primary" disabled={!value || busy}>
          {value && value === mine ? '撤回表情' : '发送表情'}
        </Button>
        <p id={hint} className={invalid ? 'danger' : 'hint'} role="status">
          {invalid ? '请只输入一个表情' : '也可以用系统键盘输入一个表情'}
        </p>
      </Form>
    </Modal>
  )
}

export function EmojiPicker(props: Props) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <Menu
        name="表情回复"
        description="选择表情回应，再选一次可撤回"
        className="emoji-picker"
        label={<SmilePlus size={19} aria-hidden="true" />}
      >
        <Choices {...props} more={() => setExpanded(true)} />
      </Menu>
      {expanded && <AllEmoji {...props} close={() => setExpanded(false)} />}
    </>
  )
}

export function EmojiChips({ items, onPick, busy }: Props) {
  const [expanded, setExpanded] = useState(false)
  if (!items.length) return null
  // Keep the reader's own selection visible even on a busy thread.
  const visible = expanded ? items : items.slice(0, 6)
  if (!expanded && items.length > 6) {
    const mine = items.find((item) => item.mine)
    if (mine && !visible.includes(mine)) visible[5] = mine
  }
  return (
    <div className="emoji-chips" role="group" aria-label="收到的表情">
      {visible.map(({ emoji, count, mine }) => {
        const name = emojiName(emoji)
        return (
          <Button
            key={emoji}
            aria-pressed={mine}
            aria-label={name + ' ' + count}
            data-hint={mine ? '撤回' + name : '回应' + name}
            disabled={busy}
            onClick={() => onPick(emoji)}
          >
            <EmojiIcon emoji={emoji} />
            {count}
          </Button>
        )
      })}
      {items.length > 6 && (
        <Button
          className="emoji-expand"
          aria-pressed={expanded}
          aria-label={expanded ? '收起表情' : '展开全部表情'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : '+' + (items.length - 6)}
        </Button>
      )}
    </div>
  )
}
