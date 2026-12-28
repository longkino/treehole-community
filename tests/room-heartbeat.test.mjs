import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { groupRoomTraffic } from '../server/room-batches.js'
import { Room } from '../server/room.js'
import { games } from '../src/games/catalog.js'

for (const { id: game } of games)
  test(
    game + ' combines idle and post-game heartbeats without extra frames, writes or missed seats',
    async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
      const calls = []
      const save = t.mock.fn(async () => {})
      const traffic = groupRoomTraffic(
        (...args) => calls.push(['publish', ...args]),
        async (entries, refresh) => {
          calls.push(['check', refresh > Date.now(), entries.map((e) => e.ticket)])
          return entries
        },
      )
      const where = { community: 1, game, room: 2 }
      const room = await Room.open(save, where, () => {}, traffic.publish)
      t.after(() => clearInterval(room.timer))
      function join(alias) {
        const identity = { ...where, ticket: 'seat-' + alias, player: { alias, avatar: 4 }, best: 0 }
        const peer = Object.assign(new EventTarget(), {
          readyState: 1,
          frames: 0,
          send() {
            this.frames++
          },
          ping() {
            this.dispatchEvent(new MessageEvent('message', { data: 'ping' }))
          },
          leave() {
            this.dispatchEvent(new Event('close'))
          },
        })
        room.connect(peer, identity, () => traffic.renew(identity))
        clearInterval(room.timer)
        return peer
      }
      const a = join(0),
        b = join(1)
      await turn()
      assert.deepEqual(calls.at(-1), ['publish', 1, game, 2, 2])
      calls.length = 0
      async function heartbeat() {
        const frames = [a.frames, b.frames]
        a.ping()
        b.ping()
        for (let i = 0; i < 600; i++) {
          t.mock.timers.tick(50)
          room.step()
        }
        await turn()
        assert.equal(room.members.size, 2)
        assert.deepEqual(calls.splice(0), [['check', true, ['seat-0', 'seat-1']]])
        assert.deepEqual(
          [a.frames, b.frames],
          frames.map((n) => n + 1),
        )
      }
      await heartbeat()
      room.state.phase = 'done'
      room.started = true
      for (let i = 0; i < 10; i++) room.step()
      assert.ok(!room.started)
      await heartbeat()
      await heartbeat()
      assert.equal(save.mock.callCount(), 0)
      b.leave()
      await turn()
      a.leave()
      await turn()
      assert.deepEqual(calls, [
        ['publish', 1, game, 2, 1],
        ['publish', 1, game, 2, 0],
      ])
      assert.equal(room.timer, null)
    },
  )

const key = { community: 2, game: 'party', room: 3 }
const report = [key.community, key.game, key.room]
const seat = (id) => ({ ...key, ticket: 'seat-' + id })
test('partial, unmatched or already queued reports are independent of lease renewal', async () => {
  const seen = []
  const first = Promise.withResolvers()
  const { renew, publish } = groupRoomTraffic(
    async (...args) => {
      seen.push(args)
      if (seen.length === 1) await first.promise
    },
    (entries, refresh) => {
      seen.push(refresh > Date.now())
      return entries
    },
  )
  const initial = publish(...report, 1)
  await turn()
  const live = renew(seat(1))
  await publish(...report, 2)
  assert.equal((await live).ticket, 'seat-1')
  first.resolve()
  await initial
  for (const args of [
    [...report, 2],
    [7, key.game, key.room, 1],
    [key.community, 'unknown', key.room, 1],
    [key.community, key.game, 9, 1],
  ]) {
    await Promise.all([renew(seat(2)), publish(...args)])
    assert.deepEqual(seen.slice(-2), [false, args])
  }
  assert.deepEqual(seen.slice(0, 3), [[...report, 1], false, [...report, 2]])
})
for (const failure of ['success', 'rejection', 'synchronous error'])
  test(
    'a ' + failure + ' combined check cannot overwrite a newer roster or hold up another lease',
    async () => {
      const first = Promise.withResolvers()
      const seen = []
      const { renew, publish } = groupRoomTraffic(
        (...args) => seen.push(args),
        (entries, refresh) => {
          seen.push([entries[0].ticket, refresh > Date.now()])
          if (entries[0].ticket === 'seat-1') {
            if (failure === 'synchronous error') throw new Error('unavailable')
            return first.promise
          }
          return entries
        },
      )
      const old = Promise.allSettled([renew(seat(1)), publish(...report, 1)])
      if (failure !== 'synchronous error') {
        await turn()
        await publish(...report, 0)
        await publish(...report, 2)
        assert.equal((await renew(seat(2))).ticket, 'seat-2')
        assert.deepEqual(seen, [
          ['seat-1', true],
          ['seat-2', false],
        ])
        if (failure === 'success') first.resolve([seat(1)])
        else first.reject(new Error('offline'))
      }
      const [lease, count] = await old
      assert.equal(lease.status, failure === 'success' ? 'fulfilled' : 'rejected')
      assert.equal(count.status, 'fulfilled')
      if (failure !== 'synchronous error') assert.deepEqual(seen.at(-1), [...report, 2])
      await publish(...report, 0)
      assert.deepEqual(seen.at(-1), [...report, 0])
    },
  )

