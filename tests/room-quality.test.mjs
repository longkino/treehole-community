import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { Room } from '../server/room.js'
import * as party from '../src/games/party/logic.js'
import { gameConnection } from '../src/gameConnection.ts'

const background = JSON.stringify({ type: 'hidden' })
const seat = (alias, best = 0) => ({ player: { alias, avatar: 2 }, best })
class Peer extends EventTarget {
  readyState = 1
  bufferedAmount = 0
  packets = []
  send(raw) {
    this.packets.push(JSON.parse(raw))
  }
  message(data) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
  close(code) {
    // Peer may not acknowledge a disconnect until after its replacement joins.
    this.code = code
    this.readyState = 2
  }
  acknowledge() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}
function roomFixture(t, save = async () => {}) {
  const empty = t.mock.fn()
  const room = new Room(save, { game: 'party', community: 1 }, party, empty)
  t.after(() => clearInterval(room.timer))
  function join(alias, check = async () => seat(alias)) {
    const peer = new Peer()
    room.connect(peer, seat(alias), check)
    return peer
  }
  return { room, empty, join }
}

test('a closing last seat can return immediately without losing the room registry entry', (t) => {
  const { room, join, empty } = roomFixture(t)
  const first = join(1)
  first.close()
  const next = join(1)
  assert.equal(next.packets.length, 1)
  assert.equal(empty.mock.callCount(), 0)
  first.acknowledge()
  assert.equal(room.members.get(1).socket, next)
  assert.equal(join(1).code, 4002)
  next.acknowledge()
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})

test('idle ping refreshes one board, stalled transport cannot block others, bad send releases its seat', async (t) => {
  const { room, join } = roomFixture(t)
  const a = join(1)
  const b = join(2)
  const initial = a.packets.length
  room.step()
  assert.equal(a.packets.length, initial)
  a.message('ping')
  room.step()
  assert.equal(a.packets.length, initial + 1)
  assert.equal(b.packets.length, 1)
  a.bufferedAmount = 100000
  b.message(JSON.stringify({ type: 'start', step: room.state.step }))
  room.step()
  assert.equal(a.packets.at(-1).state.phase, 'ready')
  assert.equal(b.packets.at(-1).state.phase, 'roll')
  a.bufferedAmount = 0
  room.step()
  assert.equal(a.packets.at(-1).state.step, b.packets.at(-1).state.step)
  a.send = () => {
    throw new Error('transport lost')
  }
  b.message(JSON.stringify({ type: 'roll', step: room.state.step }))
  room.step()
  await nextTurn()
  assert.equal(a.code, 4006)
  assert.equal(b.packets.at(-1).players.length, 1)
  assert.equal(b.packets.at(-1).state.phase, 'pick')
})

test('expired sessions and stalled connections free seats without waiting for close events', async (t) => {
  const { room, join, empty } = roomFixture(t)
  const expired = join(1, async () => null)
  const stale = join(2)
  const other = join(3, async () => seat(3, 1234))
  room.members.get(2).last -= 71000
  room.frame = 599
  room.step()
  await nextTurn()
  assert.equal(expired.code, 4005)
  assert.equal(stale.code, 4004)
  assert.equal(room.members.size, 1)
  room.step()
  assert.equal(other.packets.at(-1).best, 1234)
  for (let i = 0; i < 151; i++) other.message('ping')
  assert.equal(other.code, 4003)
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})

test('a delayed session check cannot close a new socket for the same player', async (t) => {
  const { room, join } = roomFixture(t)
  const check = Promise.withResolvers()
  const initial = join(1, () => check.promise)
  join(2)
  room.frame = 599
  room.step()
  initial.acknowledge()
  const returned = join(1)
  check.resolve(null)
  await nextTurn()
  assert.equal(returned.readyState, 1)
  assert.equal(room.members.get(1).socket, returned)
})

test('final score survives a transient failure during a pending write and never drops a new high', async (t) => {
  const calls = []
  const pending = Promise.withResolvers()
  const { room, join } = roomFixture(t, async (...args) => {
    calls.push(args)
    if (calls.length === 1) return pending.promise
    if (calls.length === 2) throw new Error('transient storage error')
  })
  const a = join(1)
  room.members.get(1).best = 100
  room.frame = 19
  room.step()
  room.members.get(1).best = 225
  a.acknowledge()
  assert.equal(calls.length, 1)
  pending.resolve()
  await nextTurn()
  assert.deepEqual(
    calls,
    [100, 225, 225].map((score) => [1, 1, 'party', score]),
  )
})

