import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { Room } from '../server/room.js'

class Peer extends EventTarget {
  readyState = 1
  bufferedAmount = 0
  frames = []
  send(data) {
    this.frames.push(JSON.parse(data))
  }
  act(value) {
    this.dispatchEvent(
      new MessageEvent('message', {
        data: typeof value === 'string' ? value : JSON.stringify(value),
      }),
    )
  }
  close(code) {
    this.readyState = 2
    this.code = code
  }
  finish() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

async function table(t, game) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const empty = t.mock.fn()
  const save = t.mock.fn(async () => {})
  const room = await Room.open(save, { game, community: 1, room: 3 }, empty)
  t.after(() => clearInterval(room.timer))
  const join = (alias) => {
    const p = new Peer()
    const seat = { player: { alias, avatar: 2 }, best: 0 }
    p.release = t.mock.fn()
    room.connect(p, seat, async () => seat, p.release)
    clearInterval(room.timer)
    return p
  }
  const tick = (steps = 1) => {
    for (let i = 0; i < steps; i++) {
      t.mock.timers.tick(50)
      room.step()
    }
  }
  return { room, join, tick, empty, save }
}

const game = 'party'
test(game + ' resets a vacated round when a new connection beats the last close event', async (t) => {
  const { room, join, tick, empty } = await table(t, game)
  const a = join(0)
  const old = room.state
  const timer = room.timer
  a.act({ type: 'start', step: room.state.step })
  tick(8)
  a.close()
  const b = join(1)
  assert.notEqual(room.state, old)
  assert.equal(room.timer, timer)
  assert.equal(empty.mock.callCount(), 0)
  assert.equal(a.release.mock.callCount(), 1)
  assert.ok(!room.started && !room.dirty)
  const { state, players } = b.frames[0]
  assert.deepEqual(
    players.map((p) => p.alias),
    [1],
  )
  assert.equal(state.phase, 'ready')
  a.finish()
  tick(20)
  assert.equal(a.release.mock.callCount(), 1)
  assert.equal(b.frames.length, 1)
  assert.equal(room.members.size, 1)
  b.finish()
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})

test(game + ' keeps the current match if a teammate remains during a reconnect', async (t) => {
  const { room, join, tick, empty } = await table(t, game)
  const a = join(0)
  const b = join(1)
  tick()
  a.act({ type: 'start', step: room.state.step })
  assert.equal(room.members.get(0).input, Date.now())
  tick(8)
  const old = room.state
  a.close()
  const back = join(0)
  a.finish()
  assert.equal(room.state, old)
  assert.equal(room.members.get(0).socket, back)
  assert.equal(room.members.get(1).socket, b)
  assert.equal(room.members.size, 2)
  assert.equal(empty.mock.callCount(), 0)
  assert.notEqual(back.frames[0].state.phase, 'ready')
  assert.equal(a.release.mock.callCount(), 1)
  back.finish()
  b.finish()
  assert.equal(empty.mock.callCount(), 1)
})

test(game + ' stale input cannot start an idle room or extend its five-minute lease', async (t) => {
  const { room, join, tick, empty, save } = await table(t, game)
  const p = join(0)
  const entered = room.members.get(0).input
  for (let i = 0; i < 10; i++) {
    tick(599)
    p.act('ping')
    p.act({ type: 'start', step: room.state.step - 1 })
    assert.equal(room.members.get(0).input, entered)
    assert.ok(!room.started)
    tick()
  }
  assert.equal(p.code, 4007)
  assert.equal(p.frames.length, 10)
  assert.equal(save.mock.callCount(), 0)
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
  assert.equal(p.release.mock.callCount(), 1)
})

test('when all previous sockets are closing, only the first new player gets a fresh board', async (t) => {
  const { room, join, tick, empty } = await table(t, 'party')
  const old = Array.from({ length: 6 }, (_, i) => join(i))
  old[0].act({ type: 'start', step: room.state.step })
  tick()
  for (const p of old) p.close()
  const a = join(7)
  a.act({ type: 'start', step: room.state.step })
  tick()
  const b = join(8)
  for (const p of old) p.finish()
  assert.ok(old.every((p) => p.release.mock.callCount() === 1))
  assert.equal(b.frames[0].state.phase, 'roll')
  assert.deepEqual(
    b.frames[0].players.map((p) => p.alias),
    [7, 8],
  )
  assert.equal(room.members.size, 2)
  assert.equal(empty.mock.callCount(), 0)
})

test('one maintenance check reports only its final roster while saving and releasing each expired seat', async (t) => {
  const { room, join, tick, save, empty } = await table(t, 'party')
  const peers = Array.from({ length: 6 }, (_, i) => join(i))
  for (const client of room.members.values()) client.best = 1500
  const counts = [],
    renewed = []
  room.report = (_community, _game, _room, count) => counts.push(count)
  t.mock.timers.tick(299_950)
  room.frame = 5999
  for (const [alias, p] of peers.entries()) {
    p.frames.length = 0
    if (alias !== 3) p.act('ping')
    const client = room.members.get(alias)
    client.revalidate = () => {
      renewed.push(alias)
      return { player: client.player, best: 0 }
    }
  }
  for (const id of [1, 5]) room.members.get(id).input = Date.now()
  peers[5].act({ type: 'hidden' })
  tick()
  await turn()
  assert.deepEqual(counts, [2])
  assert.deepEqual(renewed, [1, 5])
  assert.deepEqual(
    peers.map((p) => p.code),
    [4007, undefined, 4007, 4004, 4007, undefined],
  )
  assert.deepEqual(
    peers.map((p) => p.frames.length),
    [0, 1, 0, 0, 0, 1],
  )
  for (const id of [1, 5])
    assert.deepEqual(
      peers[id].frames[0].players.map((p) => p.alias),
      [1, 5],
    )
  assert.deepEqual(
    save.mock.calls.map(({ arguments: args }) => args[3]),
    Array(6).fill(1500),
  )
  assert.equal(empty.mock.callCount(), 0)
  // On the next maintenance check both remaining players expire together.
  for (const id of [1, 5]) room.members.get(id).input = Date.now() - 300_000
  tick(20)
  await turn()
  assert.deepEqual(counts, [2, 0])
  assert.ok(peers.every((p) => p.release.mock.callCount() === 1))
  assert.equal(save.mock.callCount(), 6)
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})
