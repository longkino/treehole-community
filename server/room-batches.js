import { roomPublisher } from './lobby.js'

// Only the six seats in a single GameRoom share a batch. Each entry is still
// authorized against its own session, and a rejected check affects only its seat.
export function checkSeats(entries, check) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 6) throw new RangeError('无效的房间人数')
  return entries.map((entry) => {
    const unavailable = { code: 4006, reason: '连接暂不可用' }
    try {
      if (!entry?.ticket) return null
      const seat = check(entry)
      if (!seat || seat.code) return seat
      // Only a synchronous membership lookup is allowed here. Never await a
      // stalled check while holding every other member's lease renewal.
      if (!seat.player || !seat.ticket) return unavailable
      return { ticket: seat.ticket, player: seat.player, best: seat.best }
    } catch {
      return unavailable
    }
  })
}

export function groupRenewals(send) {
  return groupCalls(send, (result, entry) => {
    if (result && !result.code && result.ticket !== entry.ticket) throw new Error('房间席位已更换')
    return result
  })
}

// The 30-second directory heartbeat follows seat renewals in the same turn.
// Send it with the matching batch. A normal departure can also carry its
// count. Never queue a seat release behind an outstanding lobby update.
const reportMs = 10_000
export function groupRoomTraffic(update, send, free) {
  let pending
  const publish = roomPublisher((...args) => {
    const report = { args }
    pending = report
    return Promise.resolve().then(() => {
      if (pending !== report) return report.sent
      pending = undefined
      return update(...args)
    })
  })
  const matches = ({ community, game, room }) =>
    pending && pending.args[0] === community && pending.args[1] === game && pending.args[2] === room
  function attach(call) {
    const report = pending
    pending = undefined
    // Bound only the directory queue. Late replies still reach Room.renew
    // for cleanup, and the store always releases the original ticket.
    const reply = call(Date.now() + reportMs, report.args)
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, reportMs)
    })
    report.sent = Promise.race([reply, timeout]).finally(() => clearTimeout(timer))
    return reply
  }
  const renew = groupRenewals((entries) => {
    if (!pending || entries.length !== pending.args[3] || !entries.every(matches)) return send(entries, 0)
    return attach((deadline) => send(entries, deadline))
  })
  async function release(entry) {
    // Room.cleanup releases first and reports the new count in the same turn.
    await Promise.resolve()
    if (!matches(entry)) return free(entry.ticket)
    return attach(async (deadline, args) => {
      const report = { deadline, args }
      let updated
      try {
        updated = await free(entry.ticket, report)
      } catch (error) {
        // A lost reply is safe to retry once with the same opaque ticket.
        // Never give a late count a fresh deadline or start an unbounded loop.
        if (Date.now() >= deadline) throw error
        updated = await free(entry.ticket, report)
      }
      // An older store releases the ticket but ignores the second argument.
      if (!updated && Date.now() < deadline) return update(...args)
    })
  }
  return { publish, renew, release }
}

// A failed score write must only trigger that player's existing one-time
// retry. Never treat a missing reply or a failed batch as a saved high.
export async function saveBests(entries, record) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 6) throw new RangeError('无效的成绩数量')
  return Promise.all(
    entries.map(async (entry) => {
      try {
        await record(...entry)
        return true
      } catch {
        return false
      }
    }),
  )
}
export function groupScores(send) {
  const save = groupCalls(send, (ok) => {
    if (ok !== true) throw new Error('成绩保存失败')
  })
  return (...entry) => save(entry)
}

// Room.step schedules each seat synchronously. Flush in the same turn without
// waiting for another player, tick or timer. Room owns deadlines and retries.
function groupCalls(send, read) {
  let pending = []
  async function flush(batch) {
    try {
      const results = await send(batch.map((job) => job.entry))
      if (!Array.isArray(results) || results.length !== batch.length) throw new Error('房间响应不完整')
      batch.forEach(({ entry, resolve, reject }, index) => {
        try {
          resolve(read(results[index], entry))
        } catch (error) {
          reject(error)
        }
      })
    } catch (error) {
      for (const job of batch) job.reject(error)
    }
  }
  return (entry) =>
    new Promise((resolve, reject) => {
      const batch = pending
      batch.push({ entry, resolve, reject })
      if (batch.length === 1)
        queueMicrotask(() => {
          if (batch === pending) pending = []
          flush(batch)
        })
      if (batch.length === 6) pending = []
    })
}
