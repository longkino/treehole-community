// The store and local server each own one directory. Only an opaque per-connection
// ticket crosses the internal RPC boundary, never a global account id.
export const leaseMs = 90_000
export const duplicateSeat = {
  code: 4002,
  reason: '你的席位仍在。刚断线或切房请稍后重试，也可以先在其他页面退出这间房。',
}
const full = { code: 4008, reason: '账号已占用两间房。刚切房请稍后重试，或先退出一间。' }

export class GameSeats {
  users = new Map()
  tickets = new Map()
  sweepAt = 0

  claim(user, key, ticket) {
    const now = Date.now()
    if (now >= this.sweepAt) {
      this.sweepAt = now + 10_000
      for (const [id, entry] of this.tickets) if (entry.expiry <= now) this.release(id)
    }
    let entries = this.users.get(user)
    if (entries) {
      for (const entry of entries.values()) if (entry.expiry <= now) this.release(entry.ticket)
      entries = this.users.get(user)
    }
    const active = entries?.get(key)
    if (active) {
      if (active.ticket !== ticket) return duplicateSeat
      active.expiry = now + leaseMs
      return { ticket }
    }
    if (entries?.size >= 2 || (ticket && this.tickets.has(ticket))) return full
    // A store restart clears memory. Re-register a valid lease on session revalidation.
    const entry = { ticket: ticket ?? crypto.randomUUID(), key, user, expiry: now + leaseMs }
    if (!entries) this.users.set(user, (entries = new Map()))
    entries.set(key, entry)
    this.tickets.set(entry.ticket, entry)
    return { ticket: entry.ticket }
  }

  release(ticket) {
    const entry = this.tickets.get(ticket)
    if (!entry) return
    this.tickets.delete(ticket)
    const entries = this.users.get(entry.user)
    entries.delete(entry.key)
    if (!entries.size) this.users.delete(entry.user)
  }
}