test('a stalled check cannot hold the directory past its deadline, but still returns the old ticket', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  const delayed = Promise.withResolvers()
  const updates = []
  let expires
  const { renew, publish } = groupRoomTraffic(
    (...args) => updates.push(args),
    (entries, deadline) => {
      expires = deadline
      return delayed.promise
    },
  )
  const late = renew(seat(1))
  const first = publish(...report, 1)
  await turn()
  assert.equal(expires, Date.now() + 10000)
  await publish(...report, 0)
  t.mock.timers.tick(10000)
  await first
  assert.deepEqual(updates, [[...report, 0]])
  await publish(...report, 2)
  delayed.resolve([seat(1)])
  assert.equal((await late).ticket, 'seat-1')
  assert.ok(expires <= Date.now())
  assert.deepEqual(updates, [
    [...report, 0],
    [...report, 2],
  ])
})

test('a departure includes only its ticket and the same-room count, even for an empty room', async () => {
  const events = []
  const { release, publish } = groupRoomTraffic(
    (...args) => events.push(['directory', ...args]),
    null,
    async (ticket, info) => {
      events.push(['release', ticket, info?.args])
      if (info) assert.ok(info.deadline > Date.now())
      return true
    },
  )
  await Promise.all([release({ ...seat(1), token: 'private' }), publish(...report, 0)])
  await Promise.all([release(seat(2)), publish(4, key.game, key.room, 3)])
  await release(seat(3))
  assert.deepEqual(events, [
    ['release', 'seat-1', [...report, 0]],
    ['release', 'seat-2', undefined],
    ['directory', 4, key.game, key.room, 3],
    ['release', 'seat-3', undefined],
  ])
})

test('a slow report cannot hold a ticket or erase a rejoining player', async () => {
  const seen = []
  const first = Promise.withResolvers()
  const { publish, release } = groupRoomTraffic(
    (...args) => seen.push(['count', args.at(-1)]),
    null,
    async (ticket, info) => {
      seen.push([ticket, info?.args.at(-1)])
      if (ticket === 'seat-1') await first.promise
      return true
    },
  )
  const pending = Promise.all([release(seat(1)), publish(...report, 1)])
  await turn()
  await Promise.all([release(seat(2)), publish(...report, 0)])
  await publish(...report, 2)
  assert.deepEqual(seen, [
    ['seat-1', 1],
    ['seat-2', undefined],
  ])
  first.resolve()
  await pending
  assert.deepEqual(seen.at(-1), ['count', 2])
})

test('stale departures release only the old ticket, leaving the new count in place', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  const first = Promise.withResolvers()
  const counts = [],
    tickets = []
  const { publish, release } = groupRoomTraffic(
    (...args) => counts.push(args.at(-1)),
    null,
    async (ticket, info) => {
      await first.promise
      tickets.push(ticket)
      if (info.deadline > Date.now()) counts.push(info.args.at(-1))
    },
  )
  const pending = release(seat(1))
  const old = publish(...report, 0)
  await turn()
  await publish(...report, 1)
  t.mock.timers.tick(10000)
  await old
  first.resolve()
  await pending
  assert.deepEqual(counts, [1])
  assert.deepEqual(tickets, ['seat-1'])
})

test('a lost departure reply gets one attempt with the same ticket and deadline', async () => {
  const attempts = []
  const { publish, release } = groupRoomTraffic(
    () => assert.fail('extra count report'),
    null,
    async (ticket, info) => {
      attempts.push([ticket, info.deadline, info.args])
      if (attempts.length === 1) throw new Error('lost reply')
      return true
    },
  )
  await Promise.all([release(seat(1)), publish(...report, 0)])
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(attempts[0][0], 'seat-1')
})

test('an old store still receives the directory call, while a release error cannot wedge the queue', async () => {
  const counts = []
  const { publish, release } = groupRoomTraffic(
    (...args) => counts.push(args.at(-1)),
    null,
    async (ticket) => {
      if (ticket === 'seat-2') throw Error('unavailable')
    },
  )
  await Promise.all([release(seat(1)), publish(...report, 1)])
  await Promise.all([assert.rejects(release(seat(2))), publish(...report, 0)])
  await publish(...report, 2)
  assert.deepEqual(counts, [1, 2])
})
