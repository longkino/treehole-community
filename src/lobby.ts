import { useEffect, useMemo, useState } from 'react'
import { api, communityPath, requestLimit, type Community, type GameId } from './model'
import { failedPoll, poll } from './polling'

const interval = 10_000
type Endpoint = 'scores' | 'rooms'
export type ScoreActivity = { last?: { at: number } }

// Only one in-memory resource per endpoint and membership. A request already
// in progress can finish after a view change. A second visit shares the same
// promise. Late data from a different login or membership is never rendered.
export function useLobbyRead<T>(
  { id, alias }: Community,
  active: boolean,
  route: Endpoint,
  activity?: ScoreActivity,
  covered = false,
) {
  const resource = useMemo(
    () => ({
      url: communityPath(id) + '/' + route,
      limit: requestLimit(communityPath(id) + '/' + route),
      nextAt: 0,
      scoreDue: 0,
      confirmed: undefined as ScoreActivity['last'],
      retryAt: 0,
      pending: undefined as { value: Promise<T>; play: ScoreActivity['last'] } | undefined,
    }),
    [id, alias, route],
  )
  const [result, set] = useState<{ source: typeof resource; value: T }>()
  // Covering a settled lobby must not restart its one-shot read.
  const defer = covered && !!activity?.last && activity.last !== resource.confirmed
  useEffect(() => {
    if (!active || defer) return
    const once = route === 'scores'
    const wait = resource.nextAt - Date.now()
    if (activity?.last && activity.last !== resource.confirmed) {
      // Respect both the previous snapshot's cooldown (even on focus) and
      // a short grace period for the room to save the final score on leave.
      resource.retryAt = Math.max(resource.retryAt, resource.nextAt, resource.scoreDue, activity.last.at + 1000)
    } else if (once && wait > 0) return
    let watching = true
    const stop = poll(
      interval,
      async () => {
        // When a pre-game read is still pending, it cannot confirm a later play.
        if (once && !resource.pending) resource.scoreDue = Date.now() + interval
        const request = (resource.pending ??= { value: api<T>(resource.url), play: activity?.last })
        try {
          const value = await request.value
          if (!watching) return
          resource.nextAt = Date.now() + interval
          resource.confirmed = request.play
          set({ source: resource, value })
          // Only a read started after the last game can retire this poll.
          // Do not restart it on render if the tab slept after the response.
          if (once && request.play === activity?.last) stop()
          else if (once) resource.limit.current = resource.nextAt
        } catch (error) {
          const failure = failedPoll(error)
          // Pausing a poll must not forget a server deadline.
          if (failure.retryAfter) resource.limit.current = Date.now() + failure.retryAfter
          if (watching && !once) set(undefined)
          return failure
        } finally {
          if (resource.pending === request) resource.pending = undefined
        }
      },
      wait,
      resource,
    )
    return () => {
      watching = false
      stop()
    }
  }, [resource, active, route, activity, defer])
  return result?.source === resource ? result.value : undefined
}

export function useLobbyScores(
  community: Community,
  active: boolean,
  activity: ScoreActivity,
  covered: boolean,
) {
  return useLobbyRead<Record<GameId, number>>(community, active, 'scores', activity, covered)
}
