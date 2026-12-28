import { Button } from './controls'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowRight, Radio } from 'lucide-react'
import { type Community, type GameId } from './model'
import { games } from './games/catalog.js'
import { GameArt } from './art'
import { useLobbyRead } from './lobby'
import './live-rooms.css'

export type RoomSummary = { game: GameId; room: number; count: number }
export type JoinGame = (game: GameId, room?: number) => void

// Room occupancy is a hint. Admission always happens on the authenticated socket.
// A snapshot is useful only to the current community, while its lobby is visible.
export function useLiveRooms(community: Community, active: boolean) {
  return useLobbyRead<{ rooms: RoomSummary[] }>(community, active, 'rooms')?.rooms ?? []
}
export function LiveRooms({
  rooms,
  play,
  fallback,
}: {
  rooms: RoomSummary[]
  play: JoinGame
  fallback: RefObject<HTMLButtonElement | null>
}) {
  const [expanded, expand] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const cursor = useRef<{ node: HTMLElement; index: number; keyboard: boolean } | null>(null)
  // Ref cleanup runs before a seat is removed or disabled, including when
  // focus returned from a game dialog without a React focus event.
  function track(index: number) {
    return (node: HTMLElement | null) => () => {
      if (node && document.activeElement === node)
        cursor.current = { node, index, keyboard: node.matches(':focus-visible') }
    }
  }
  useLayoutEffect(() => {
    if (expanded && rooms.length <= 4) expand(false)
    const saved = cursor.current
    cursor.current = null
    if (!saved) return
    const { node, index, keyboard } = saved
    if (document.activeElement !== document.body && document.activeElement !== node) return
    if (node.isConnected && !node.matches(':disabled')) {
      if (document.activeElement !== node) node.focus({ preventScroll: true })
      return
    }
    // Keep the same position without giving Enter a different join action.
    const slots = list.current?.children
    const slot = slots?.[Math.min(index, slots.length - 1)] as HTMLElement | undefined
    const target = slot ?? list.current?.parentElement?.querySelector('h2') ?? fallback.current
    target?.focus({ preventScroll: true })
    if (keyboard) target?.scrollIntoView({ block: 'nearest' })
  })
  if (!rooms.length) return null
  const visible = rooms.slice().sort((a, b) => Number(a.count === 6) - Number(b.count === 6))
  return (
    <section className="live-rooms" aria-label="进行中的房间">
      <div className="live-rooms-heading">
        <h2 ref={track(-1)} tabIndex={-1}>
          <Radio size={17} />
          树友在玩
        </h2>
        <span>{visible.length} 个房间</span>
        {visible.length > 4 && (
          <Button ref={track(-1)} aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? '收起' : '查看全部'}
          </Button>
        )}
      </div>
      <div className="live-rooms-items" ref={list} role="list">
        {(expanded ? visible : visible.slice(0, 4)).map(({ game, room, count }, index) => {
          const title = games.find((g) => g.id === game)?.title
          if (!title) return null
          const full = count >= 6
          return (
            <div role="listitem" key={game + '-' + room} ref={track(index)} tabIndex={-1}>
              <Button
                ref={track(index)}
                className="live-room"
                data-open-game=""
                data-game={game}
                data-room={room}
                aria-label={title + ' ' + room + ' 号房间，' + count + '/6 人，' + (full ? '已满' : '加入房间')}
                disabled={full}
                onClick={() => play(game, room)}
              >
                <GameArt id={game} size={36} />
                <span className="live-room-title">
                  <b>{title}</b>
                  <span>
                    {room} 号房间　{count}/6 人
                  </span>
                </span>
                <span className="live-room-join">
                  {full ? (
                    '已满'
                  ) : (
                    <>
                      加入
                      <ArrowRight size={14} />
                    </>
                  )}
                </span>
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
