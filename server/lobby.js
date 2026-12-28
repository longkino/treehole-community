import { games } from '../src/games/catalog.js'
import { leaseMs } from './seats.js'

const order = new Map(games.map(({ id }, i) => [id, i]))

// One ephemeral directory per CommunityStore or local server. No identities, tokens or scores.
export class Lobby {
  communities = new Map()
  sweepAt = 0

  sweep(now) {
    if (now < this.sweepAt) return
    this.sweepAt = now + 10_000
    for (const [id, rooms] of this.communities) {
      for (const [key, entry] of rooms) if (entry.expires <= now) rooms.delete(key)
      if (!rooms.size) this.communities.delete(id)
    }
  }

  update(community, game, room, count) {
    if (
      !Number.isSafeInteger(community) ||
      community < 1 ||
      !order.has(game) ||
      !Number.isInteger(room) ||
      room < 1 ||
      room > 12 ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > 6
    )
      return
    const now = Date.now()
    this.sweep(now)
    const rooms = this.communities.get(community)
    const key = game + '/' + room
    if (count === 0) {
      if (rooms?.delete(key) && !rooms.size) this.communities.delete(community)
      return
    }
    const active = rooms ?? new Map()
    active.set(key, { game, room, count, expires: now + leaseMs })
    if (!rooms) this.communities.set(community, active)
  }

  list(community) {
    const now = Date.now()
    this.sweep(now)
    const rooms = this.communities.get(community)
    if (!rooms) return []
    const result = []
    for (const { game, room, count, expires } of rooms.values())
      if (expires > now) result.push({ game, room, count })
    return result.sort((a, b) => order.get(a.game) - order.get(b.game) || a.room - b.room)
  }
}

// Each GameRoom DO owns one publisher across reconnects. Serialize reports so an old
// close can never erase a newer join. While one RPC is pending only keep the newest count.
export function roomPublisher(send) {
  let pending,
    busy = false
  return async (...args) => {
    pending = args
    if (busy) return
    busy = true
    while (pending) {
      const next = pending
      pending = null
      try {
        await send(...next)
      } catch {
        // A transient directory outage must not disrupt gameplay. A heartbeat repairs it.
      }
    }
    busy = false
  }
}