function connect(t) {
  const opened = [],
    frames = [],
    attempts = [],
    errors = []
  const native = globalThis.WebSocket
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1000000 })
  globalThis.WebSocket = class {
    readyState = 1
    sent = []
    constructor() {
      opened.push(this)
    }
    frame(alias = 1) {
      this.onmessage({ data: JSON.stringify({ players: [seat(alias).player], best: 0, state: {} }) })
    }
    close(code = 1000) {
      this.readyState = 3
      this.onclose({ code, reason: '' })
    }
    send(data) {
      this.sent.push(data)
    }
  }
  t.after(() => {
    globalThis.WebSocket = native
  })
  const game = gameConnection(
    new URL('ws://localhost/'),
    1,
    (p) => frames.push(p),
    (n) => attempts.push(n),
    (s) => errors.push(s),
  )
  t.after(game.close)
  return { opened, frames, attempts, errors, game, tick: (ms) => t.mock.timers.tick(ms) }
}

test('transient transport loss rejoins once, ignores late frames and cancels pending work on room change', (t) => {
  const { opened, frames, attempts, game, tick } = connect(t)
  opened[0].frame()
  tick(15000)
  assert.deepEqual(opened[0].sent, [])
  tick(15000)
  assert.deepEqual(opened[0].sent, ['ping'])
  opened[0].close(1006)
  tick(800)
  assert.deepEqual(attempts, [1])
  opened[0].frame()
  opened[1].frame()
  game.send({ type: 'roll', step: 2 })
  assert.deepEqual(opened[1].sent, ['{"type":"roll","step":2}'])
  assert.equal(frames.length, 2)
  opened[1].close(1012)
  game.close()
  tick(60000)
  assert.equal(opened.length, 2)
  assert.deepEqual(attempts, [1, 2])
})

test('a genuinely duplicate tab stays manual', (t) => {
  const { opened, attempts, errors, tick } = connect(t)
  opened[0].close(4002)
  tick(60000)
  assert.equal(opened.length, 1)
  assert.deepEqual(attempts, [])
  assert.equal(errors.length, 1)
})

test('a connection that never gets a first frame retries at most three times', (t) => {
  const { opened, attempts, errors, tick } = connect(t)
  tick(15000)
  tick(800)
  opened[1].close(1006)
  tick(1800)
  opened[2].close(4002)
  tick(4000)
  opened[3].close(1006)
  tick(60000)
  assert.equal(opened.length, 4)
  assert.deepEqual(attempts, [1, 2, 3])
  assert.equal(errors.length, 1)
})

test('a different signed-in account cannot take over the previous game view', (t) => {
  const { opened, frames, errors, tick } = connect(t)
  opened[0].frame(2)
  tick(60000)
  assert.equal(opened.length, 1)
  assert.equal(frames.length, 0)
  assert.match(errors[0], /账号已切换/)
})

test('idle players leave after five minutes even with pings, invalid messages or unrelated actions', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { room, join, empty } = roomFixture(t)
  const idle = join(1)
  const active = join(2)
  for (let i = 1; i <= 10; i++) {
    t.mock.timers.tick(30_000)
    idle.message('ping')
    idle.message('invalid json')
    idle.message('null')
    idle.message('{"type":"roll"}')
    idle.message('{"type":"restart"}')
    active.message('ping')
    if (i === 9) active.message(JSON.stringify({ type: 'start', step: room.state.step }))
    room.frame = 19
    room.step()
  }
  assert.equal(idle.code, 4007)
  assert.equal(room.members.size, 1)
  assert.equal(active.readyState, 1)
  assert.equal(active.packets.at(-1).state.phase, 'roll')
  active.acknowledge()
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})

test('duplicate pings do not force frames, touch bursts recover and excessive messages release a seat', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { room, join, empty } = roomFixture(t)
  const peer = join(1)
  for (let i = 0; i < 30; i++) {
    peer.message('ping')
    room.step()
  }
  assert.equal(peer.packets.length, 2)
  for (let i = 0; i < 150; i++) {
    t.mock.timers.tick(34)
    peer.message('{"type":"ignored"}')
  }
  assert.equal(peer.readyState, 1)
  for (let i = 0; i < 90; i++) peer.message('ping')
  assert.equal(peer.code, 4003)
  assert.equal(empty.mock.callCount(), 1)
  assert.equal(room.timer, null)
})

test('repeated one-frame failures cannot reset the retry budget and manual limits never loop', (t) => {
  const { opened, attempts, errors, tick } = connect(t)
  for (const delay of [800, 1800, 4000, 50000]) {
    const ws = opened.at(-1)
    ws.frame()
    ws.close(1006)
    tick(delay)
  }
  assert.equal(opened.length, 4)
  assert.deepEqual(attempts, [1, 2, 3])
  assert.equal(errors.length, 1)
})

