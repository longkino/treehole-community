import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { Room } from '../server/room.js'
import { GameSeats } from '../server/seats.js'
import { checkSeats, groupRenewals, groupScores, saveBests } from '../server/room-batches.js'
import { getScores, recordBest } from '../server/records.js'
import { openDatabase } from '../server/sqlite.js'
import * as party from '../src/games/party/logic.js'

function fixture(t, persist = async () => {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  const seats = new GameSeats()
  const empty = t.mock.fn()
  const room = new Room(persist, { game: 'party', community: 1, room: 1 }, party, empty)
  t.after(() => clearInterval(room.timer))
  function join(alias, check = (claim) => claim()) {
    const key = '1-party-1'
    const { ticket } = seats.claim(alias, key)
    assert.ok(ticket)
    const player = { alias, avatar: 3 }
    const peer = Object.assign(new EventTarget(), {
      readyState: 1,
      bufferedAmount: 0,
      ticket,
      send(data) {
        this.packet = JSON.parse(data)
      },
      close(code) {
        this.code = code
        this.readyState = 2
      },
      end() {
        this.readyState = 3
        this.dispatchEvent(new Event('close'))
      },
      high(points) {
        // Inject a server-computed high at the persistence boundary.
        room.members.get(alias).best = points
      },
    })
    const claim = () => ({ ...seats.claim(alias, key, ticket), player, best: 0 })
    peer.check = t.mock.fn(() => check(claim))
    peer.release = t.mock.fn(() => seats.release(ticket))
    room.connect(peer, { player, best: 0 }, peer.check, peer.release)
    clearInterval(room.timer)
    return peer
  }
  const tick = (ms) => t.mock.timers.tick(ms)
  const renew = () => {
    room.frame = 599
    room.step()
  }
  return { seats, empty, room, join, tick, renew }
}

for (const lostResponse of [false, true]) {
  test(
    'a stalled renewal releases the ticket even after a late ' + (lostResponse ? 'rejection' : 'success'),
    async (t) => {
      const { room, seats, join, tick, renew, empty } = fixture(t)
      const blocked = Promise.withResolvers()
      const peer = join(1, async (claim) => {
        await blocked.promise
        const result = claim()
        if (lostResponse) throw new Error('lost RPC response')
        return result
      })
      tick(30_000)
      renew()
      renew()
      assert.equal(peer.check.mock.callCount(), 1)
      tick(9_999)
      assert.equal(peer.readyState, 1)
      tick(1)
      assert.equal(peer.code, 4006)
      assert.equal(room.members.size, 0)
      assert.equal(room.timer, null)
      assert.equal(seats.tickets.size, 0)
      assert.equal(empty.mock.callCount(), 1)
      blocked.resolve()
      await nextTurn()
      assert.equal(peer.release.mock.callCount(), 2)
      assert.equal(seats.tickets.size, 0)
      assert.equal(seats.users.size, 0)
      assert.equal(empty.mock.callCount(), 1)
    },
  )
}

test('closing early cancels the deadline and a late response cannot expel the replacement or set its best', async (t) => {
  const { room, seats, join, tick, renew } = fixture(t)
  const response = Promise.withResolvers()
  const first = join(1, async (claim) => {
    const seat = claim()
    await response.promise
    return { ...seat, best: 990 }
  })
  join(2)
  renew()
  first.end()
  const returned = join(1)
  await nextTurn()
  tick(30_000)
  assert.equal(first.release.mock.callCount(), 1)
  response.resolve()
  await nextTurn()
  assert.equal(returned.readyState, 1)
  assert.equal(room.members.get(1).socket, returned)
  assert.equal(room.members.get(1).best, 0)
  assert.equal(seats.tickets.size, 2)
  assert.ok(seats.tickets.has(returned.ticket))
  assert.ok(!seats.tickets.has(first.ticket))
})

test('a timely renewal updates best, cancels its deadline and allows the next check', async (t) => {
  const { room, join, tick, renew } = fixture(t)
  const response = Promise.withResolvers()
  const peer = join(1, async (claim) => {
    await response.promise
    return { ...claim(), best: 325 }
  })
  renew()
  tick(9_999)
  response.resolve()
  await nextTurn()
  room.step()
  assert.equal(peer.packet.best, 325)
  tick(21_000)
  renew()
  await nextTurn()
  assert.equal(peer.check.mock.callCount(), 2)
  assert.equal(peer.release.mock.callCount(), 0)
  assert.equal(peer.readyState, 1)
})

test('a synchronous renewal failure frees its seat without taking down other players', async (t) => {
  const { seats, room, join, renew } = fixture(t)
  const failed = join(1, () => {
    throw new Error('store unavailable')
  })
  const other = join(2)
  renew()
  await nextTurn()
  assert.equal(failed.code, 4006)
  assert.equal(room.members.size, 1)
  assert.equal(other.readyState, 1)
  assert.ok(seats.tickets.has(other.ticket))
})

function records(t) {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  db.prepare("INSERT INTO users VALUES (1,'tester','salt','hash',0)").run()
  db.prepare(
    "INSERT INTO communities (id,name,owner_id,invite_code,invite_expires) VALUES (1,'test',1,'abc',0)",
  ).run()
  db.prepare('INSERT INTO members (community_id,user_id,alias) VALUES (1,1,100001)').run()
  const changes = () => db.prepare('SELECT total_changes() AS n').first().n
  const initial = changes()
  return { db, writes: () => changes() - initial }
}

test('identical or lower scores arriving across connections do not rewrite SQLite rows', async (t) => {
  const { db, writes } = records(t)
  for (const score of [200, ...Array(50).fill(200), 190, 225, 100, 225])
    await recordBest(db, 1, 100001, 'party', score)
  assert.equal(writes(), 2)
  assert.equal((await getScores(db, 1, 100001)).party, 225)
})

test('reconnecting before an old write returns saves the same best once and keeps subsequent highs', async (t) => {
  const { db, writes } = records(t)
  const old = Promise.withResolvers()
  let waiting = true
  const { room, join } = fixture(t, async (...args) => {
    if (waiting) {
      waiting = false
      await old.promise
    }
    return recordBest(db, ...args)
  })
  const first = join(100001)
  join(2)
  first.high(100)
  room.frame = 19
  room.step()
  first.end()
  assert.equal(writes(), 0)
  const returned = join(100001)
  returned.high(100)
  room.frame = 39
  room.step()
  await nextTurn()
  assert.equal(writes(), 1)
  old.resolve()
  await nextTurn()
  assert.equal(writes(), 1)
  returned.high(225)
  returned.end()
  await nextTurn()
  assert.equal(writes(), 2)
  assert.equal((await getScores(db, 1, 100001)).party, 225)
})

test('six live players renew in one store call with independent sessions and results', async (t) => {
  const { join, room, renew, seats } = fixture(t)
  const aliases = [1, 2, 3, 4, 5, 6]
  const checks = []
  let expired = 0
  const check = ({ token, room, ticket }) => {
    const alias = Number(token)
    checks.push([alias, room])
    if (alias === expired) return null
    const lease = seats.claim(alias, '1-party-1', ticket)
    return { ...lease, player: { alias, avatar: alias }, best: alias * 100 }
  }
  const counts = []
  const group = groupRenewals((entries) => {
    counts.push(entries.length)
    return checkSeats(entries, check)
  })
  const peers = aliases.map((alias) =>
    join(alias, () => group({ room: 1, token: String(alias), ticket: peers[alias - 1].ticket })),
  )
  renew()
  await nextTurn()
  assert.deepEqual(counts, [6])
  assert.deepEqual(
    checks,
    aliases.map((id) => [id, 1]),
  )
  room.step()
  for (const peer of peers) {
    const alias = peers.indexOf(peer) + 1
    assert.equal(peer.packet.best, alias * 100)
    assert.equal(peer.packet.players.find((p) => p.alias === alias).avatar, alias)
    assert.equal(JSON.stringify(peer.packet).includes(peer.ticket), false)
  }
  expired = 3
  renew()
  await nextTurn()
  assert.deepEqual(counts, [6, 6])
  assert.equal(peers[2].code, 4005)
  assert.equal(room.members.size, 5)
  assert.equal(seats.tickets.size, 5)
  renew()
  await nextTurn()
  assert.deepEqual(counts, [6, 6, 5])
  assert.equal(checks.length, 17)
  assert.deepEqual([...room.members.keys()], [1, 2, 4, 5, 6])
})

test('a single failed check does not shift responses and stale tickets cannot exchange seats', async () => {
  const entries = [1, 2, 3, 4, 5].map((i) => ({ ticket: 'seat' + i, token: String(i) }))
  const check = ({ token, ticket }) => {
    if (token === '2') throw new Error('offline')
    if (token === '3') return { ticket: 'seat1', best: 1000, player: { alias: 1 } }
    if (token === '4') return new Promise(() => {})
    return { ticket, best: 100, player: { alias: 1 } }
  }
  const group = groupRenewals((batch) => checkSeats(batch, check))
  const results = await Promise.allSettled(entries.map(group))
  assert.equal(results[0].value.best, 100)
  assert.equal(results[1].value.code, 4006)
  assert.equal(results[2].status, 'rejected')
  assert.equal(results[3].value.code, 4006)
  assert.equal(results[4].value.ticket, 'seat5')
  assert.throws(() => checkSeats(Array(7).fill(entries[0]), check))
})

test('overlapping renewal batches settle independently and a partial store reply fails closed', async () => {
  const first = Promise.withResolvers()
  const batches = []
  const group = groupRenewals((entries) => {
    batches.push(entries.length)
    if (batches.length === 1) return first.promise
    return entries
  })
  const old = Promise.allSettled([group({ ticket: 'old1' }), group({ ticket: 'old2' })])
  await nextTurn()
  assert.equal((await group({ ticket: 'new' })).ticket, 'new')
  first.resolve([{ ticket: 'old1' }])
  assert.deepEqual(
    (await old).map((r) => r.status),
    ['rejected', 'rejected'],
  )
  assert.deepEqual(batches, [2, 1])
})

test('six players set records together and only the failed write gets retried', async (t) => {
  const batches = []
  const written = new Map()
  const persist = groupScores((entries) => {
    batches.push(entries.map((e) => e[1]))
    return saveBests(entries, async (community, alias, game, best) => {
      if (alias === 3 && batches.length === 1) throw new Error('one transient error')
      written.set(alias, [community, game, best])
    })
  })
  const { room, join } = fixture(t, persist)
  const aliases = [1, 2, 3, 4, 5, 6]
  const peers = aliases.map((alias) => join(alias))
  peers.forEach((peer) => peer.high(375))
  room.frame = 19
  room.step()
  await nextTurn()
  assert.deepEqual(batches, [aliases, [3]])
  for (const alias of aliases) {
    assert.deepEqual(written.get(alias), [1, 'party', 375])
    assert.equal(room.members.get(alias).saved, 375)
  }
  room.frame = 39
  room.step()
  await nextTurn()
  assert.equal(batches.length, 2)
})

test('score requests stay bounded and incomplete or lost replies cannot mark records saved', async () => {
  const sizes = []
  const persist = groupScores(async (entries) => {
    sizes.push(entries.length)
    if (sizes.length === 1) return [true]
    if (sizes.length === 2) throw new Error('failed call')
    return [true, false]
  })
  const results = await Promise.allSettled(
    Array.from({ length: 14 }, (_, i) => persist(1, i + 1, 'party', 100)),
  )
  assert.deepEqual(sizes, [6, 6, 2])
  assert.deepEqual(
    results.map((r) => r.status === 'fulfilled'),
    [...Array(12).fill(false), true, false],
  )
  await assert.rejects(saveBests(Array(7).fill([]), () => {}))
})

test('a score outage backs off for the whole group and a closing seat flushes its current high', async (t) => {
  const errors = t.mock.method(console, 'error', () => {})
  const batches = []
  let offline = true
  const persist = groupScores((entries) => {
    batches.push(entries)
    return entries.map(() => !offline)
  })
  const { join, room, tick } = fixture(t, persist)
  const peers = Array.from({ length: 6 }, (_, i) => join(i + 1))
  peers.forEach((peer) => peer.high(375))
  const second = async () => {
    tick(1000)
    for (let i = 0; i < 20; i++) room.step()
    await nextTurn()
  }
  for (let i = 0; i < 29; i++) await second()
  peers.forEach((peer) => peer.high(550))
  await second()
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [6, 6],
  )
  assert.equal(errors.mock.callCount(), 1)
  assert.equal(room.members.get(1).pending, 550)
  offline = false
  peers[0].end()
  await nextTurn()
  assert.deepEqual(batches.at(-1), [[1, 1, 'party', 550]])
  await second()
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [6, 6, 1, 5],
  )
  for (const client of room.members.values()) assert.equal(client.saved, 550)
})

for (const timeout of [true, false]) {
  test(
    'the latest high survives a leave while the previous retry is pending: ' +
      (timeout ? 'timeout' : 'rejection'),
    async (t) => {
      const calls = []
      const stale = Promise.withResolvers()
      const { join, room, tick } = fixture(t, async (_community, _alias, _game, score) => {
        calls.push(score)
        if (calls.length === 2) return stale.promise
        if (calls.length !== 4) throw new Error('temporary')
      })
      const first = join(1)
      const client = room.members.get(1)
      first.high(100)
      room.frame = 19
      room.step()
      await nextTurn()
      assert.deepEqual(calls, [100, 100])
      first.high(225)
      first.end()
      if (timeout) tick(5000)
      else stale.reject(new Error('retry failed'))
      await nextTurn()
      assert.deepEqual(calls, [100, 100, 225, 225])
      assert.equal(client.saved, 225)
      assert.equal(client.writing, false)
      stale.resolve()
      await nextTurn()
      assert.equal(client.saved, 225)
      assert.equal(room.members.size, 0)
    },
  )
}
