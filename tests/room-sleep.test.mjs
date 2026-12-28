import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { Room } from '../server/room.js'

// Exercise the actual room timers, including wakeups between frame boundaries.
async function fixture(t, game = 'party') {
  const origin = 1_000_000
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: origin })
  const now = () => Date.now() - origin
  const calls = [],
    reports = []
  const room = await Room.open(
    async () => {},
    { game, community: 1, room: 1 },
    () => {},
    (...args) => reports.push([now(), args.at(-1)]),
  )
  t.after(() => clearInterval(room.timer))
  const step = room.step.bind(room)
  let count = 0
  room.step = () => {
    count++
    step()
  }
  const counters = () => count
  function join(alias, renew = (s) => s) {
    const seat = { player: { alias, avatar: 1 }, best: 0 }
    const peer = Object.assign(new EventTarget(), {
      readyState: 1,
      bufferedAmount: 0,
      frames: [],
      send(raw) {
        this.frames.push({ time: now(), ...JSON.parse(raw) })
      },
      act(a) {
        this.dispatchEvent(new MessageEvent('message', { data: typeof a === 'string' ? a : JSON.stringify(a) }))
      },
      close(code) {
        this.readyState = 2
        this.code = code
      },
      leave() {
        this.readyState = 3
        this.dispatchEvent(new Event('close'))
      },
    })
    room.connect(peer, seat, () => {
      calls.push([now(), alias])
      return renew(seat)
    })
    return peer
  }
  async function to(time) {
    while (now() < time) {
      t.mock.timers.tick(Math.min(50 - (now() % 50), time - now()))
      if (now() % 1000 === 0) await turn()
    }
  }
  return { room, calls, reports, join, to, counters }
}

test('waiting, completed and hidden boards skip empty callbacks but keep every seat check', async (t) => {
  const { room, join, to, counters, calls, reports } = await fixture(t)
  const peers = Array.from({ length: 6 }, (_, id) => join(id))
  const counts = peers.map((p) => p.frames.length)
  await to(30000)
  assert.ok(counters() <= 50)
  assert.equal(room.frame, 600)
  for (const p of peers) p.act('ping')
  await to(30050)
  assert.deepEqual(
    peers.map((p) => p.frames.length),
    counts.map((n) => n + 1),
  )
  const [first] = peers
  first.act({ type: 'start', step: room.state.step })
  await to(30100)
  assert.equal(first.frames.at(-1).state.phase, 'roll')
  room.state.phase = 'done'
  room.dirty = true
  await to(32000)
  assert.equal(first.frames.at(-1).state.phase, 'done')
  assert.equal(room.started, false)
  for (const p of peers) p.act({ type: 'hidden' })
  const end = counters()
  const done = peers.map((p) => p.frames.length)
  await to(90000)
  assert.ok(counters() - end <= 59)
  assert.deepEqual(
    peers.map((p) => p.frames.length),
    done,
  )
  assert.deepEqual(
    calls,
    [30000, 60000, 90000].flatMap((ms) => peers.map((_, i) => [ms, i])),
  )
  assert.deepEqual(reports.slice(-3), [
    [30000, 6],
    [60000, 6],
    [90000, 6],
  ])
  await to(90047)
  first.act('ping')
  await to(90050)
  assert.equal(first.frames.at(-1).time, 90050)
  first.act({ type: 'restart', step: room.state.step })
  await to(90100)
  assert.equal(first.frames.at(-1).state.phase, 'roll')
  for (const p of peers) p.leave()
  assert.equal(room.timer, null)
})

test('off-grid pings, blocked sockets and avatar changes do not shift renewal or steal a frame', async (t) => {
  const { join, to, calls } = await fixture(t)
  const a = join(1, (s) => ({ ...s, player: { ...s.player, avatar: 5 } }))
  for (const time of [1387, 6950, 12999, 20104, 29998]) {
    await to(time)
    const due = time + 50 - (time % 50)
    const total = a.frames.length
    a.act('ping')
    await to(due - 1)
    assert.equal(a.frames.length, total)
    await to(due)
    assert.equal(a.frames.at(-1).time, due)
  }
  assert.deepEqual(calls, [[30000, 1]])
  await to(30050)
  assert.equal(a.frames.at(-1).players[0].avatar, 5)
  assert.equal(a.frames.at(-1).time, 30050)
  await to(37601)
  a.bufferedAmount = 70000
  a.act('ping')
  await to(39000)
  assert.equal(a.frames.at(-1).time, 30050)
  a.bufferedAmount = 0
  await to(39050)
  assert.equal(a.frames.at(-1).time, 39050)
  a.leave()
})

test('an accepted first input just before the lease boundary gets an immediate board update, even while hidden', async (t) => {
  const { room, join, to, calls } = await fixture(t)
  const a = join(1),
    b = join(2)
  await to(29999)
  a.act({ type: 'start', step: room.state.step })
  await to(30000)
  assert.equal(a.frames.at(-1).state.phase, 'roll')
  assert.equal(a.frames.at(-1).time, 30000)
  const start = room.state.time
  assert.equal(b.frames.at(-1).state.phase, 'roll')
  a.act({ type: 'hidden' })
  b.act({ type: 'hidden' })
  const total = a.frames.length
  await to(32100)
  assert.ok(room.state.time < start)
  assert.equal(a.frames.length, total)
  b.act('ping')
  await to(32150)
  assert.equal(b.frames.at(-1).time, 32150)
  assert.equal(b.frames.at(-1).state.step, room.state.step)
  assert.deepEqual(calls, [
    [30000, 1],
    [30000, 2],
  ])
  a.leave()
  b.leave()
})

for (const [label, expiry, code, renew] of [
  ['revoked session', 30000, 4005, () => null],
  ['stalled renewal', 40000, 4006, () => new Promise(() => {})],
  ['unresponsive socket', 71000, 4004],
  ['idle limit with pings', 300000, 4007],
]) {
  test(label + ' still closes on its original check', async (t) => {
    const { room, join, to } = await fixture(t)
    const peer = join(1, renew)
    if (code === 4007)
      for (let at = 27613; at < expiry; at += 30000) {
        await to(at)
        peer.act('ping')
      }
    await to(expiry - 1)
    assert.equal(peer.readyState, 1)
    await to(expiry)
    assert.equal(peer.code, code)
    assert.equal(room.timer, null)
  })
}

test('leaving before the queued wakeup cannot restart an empty room', async (t) => {
  const { room, join, to, counters } = await fixture(t)
  const peer = join(1)
  await to(3037)
  peer.act('ping')
  peer.leave()
  const n = counters()
  await to(40000)
  assert.equal(counters(), n)
  assert.equal(room.timer, null)
})