for (const code of [4003, 4007, 4008])
  test('manual close ' + code + ' never opens another socket', (t) => {
    const { opened, errors, tick } = connect(t)
    opened[0].close(code)
    tick(60_000)
    assert.equal(opened.length, 1)
    assert.equal(errors.length, 1)
  })

test('offline waits preserve the bounded reconnect budget, picker and close state', (t) => {
  const network = Object.assign(new EventTarget(), { navigator: { onLine: false } })
  globalThis.document = Object.assign(new EventTarget(), { hidden: false, defaultView: network })
  t.after(() => delete globalThis.document)
  const online = (value) => {
    network.navigator.onLine = value
    network.dispatchEvent(new Event(value ? 'online' : 'offline'))
  }
  const { opened, errors, tick, game, attempts } = connect(t)
  tick(60_000)
  assert.equal(opened.length, 0)
  online(true)
  online(true)
  assert.equal(opened.length, 1)
  opened[0].frame()
  online(false)
  opened[0].close(1006)
  tick(799)
  online(true)
  assert.equal(opened.length, 1)
  online(false)
  tick(60_000)
  assert.equal(opened.length, 1)
  game.holdRetry(true)
  online(true)
  assert.equal(opened.length, 1)
  game.holdRetry(false)
  assert.equal(opened.length, 2)
  for (const ws of [1, 2, 3]) {
    opened[ws].close(1006)
    tick(5000)
  }
  online(false)
  online(true)
  assert.deepEqual(attempts, [1, 2, 3])
  assert.equal(errors.length, 1)
  assert.equal(opened.length, 4)
})

test('background tabs defer reconnects, resume briefly and pause after a minute', (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  globalThis.document = page
  t.after(() => {
    delete globalThis.document
  })
  const { opened, errors, tick } = connect(t)
  const hide = (hidden) => {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  opened[0].frame()
  hide(true)
  opened[0].close(1006)
  tick(30_000)
  assert.equal(opened.length, 1)
  hide(false)
  assert.equal(opened.length, 2)
  opened[1].frame()
  hide(true)
  tick(60_000)
  hide(false)
  assert.equal(opened.length, 2)
  assert.equal(opened[1].readyState, 3)
  assert.deepEqual(opened[1].sent, [background])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /后台/)
})

test('active traffic avoids redundant heartbeats, stable sessions recover their retry budget', (t) => {
  const { opened, attempts, tick, game } = connect(t)
  opened[0].close(1006)
  tick(800)
  const socket = opened[1]
  socket.frame()
  for (let i = 0; i < 4; i++) {
    game.send({ type: 'roll', step: i })
    socket.frame()
    tick(10_000)
  }
  assert.equal(socket.sent.includes('ping'), false)
  socket.close(1006)
  assert.deepEqual(attempts, [1, 1])
})

test('a brief tab switch probes the existing transport instead of reopening an idle room', (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  globalThis.document = page
  t.after(() => {
    delete globalThis.document
  })
  const { opened, attempts, tick } = connect(t)
  opened[0].frame()
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  tick(59_000)
  assert.deepEqual(opened[0].sent, [background])
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  tick(1_000)
  assert.deepEqual(opened[0].sent, [background, 'ping'])
  opened[0].frame()
  assert.deepEqual(attempts, [])
})

test('no snapshots between countdown updates, no hidden frames, and immediate catch-up on resume', (t) => {
  const { room, join } = roomFixture(t)
  const a = join(1),
    b = join(2)
  const snapshot = t.mock.fn(party.snapshot)
  room.logic = { ...party, snapshot }
  a.message(JSON.stringify({ type: 'start', step: room.state.step }))
  room.step()
  const initial = a.packets.length
  assert.equal(snapshot.mock.callCount(), 1)
  a.message(background)
  for (let i = 0; i < 42; i++) room.step()
  assert.equal(a.packets.length, initial)
  assert.ok(b.packets.length >= 3 && b.packets.length <= 5)
  b.message(background)
  const calls = snapshot.mock.callCount()
  for (let i = 0; i < 22; i++) room.step()
  assert.equal(snapshot.mock.callCount(), calls)
  for (let i = 0; i < 2; i++) {
    a.message('ping')
    room.step()
    assert.equal(a.packets.at(-1).state.step, room.state.step)
    a.message(background)
    for (let j = 0; j < 21; j++) room.step()
  }
  assert.equal(a.packets.length, initial + 2)
  const c = join(3)
  assert.equal(b.packets.at(-1).players.length, 3)
  c.acknowledge()
  assert.equal(a.packets.at(-1).players.length, 2)
})

