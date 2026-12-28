import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, DoorOpen } from 'lucide-react'
import { Button } from './controls'
import './room-picker.css'

const rooms = Array.from({ length: 12 }, (_, i) => i + 1)

export function RoomPicker({
  room,
  choose,
  browsing,
}: {
  room: number
  choose: (value: number) => void
  browsing: (room: number, active: boolean) => void
}) {
  const list = useId()
  const picker = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const tensUntil = useRef(0)
  const [cursor, point] = useState<number>()
  const open = cursor !== undefined
  useLayoutEffect(() => {
    if (!open) tensUntil.current = 0
    browsing(room, open)
  }, [browsing, room, open])
  useLayoutEffect(() => {
    const pop = picker.current?.querySelector<HTMLElement>('.room-picker-pop')
    if (!pop) return
    const viewport = window.visualViewport
    // Pinch zoom shrinks the visible viewport without changing layout width.
    // Keep the grid together and the keyboard cursor visible without changing zoom.
    const fit = () => {
      pop.style.maxWidth = viewport && viewport.scale > 1 ? Math.max(152, viewport.width - 8) + 'px' : ''
      pop.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      pop.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    fit()
    viewport?.addEventListener('resize', fit)
    return () => viewport?.removeEventListener('resize', fit)
  }, [cursor])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!picker.current?.contains(e.target as Node)) point(undefined)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [open])
  function commitRoom(next: number) {
    point(undefined)
    if (next !== room) choose(next)
    toggle.current
      ?.closest('.game-dialog')
      ?.querySelector<HTMLElement>('[aria-label="游戏操作区"]')
      ?.focus({ preventScroll: true })
    toggle.current?.blur()
  }
  return (
    <div className="room-picker" ref={picker}>
      <Button
        type="button"
        ref={toggle}
        className="room-trigger"
        role="combobox"
        aria-label="选择房间"
        aria-description={'当前为 ' + room + ' 号房间。用方向键或数字键选择，回车进入，Esc 取消。'}
        data-room={room}
        aria-haspopup="listbox"
        aria-controls={open ? list : undefined}
        aria-expanded={open}
        aria-activedescendant={open ? list + '-' + cursor : undefined}

        onClick={() => {
          toggle.current?.focus({ preventScroll: true })
          point(open ? undefined : room)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            point(undefined)
            return
          }
          if (e.key === 'Escape' && !open) return
          e.stopPropagation()
          if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
          // Type 1 then 0, 1 or 2. Moving the highlight costs no connection
          // and never switches rooms until the player explicitly confirms.
          if (/^[0-9]$/.test(e.key)) {
            e.preventDefault()
            if (e.repeat) return
            const digit = Number(e.key)
            const pair = open && cursor === 1 && e.timeStamp < tensUntil.current && digit <= 2
            tensUntil.current = !pair && digit === 1 ? e.timeStamp + 1200 : 0
            if (digit || pair) point(pair ? 10 + digit : digit)
            return
          }
          tensUntil.current = 0
          if (e.key === 'Escape') {
            e.preventDefault()
            toggle.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
            point(undefined)
            return
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            if (!e.repeat) {
              if (open) commitRoom(cursor)
              else point(room)
            }
            return
          }
          const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -4, ArrowDown: 4 }
          if (e.key === 'Home') point(1)
          else if (e.key === 'End') point(rooms.length)
          else if (Object.hasOwn(step, e.key))
            point(open ? Math.max(1, Math.min(rooms.length, cursor + step[e.key])) : room)
          else return
          e.preventDefault()
        }}
      >
        <DoorOpen size={16} aria-hidden="true" />
        {room} 号房间
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      {open && (
        <div className="room-picker-pop">
          <strong>
            切换房间 <small>数字键选择，回车进入</small>
          </strong>
          <div role="listbox" aria-label="房间" id={list}>
            {rooms.map((n) => (
              <Button
                type="button"
                role="option"
                tabIndex={-1}
                key={n}
                id={list + '-' + n}
                aria-label={n + ' 号房间'}
                data-room={n}
                aria-selected={room === n}
                data-active={n === cursor || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitRoom(n)}
              >
                {String(n).padStart(2, '0')}
                {n === room && <Check size={12} aria-hidden="true" strokeWidth={3} />}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
