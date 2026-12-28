import { useState, type RefObject } from 'react'
import { api, rateLimited, requestLimit, type EmojiReaction } from './model'
import { failedPoll } from './polling'
import type { Reactions } from './Posts'

function preview(items: EmojiReaction[], choice: string | null) {
  const result = items.flatMap(({ emoji, count: before, mine: owned }) => {
    const mine = emoji === choice
    const count = before - Number(owned) + Number(mine)
    return count > 0 ? [{ emoji, count, mine }] : []
  })
  if (choice && !result.some((item) => item.mine)) result.push({ emoji: choice, count: 1, mine: true })
  return result.sort((a, b) => b.count - a.count)
}

// One local preview per target. The underlying list and thread keep their
// confirmed snapshots until the write succeeds, so a failure needs no refetch.
export function useEmojiReplies(reactions: RefObject<Reactions>, notify: (text: string) => void) {
  const [previews, setPreviews] = useState<Record<string, EmojiReaction[]>>({})
  return function controls(
    path: string,
    items: EmojiReaction[] = [],
    commit: (items: EmojiReaction[]) => void,
    failed: (error: unknown) => void,
    disabled: boolean,
  ) {
    async function onPick(emoji: string) {
      if (disabled) return
      if (navigator.onLine === false) return notify('网络已断开，请联网后重试。')
      const limit = requestLimit('POST emoji')
      const seconds = Math.ceil((limit.current - Date.now()) / 1000)
      if (seconds > 0) return notify(seconds + ' 秒后可重试')
      const { pending } = reactions.current
      if (pending.has(path)) return notify('正在更新，请稍候')
      const value = items.some((item) => item.emoji === emoji && item.mine) ? null : emoji
      const task = { value }
      pending.set(path, task)
      setPreviews((prev) => ({ ...prev, [path]: preview(items, value) }))
      try {
        const result = await api<{ emojis: EmojiReaction[] }>(path, { emoji: value })
        if (pending.get(path) !== task) return
        reactions.current.revision++
        commit(result.emojis)
      } catch (error) {
        if (rateLimited(error)) limit.current = Date.now() + failedPoll(error).retryAfter
        if (pending.get(path) === task) failed(error)
      } finally {
        if (pending.get(path) === task) pending.delete(path)
        setPreviews(({ [path]: _, ...rest }) => rest)
      }
    }
    return { items: previews[path] ?? items, onPick, busy: disabled || !!previews[path] }
  }
}