test('six staggered pings in a quiet turn acknowledge their own seats without sending 36 frames', (t) => {
  const { room, join } = roomFixture(t)
  const peers = Array.from({ length: 6 }, (_, index) => join(index + 1))
  peers[0].message(JSON.stringify({ type: 'start', step: room.state.step }))
  room.step()
  const initial = peers.map((peer) => peer.packets.length)
  for (const peer of peers) {
    peer.message('ping')
    room.step()
    assert.equal(peer.packets.at(-1).state.time, room.state.time)
  }
  assert.deepEqual(
    peers.map((peer, i) => peer.packets.length - initial[i]),
    [1, 1, 1, 1, 1, 1],
  )
  const second = Math.ceil(room.state.time)
  for (let i = 0; i < 21 && second === Math.ceil(room.state.time); i++) room.step()
  assert.deepEqual(
    peers.map((peer, i) => peer.packets.length - initial[i]),
    [2, 2, 2, 2, 2, 2],
  )
})

test('hidden seat receives a final frame after backpressure and stale requests cannot restart a game', (t) => {
  const { room, join } = roomFixture(t)
  const a = join(1)
  join(2)
  a.message(JSON.stringify({ type: 'start', step: room.state.step }))
  room.step()
  a.message(background)
  const baseline = a.packets.length
  const before = room.members.get(1).input
  a.bufferedAmount = 80000
  room.state.phase = 'done'
  room.dirty = true
  room.step()
  assert.equal(a.packets.length, baseline)
  a.bufferedAmount = 0
  room.step()
  assert.equal(a.packets.at(-1).state.phase, 'done')
  for (let i = 0; i < 35; i++) {
    a.message(JSON.stringify({ type: 'restart', step: room.state.step - 1 }))
    room.step()
  }
  assert.equal(room.members.get(1).input, before)
  assert.equal(a.packets.length, baseline + 1)
  assert.ok(!room.started)
})

test('browsing rooms keeps live play, defers retries and resumes only after the original delay', (t) => {
  const { opened, game, tick, attempts } = connect(t)
  opened[0].frame()
  game.holdRetry(true)
  tick(2000)
  assert.equal(opened[0].readyState, 1)
  opened[0].close(1006)
  tick(1000)
  assert.equal(opened.length, 1)
  game.holdRetry(false)
  game.holdRetry(false)
  assert.equal(opened.length, 2)
  opened[1].close(1006)
  game.holdRetry(true)
  tick(1100)
  game.holdRetry(false)
  assert.equal(opened.length, 2)
  tick(700)
  assert.equal(opened.length, 3)
  opened[2].close(1006)
  game.holdRetry(true)
  tick(4000)
  game.close()
  game.holdRetry(false)
  tick(60000)
  assert.equal(opened.length, 3)
  assert.deepEqual(attempts, [1, 2, 3])
})

test('visibility sends one hint per live socket and resumes before the normal heartbeat', (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  globalThis.document = page
  t.after(() => {
    delete globalThis.document
  })
  const { opened, tick, game, errors } = connect(t)
  const ws = opened[0]
  const show = (hidden) => {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  ws.readyState = 0
  show(true)
  assert.deepEqual(ws.sent, [])
  ws.readyState = 1
  ws.frame()
  show(true)
  ws.frame()
  assert.deepEqual(ws.sent, [background])
  show(false)
  show(false)
  assert.deepEqual(ws.sent, [background, 'ping'])
  show(true)
  tick(35000)
  show(true)
  tick(25000)
  assert.deepEqual(ws.sent, [background, 'ping', background])
  assert.equal(errors.length, 1)
  assert.equal(ws.readyState, 3)
  show(false)
  game.close()
  assert.equal(opened.length, 1)
})

test('visibility hints never extend player activity, bypass limits, or delay revocation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { room, join } = roomFixture(t)
  const idle = join(1),
    revoked = join(2, async () => null),
    spam = join(3),
    active = join(4)
  const frames = active.packets.length
  const snapshot = t.mock.fn(party.snapshot)
  room.logic = { ...party, snapshot }
  for (let i = 0; i < 10; i++) {
    active.message(background)
    active.message('ping')
    room.step()
  }
  assert.equal(active.packets.length, frames + 1)
  assert.equal(snapshot.mock.callCount(), 1)
  for (let i = 0; i < 81; i++) spam.message(background)
  assert.equal(spam.code, 4003)
  t.mock.timers.tick(300_000)
  idle.message(background)
  revoked.message(background)
  room.members.get(2).input = Date.now()
  room.frame = 599
  room.step()
  await nextTurn()
  assert.equal(idle.code, 4007)
  assert.equal(revoked.code, 4005)
})

test('lobby score refresh requires delivered gameplay, not heartbeats or a closed connection', (t) => {
  const { opened, game, tick } = connect(t)
  opened[0].frame()
  tick(15_000)
  tick(15_000)
  assert.deepEqual(opened[0].sent, ['ping'])
  assert.equal(game.played, false)
  opened[0].close(1006)
  game.send({ type: 'roll', step: 4 })
  assert.equal(game.played, false)
  tick(800)
  opened[1].frame()
  game.send({ type: 'roll', step: 4 })
  game.close()
  assert.equal(game.played, true)
})

test('the live minigame clock catches up on gestures even if its 50 ms timer is late', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { room, join } = roomFixture(t)
  const a = join(1)
  const b = join(2)
  const send = (ws, type, args = {}) => ws.message(JSON.stringify({ type, step: room.state.step, ...args }))
  send(a, 'start')
  room.state.bag = ['jump']
  for (const player of [a, b]) {
    send(player, 'roll')
    send(player, 'pick', { plane: 0 })
    for (let i = 0; i < 25; i++) room.runFrame()
  }
  assert.equal(room.state.phase, 'mini')
  const first = room.state.events[0].at - 0.3
  const passed = Math.round((2.8 + first) * 1000)
  t.mock.timers.tick(passed)
  send(a, 'play', { cmd: 'tap', seq: 1, t: first })
  assert.equal(room.state.runs.get(1).seq, 1)
  const frames = b.packets.length
  room.runFrame()
  assert.equal(b.packets.length, frames + 1)
  assert.ok(Math.abs(9 - room.state.time - first) < 1e-6)
  t.mock.timers.tick(11800 - passed)
  room.runFrame()
  assert.equal(room.state.phase, 'award')
  assert.equal(room.state.players[0].hits, 10)
  assert.equal(room.state.players[1].hits, 0)
})

test('a hidden island player resumes on the last wave without a stale lane or a second payout', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const { room, join } = roomFixture(t)
  const a = join(1)
  const b = join(2)
  const send = (ws, type, args = {}) => ws.message(JSON.stringify({ type, step: room.state.step, ...args }))
  send(a, 'start')
  room.state.bag = ['treasure']
  for (const player of [a, b]) {
    send(player, 'roll')
    send(player, 'pick', { plane: 0 })
    for (let i = 0; i < 25; i++) room.runFrame()
  }
  const start = Date.now()
  const at = (seconds) => {
    t.mock.timers.tick(start + Math.round((2.8 + seconds) * 1000) - Date.now())
    room.runFrame()
  }
  const tap = (peer, wave, seq, time) => {
    const lane = room.state.events[wave].coins.indexOf(20)
    send(peer, 'play', { cmd: 'tap', seq, t: time, x: (lane + 0.5) / 3 })
  }
  assert.equal(room.state.kind, 'treasure')
  at(0.8)
  tap(a, 0, 1, 0.55)
  at(1)
  const previous = a.packets.at(-1).state
  assert.equal(previous.run.seq, 1)
  a.message(background)
  const frames = a.packets.length
  for (const seconds of [2, 4.5, 6.85, 7]) at(seconds)
  assert.equal(a.packets.length, frames)
  assert.equal(b.packets.at(-1).state.players[0].hits, 20)
  a.message('ping')
  at(7.05)
  const resumed = a.packets.at(-1).state
  assert.equal(resumed.step, previous.step)
  assert.ok(Math.abs(resumed.time - 1.95) < 1e-6)
  assert.deepEqual(resumed.run.results, [20, -1, -1, 0])
  assert.equal(resumed.run.lanes[3], -1)
  tap(a, 0, 2, 0.55)
  assert.equal(room.state.runs.get(1).seq, 1)
  at(7.65)
  tap(a, 3, 2, 7.4)
  tap(b, 3, 1, 7.4)
  at(7.85)
  assert.equal(a.packets.at(-1).state.run.seq, 2)
  assert.equal(b.packets.at(-1).state.run.seq, 1)
  at(8.65)
  for (const peer of [a, b]) {
    const state = peer.packets.at(-1).state
    assert.equal(state.run.results[3], 10)
    assert.deepEqual(
      state.players.map((p) => p.hits),
      [30, 10],
    )
  }
  tap(a, 3, 3, 8.39)
  assert.equal(room.state.runs.get(1).seq, 2)
  at(9)
  assert.equal(room.state.phase, 'award')
  assert.deepEqual(
    room.state.players.map((p) => p.hits),
    [30, 10],
  )
})
