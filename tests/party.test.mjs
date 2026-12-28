import { RoundResolution } from '../src/games/party/resolution.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { DURATION, READY, modes, drawGame, course, newRun, play, settle } from '../src/games/party/minis.js'
import { create, join, leave, input, tick, score, snapshot } from '../src/games/party/logic.js'
import { cell, tile, starts, prices, flightPath, flightPosition } from '../src/games/party/route.js'

const pilot = (alias) => ({ alias, avatar: alias % 12 })
function send(s, alias, type, rest = {}) {
  return input(s, alias, { type, step: s.step, ...rest })
}
function race(count = 2, first = 0, settings = {}) {
  const s = create()
  for (let alias = 0; alias < count; alias++) assert.ok(join(s, pilot(alias)))
  assert.ok(send(s, first, 'start', settings))
  return s
}
function advance(s) {
  assert.ok(s.time > 0)
  assert.ok(tick(s, s.time))
}
function fly(s, alias, plane = 0) {
  assert.ok(send(s, alias, 'roll'))
  assert.ok(send(s, alias, 'pick', { plane }))
  advance(s)
}

test('flight party waits for a real member, accepts six seats, and an empty ready seat can be reused', () => {
  const s = create()
  assert.equal(tick(s, 1), false)
  assert.equal(send(s, 0, 'start'), false)
  for (const alias of [-1, null, '1', Infinity, 2.1]) assert.equal(join(s, pilot(alias)), false)
  for (let n = 0; n < 6; n++) assert.ok(join(s, pilot(n)))
  assert.equal(join(s, pilot(6)), false)
  assert.equal(join(s, pilot(0)), false)
  leave(s, 3)
  assert.ok(join(s, pilot(7)))
  assert.equal(s.players.find((p) => p.alias === 7).seat, 3)
  assert.ok(send(s, 7, 'start'))
  assert.equal(s.turn, 3)
  assert.equal(s.players.length, 6)
  assert.equal(tick(s, 0.05), false)
  assert.equal(tick(s, 0.95), true)
  assert.equal(s.time, 7)
})

test('the server owns dice, scores and all destinations, with one action per phase', (t) => {
  t.mock.method(Math, 'random', () => 0)
  const s = race(2, 1)
  const step = s.step
  assert.equal(send(s, 0, 'roll'), false)
  assert.equal(send(s, 1, 'roll', { step: step - 1 }), false)
  assert.equal(send(s, 1, 'pick', { plane: 0 }), false)
  assert.equal(send(s, 1, 'restart'), false)
  assert.ok(send(s, 1, 'roll', { die: 6, score: 999 }))
  assert.equal(s.die, 1)
  assert.equal(s.phase, 'pick')
  assert.equal(send(s, 1, 'roll'), false)
  assert.equal(send(s, 0, 'pick', { plane: 1 }), false)
  for (const plane of [undefined, '1', NaN, 1.2, [], 4, -1, null])
    assert.equal(send(s, 1, 'pick', { plane }), false)
  assert.equal(score(s, 1), 5)
  assert.equal(send(s, 1, 'pick', { plane: 1, step }), false)
  assert.ok(send(s, 1, 'pick', { plane: 1, to: 56 }))
  assert.equal(s.phase, 'fly')
  assert.equal(s.moves.length, 1)
  assert.equal(s.moves[0].plane, 1)
  assert.deepEqual(s.players[1].planes, [-1, 1, -1, -1])
  assert.equal(score(s, 1), 10)
  advance(s)
  assert.equal(s.turn, 0)
})

test('flight paths wrap, wind jumps are counted once, and safe runways protect occupants', (t) => {
  t.mock.method(Math, 'random', () => 0.2)
  const s = race(6, 5)
  assert.equal(cell(5, 21), 2)
  assert.equal(tile(cell(5, 27)), 'portal')
  assert.equal(tile(cell(5, 19)), 'gate')
  s.players[0].planes = [0, 20, -1, -1]
  s.players[1].planes = [39, 7, -1, -1]
  s.players[5].planes = [-1, 25, 17, 56]
  assert.ok(send(s, 5, 'roll'))
  assert.deepEqual(
    s.moves.map(({ plane, to, bonus, hit, tile }) => ({ plane, to, bonus, hit, tile })),
    [
      { plane: 0, to: 2, bonus: 0, hit: [], tile: 'coin' },
      { plane: 1, to: 39, bonus: 12, hit: [0, 1], tile: 'plain' },
      { plane: 2, to: 19, bonus: 0, hit: [], tile: 'gate' },
    ],
  )
  assert.deepEqual(s.moves[0].route, [0, 1, 2])
  assert.deepEqual(
    s.moves[1].route,
    Array.from({ length: 14 }, (_, i) => 26 + i),
  )
  assert.ok(send(s, 5, 'pick', { plane: 2 }))
  assert.deepEqual(s.players[0].planes, [0, 20, -1, -1])
  assert.deepEqual(s.players[1].planes, [39, 7, -1, -1])
  assert.equal(s.players[5].planes[2], 19)
})

test('disconnection cannot evade a bump or preserve an impacted shield', (t) => {
  t.mock.method(Math, 'random', () => 0.2)
  const s = race(3)
  s.players[1].planes = [41, 14, 41, -1]
  s.players[2].planes = [-1, 28, 28, 11]
  s.players[2].shield = true
  send(s, 0, 'roll')
  const step = s.step
  leave(s, 1)
  leave(s, 2)
  assert.equal(s.step, step)
  assert.deepEqual(s.moves[0].hit, [1])
  assert.deepEqual(s.moves[0].block, [2])
  assert.ok(send(s, 0, 'pick', { plane: 0 }))
  assert.equal(s.players[2].shield, false)
  assert.equal(score(s, 0), 5 + 10 + 40)
  assert.ok(join(s, { alias: 1, avatar: 7 }))
  assert.equal(s.players[1].avatar, 7)
  assert.deepEqual(s.players[1].planes, [-1, 14, -1, -1])
  assert.deepEqual(s.players[2].planes, [-1, 28, 28, 11])
  advance(s)
  assert.equal(s.turn, 1)
})

test('rejoining a pending decision retains the die and cannot restart or extend the timer', () => {
  const s = race()
  send(s, 0, 'roll')
  tick(s, 4.7)
  const { step, die, time } = s
  for (let i = 0; i < 3; i++) {
    assert.ok(leave(s, 0))
    assert.equal(send(s, 0, 'pick', { plane: 0 }), false)
    assert.ok(join(s, pilot(0)))
    assert.equal(s.step, step)
    assert.equal(s.time, time)
    assert.equal(s.die, die)
    assert.equal(send(s, 0, 'roll'), false)
  }
  assert.ok(send(s, 0, 'pick', { plane: 0 }))
})

test('a second human can take a robot seat but not earn its points, equipment or die bonus', (t) => {
  t.mock.method(Math, 'random', () => 0)
  const s = race(1)
  assert.ok(s.players[1].bot)
  assert.equal(send(s, -1, 'roll'), false)
  fly(s, 0)
  assert.equal(s.turn, 1)
  const bot = s.players[1]
  bot.shield = true
  bot.boost = 4
  advance(s)
  assert.equal(s.phase, 'pick')
  assert.equal(s.moves[0].to, 5)
  assert.ok(join(s, pilot(12)))
  assert.equal(s.players.length, 2)
  const next = s.players[1]
  assert.equal(next.alias, 12)
  assert.equal(next.score, 0)
  assert.equal(next.shield, false)
  assert.equal(next.boost, 0)
  assert.equal(s.moves[0].to, 1)
  assert.equal(s.time, 9)
  assert.ok(send(s, 12, 'pick', { plane: 1 }))
  advance(s)
  assert.equal(s.phase, 'mini')
})

test('mid-lap arrivals use an unscored safe checkpoint and receive a turn after the existing pilots', () => {
  const s = race()
  s.lap = 5
  s.players[0].planes = [17, 4, -1, -1]
  s.players[1].planes = [5, 8, -1, -1]
  assert.ok(join(s, pilot(10)))
  assert.deepEqual(s.players[2].planes, [13, -1, -1, -1])
  assert.equal(s.players[2].score, 0)
  assert.ok(tile(cell(2, s.players[2].planes[0])) === 'gate')
  assert.equal(s.turn, 0)
  fly(s, 0, 1)
  assert.equal(s.turn, 1)
  fly(s, 1)
  assert.equal(s.turn, 2)
  fly(s, 10)
  assert.equal(s.phase, 'mini')
})

const maxima = { treasure: 80, jump: 70, rings: 80, pop: 120, signal: 80, charge: 80 }

// Run a complete randomly generated course using real gestures and the room clock.
function gestures({ kind, events }) {
  return events
    .flatMap(({ at, x, y, bad, coins }) => {
      switch (kind) {
        case 'treasure':
          return [{ cmd: 'tap', t: at - 0.63, x: (coins.indexOf(20) + 0.5) / 3 }]
        case 'jump':
          return [{ cmd: 'tap', t: at - 0.35 }]
        case 'rings':
          return [{ cmd: 'move', t: at - 0.3, x }]
        case 'pop':
          return bad ? [] : [{ cmd: 'tap', t: at + 0.25, x, y }]
        case 'signal':
          return [{ cmd: 'tap', t: at + 0.05 }]
        case 'charge':
          return [
            { cmd: 'down', t: at + 0.2 },
            { cmd: 'up', t: at + 0.2 + x * 1.2 },
          ]
        default:
          assert.fail('unexpected game: ' + kind)
      }
    })
    .map((a, i) => ({ ...a, seq: i + 1 }))
}
function contest(kind, size = 2) {
  const s = race(size)
  s.bag = [kind]
  for (let i = 0; i < size; i++) fly(s, i)
  assert.equal(s.phase, 'mini')
  assert.equal(s.kind, kind)
  assert.equal(s.time, READY + DURATION)
  return s
}
function toTime(s, t) {
  const dt = t + s.time - DURATION
  if (dt > 0) tick(s, dt)
}

test('each shuffled cycle plays all six games with no repeats at cycle boundaries', () => {
  assert.deepEqual(new Set(modes), new Set(Object.keys(maxima)))
  const bag = []
  let last
  for (let i = 0; i < 100; i++) {
    const seen = new Set()
    for (let slot = 0; slot < modes.length; slot++) {
      const kind = drawGame(bag, last)
      assert.notEqual(kind, last)
      last = kind
      seen.add(kind)
    }
    assert.deepEqual(seen, new Set(modes))
    assert.equal(bag.length, 0)
  }
})

for (const kind of modes)
  test(kind + ' rewards skill, ignores forged scores and preserves progress through a reconnect', () => {
    const s = contest(kind)
    const before = score(s, 0)
    const coins = s.players[0].coins
    const beforeOther = score(s, 1)
    const actions = gestures(s)
    const first = actions[0]
    assert.equal(send(s, 0, 'play', first), false)
    assert.deepEqual(snapshot(s, 0).events, snapshot(s, 1).events)
    assert.equal(snapshot(s, 1).runs, undefined)
    assert.equal(snapshot(s, 1).bag, undefined)
    assert.equal(snapshot(s).run, undefined)
    assert.equal(snapshot(s, 1).players[0].run, undefined)
    for (const action of actions) {
      toTime(s, action.t)
      assert.equal(send(s, 0, 'play', { ...action, step: s.step - 1 }), false)
      assert.ok(send(s, 0, 'play', { ...action, alias: 1, points: 999999, score: 999999, place: 1 }))
      assert.equal(send(s, 0, 'play', action), false)
      if (action.seq === 1) {
        const own = snapshot(s, 0).run
        assert.equal(own.seq, 1)
        assert.equal(snapshot(s, 1).run.seq, 0)
        assert.ok(leave(s, 0))
        assert.equal(snapshot(s, 0).run, undefined)
        assert.ok(join(s, pilot(0)))
        assert.deepEqual(snapshot(s, 0).run, own)
        assert.equal(send(s, 0, 'play', action), false)
      }
    }
    assert.equal(score(s, 0), before)
    advance(s)
    assert.equal(s.phase, 'award')
    assert.equal(snapshot(s, 0).run, undefined)
    assert.equal(s.players[0].hits, maxima[kind])
    assert.equal(s.players[0].place, 1)
    assert.equal(s.players[0].boost, 4)
    assert.equal(s.players[0].shield, true)
    assert.equal(score(s, 0), before + 40)
    assert.equal(s.players[0].coins, coins + 4)
    assert.equal(s.players[1].boost, 0)
    assert.equal(s.players[1].place, 0)
    assert.equal(score(s, 1), beforeOther)
    assert.equal(send(s, 0, 'play', first), false)
    advance(s)
    assert.equal(s.phase, 'roll')
    assert.equal(s.players[0].hits, 0)
    send(s, 0, 'roll')
    for (const move of s.moves) {
      assert.equal(move.to, Math.min(56, Math.max(0, s.players[0].planes[move.plane]) + s.die + 4 + move.bonus))
    }
    send(s, 0, 'pick', { plane: 0 })
    assert.equal(s.players[0].boost, 0)
  })

test('six pilots can tie, but a replacement cannot inherit disconnected input or share a former reward', () => {
  const s = contest('rings', 6)
  const actions = gestures(s)
  for (const action of actions) {
    toTime(s, action.t)
    for (let i = 0; i < 6; i++) assert.ok(send(s, i, 'play', action))
  }
  assert.ok(leave(s, 3))
  assert.ok(join(s, pilot(8)))
  assert.equal(snapshot(s, 8).run.seq, 0)
  assert.equal(snapshot(s, 3).run, undefined)
  assert.equal(send(s, 3, 'play', actions.at(-1)), false)
  advance(s)
  for (const p of s.players) {
    const newcomer = p.alias === 8
    assert.equal(p.hits, newcomer ? 0 : 80)
    assert.equal(p.boost, newcomer ? 0 : 4)
    assert.equal(p.shield, !newcomer)
    assert.equal(p.place, newcomer ? 0 : 1)
  }
})

test('the server bounds input timestamps, sequence numbers and coordinates and caps regular refreshes', () => {
  const s = contest('rings')
  const first = gestures(s)[0]
  toTime(s, first.t)
  for (const t of [first.t - 0.5, first.t + 0.2, -1, DURATION, NaN, Infinity, '1', null])
    assert.equal(send(s, 0, 'play', { ...first, t }), false)
  for (const seq of [0, -1, 0.3, 1.2, '4', NaN, Infinity, 999999])
    assert.equal(send(s, 0, 'play', { ...first, seq }), false)
  for (const x of [NaN, 1.01, -0.01, '0', undefined, null])
    assert.equal(send(s, 0, 'play', { ...first, x }), false)
  assert.equal(send(s, 0, 'play', { ...first, cmd: 'tap' }), false)
  assert.equal(snapshot(s, 0).run.seq, 0)
  assert.ok(send(s, 0, 'play', first))
  let frames = 0
  for (let i = 1; i <= 20; i++) {
    if (tick(s, 0.05)) frames++
    assert.ok(send(s, 0, 'play', { cmd: 'move', seq: 1 + i, x: i % 2, t: DURATION - s.time }))
  }
  assert.equal(frames, 4)
})

test('two 125 ms network legs preserve early predicted controls in every game, including the last wave', () => {
  const eachWay = 0.125
  for (const kind of modes) {
    const s = contest(kind)
    // Use the same prediction and reconciliation rules as Controls. The
    // displayed timer starts at packet receipt, one network leg late.
    const predicted = snapshot(s, 0).run
    for (const action of gestures(s)) {
      const localAt = action.t + eachWay
      assert.ok(play(kind, s.events, predicted, action), kind + ' local prediction')
      toTime(s, localAt + eachWay)
      assert.ok(send(s, 0, 'play', action), kind + ' gesture ' + action.seq)
      assert.equal(snapshot(s, 0).run.seq, action.seq)
      assert.equal(snapshot(s, 1).run.seq, 0)
      assert.equal(send(s, 0, 'play', action), false)
    }
    assert.equal(s.phase, 'mini')
    advance(s)
    assert.equal(s.players[0].hits, maxima[kind], kind)
    assert.equal(s.players[1].hits, 0)
    assert.equal(s.players[0].boost, 4)
  }
})

test('island latency tolerance never reopens a reveal or accepts stale near-deadline switches', () => {
  const s = contest('treasure')
  const tap = (seq, t, lane) => send(s, 0, 'play', { cmd: 'tap', seq, t, x: (lane + 0.5) / 3 })
  let points = 0
  for (const [wave, { at, coins }] of s.events.entries()) {
    const next = wave * 2 + 1
    const richest = coins.indexOf(20)
    const other = coins.indexOf(8)
    toTime(s, at - 0.9)
    assert.equal(tap(next, at - 1.3, other), false)
    assert.equal(tap(next, at - 0.7, other), false)
    assert.ok(tap(next, at - 1.15, other))
    toTime(s, at - 0.3)
    assert.ok(tap(next + 1, at - 0.55, richest))
    toTime(s, at - 0.1)
    assert.equal(tap(next + 2, at - 0.35, other), false)
    toTime(s, at + 0.08)
    assert.equal(tap(next + 2, at - 0.17, other), false)
    assert.equal(tap(next + 2, at, other), false)
    assert.equal(tap(next + 2, at + 0.02, other), false)
    assert.equal(snapshot(s, 0).run.lanes[wave], richest)
    toTime(s, at + 0.21)
    assert.equal(tap(next + 2, at - 0.01, other), false)
    points += 20
    const own = snapshot(s, 0).run
    assert.equal(own.results[wave], 20)
    assert.equal(own.points, points)
    assert.equal(own.seq, next + 1)
  }
  toTime(s, DURATION - 0.02)
  assert.equal(tap(9, DURATION, 1), false)
  advance(s)
  assert.equal(s.players[0].hits, 80)
})

test('clouds must be jumped at the right time and a late steering input cannot repair a missed ring', () => {
  const events = [{ at: 1, x: 0.2 }]
  for (const [t, points] of [
    [0.349, 0],
    [0.35, 10],
    [0.91, 10],
    [0.911, 0],
  ]) {
    const run = newRun(1)
    assert.ok(play('jump', events, run, { cmd: 'tap', t, seq: 1 }))
    assert.equal(play('jump', events, run, { cmd: 'tap', t: t + 0.3, seq: 2 }), false)
    settle('jump', events, run, 1)
    assert.equal(run.points, points)
  }
  const run = newRun(1)
  assert.ok(play('rings', events, run, { cmd: 'move', x: 0.2, t: 1.05, seq: 1 }))
  assert.equal(run.results[0], -1)
  assert.equal(run.points, 0)
  // The shared geometry uses normalized coordinates. Decimal rounding at a
  // ring edge or the end of a jump should not invalidate a precisely timed move.
  const edge = newRun(1)
  assert.ok(play('rings', events, edge, { cmd: 'move', x: 0.34, t: 0.92, seq: 1 }))
  settle('rings', events, edge, 1)
  assert.equal(edge.points, 10)
  const twoJumps = newRun(1)
  assert.ok(play('jump', events, twoJumps, { cmd: 'tap', seq: 1, t: 0.56 }))
  assert.ok(play('jump', events, twoJumps, { cmd: 'tap', seq: 2, t: 1.3 }))
  assert.equal(twoJumps.points, 10)
})

test('treasure and urchins score once each, with no penalty from a missed tap or expired bubble', () => {
  const events = course('pop')
  const run = newRun(events.length)
  const tap = (i, dt, seq) =>
    play('pop', events, run, { cmd: 'tap', seq, x: events[i].x, y: events[i].y, t: events[i].at + dt })
  assert.equal(tap(0, -0.02, 1), false)
  assert.ok(tap(0, 0.1, 1))
  assert.equal(run.points, 10)
  assert.equal(tap(0, 0.3, 2), false)
  assert.ok(tap(1, 0.1, 2))
  assert.equal(run.points, 0)
  assert.equal(tap(2, 1.2, 3), false)
})

test('a false start forfeits only the current signal, late taps are ignored, and faster reflexes score more', () => {
  const events = course('signal')
  const run = newRun(4)
  const tap = (seq, i, offset) => play('signal', events, run, { cmd: 'tap', seq, t: events[i].at + offset })
  assert.ok(tap(1, 0, -0.1))
  assert.equal(tap(2, 0, 0.1), false)
  assert.equal(run.points, 0)
  assert.equal(tap(2, 1, 0.8), false)
  assert.ok(tap(2, 2, 0.11))
  const early = run.points
  assert.ok(tap(3, 3, 0.61))
  assert.ok(early > run.points - early && run.points > early)
})

test('rocket holds must start and end in one launch and cannot be charged more than once', () => {
  const events = course('charge')
  const run = newRun(4)
  const act = (cmd, t, seq) => play('charge', events, run, { cmd, t, seq })
  assert.equal(act('up', 0.1, 1), false)
  assert.ok(act('down', 0.2, 1))
  assert.equal(act('down', 0.3, 2), false)
  assert.ok(act('up', 0.31, 2))
  assert.equal(run.points, 0)
  assert.equal(act('down', 1.1, 3), false)
  assert.ok(act('down', 2.3, 3))
  assert.equal(act('up', 4.55, 4), false)
  assert.ok(act('down', 4.6, 4))
  assert.ok(act('up', 4.6 + events[2].x * 1.2, 5))
  assert.equal(run.points, 20)
  assert.deepEqual(run.results, [-1, -1, 1, 0])
})

test('four landings end the match, capture the real winner through seat turnover, and allow a clean rematch', () => {
  const s = race(6)
  s.players[0].planes = [56, 55, 56, 56]
  const firstStep = s.step
  send(s, 0, 'roll')
  assert.equal(s.moves.length, 1)
  assert.equal(send(s, 0, 'pick', { plane: 0 }), false)
  assert.ok(send(s, 0, 'pick', { plane: 1 }))
  assert.equal(score(s, 0), 310)
  assert.equal(snapshot(s, 1).landing, undefined)
  leave(s, 0)
  join(s, pilot(9))
  assert.equal(score(s, 9), 0)
  advance(s)
  assert.equal(s.phase, 'done')
  assert.equal(s.champion.alias, 0)
  assert.equal(s.champion.score, 310)
  assert.deepEqual(s.champion.standings[0], {
    alias: 0,
    seat: 0,
    bot: false,
    score: 310,
    arrived: 4,
    distance: 224,
  })
  assert.equal(s.champion.standings.length, 6)
  assert.ok(!s.champion.standings.some((p) => p.alias === 9))
  assert.equal(s.winner, 0)
  assert.equal(s.players[0].alias, 9)
  assert.equal(tick(s, 10), false)
  assert.equal(send(s, 9, 'start'), false)
  assert.ok(send(s, 9, 'restart'))
  assert.equal(s.phase, 'roll')
  assert.equal(s.turn, 0)
  assert.equal(s.champion, null)
  assert.equal(s.winner, -1)
  assert.equal(send(s, 9, 'roll', { step: firstStep }), false)
  for (const p of s.players) {
    assert.equal(p.score, 0)
    assert.deepEqual(p.planes, [-1, -1, -1, -1])
  }
})

test('late join after a solo loss does not put a new human on the podium', () => {
  const s = race(1)
  fly(s, 0)
  s.players[1].planes = [56, 55, 56, 56]
  advance(s)
  advance(s)
  assert.equal(s.phase, 'fly')
  advance(s)
  assert.equal(s.champion.bot, true)
  assert.ok(join(s, pilot(2)))
  assert.equal(s.champion.alias, -1)
  assert.notEqual(s.players.find((p) => p.alias === 2).seat, s.winner)
  send(s, 2, 'restart')
  assert.equal(s.players.length, 2)
  assert.ok(s.players.every((p) => p.online && !p.bot))
})

test('the twelfth lap is decisive, preferring remaining progress, then score', (t) => {
  t.mock.method(Math, 'random', () => 0)
  const s = race()
  s.lap = 12
  s.players[0].planes = [20, -1, -1, -1]
  s.players[1].planes = [2, 10, -1, -1]
  s.players[1].score = 200
  fly(s, 0, 1)
  fly(s, 1, 1)
  assert.equal(s.phase, 'mini')
  advance(s)
  advance(s)
  assert.equal(s.phase, 'done')
  assert.equal(s.winner, 0)
})

test('an idle human does not stall a match or receive automatic score', () => {
  const s = race()
  for (let steps = 0; s.phase !== 'done' && steps < 150; steps++) advance(s)
  assert.equal(s.phase, 'done')
  assert.equal(score(s, 0), 0)
  assert.equal(score(s, 1), 0)
  assert.ok(s.lap <= 12)
})

test('solo through full tables can play to completion without mutating server state or revealing account details', (t) => {
  let seed = 1701
  t.mock.method(Math, 'random', () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  for (let n = 1; n <= 6; n++) {
    const s = race(n)
    for (let steps = 0; s.phase !== 'done' && steps < 300; steps++) {
      const packet = snapshot(s, 0)
      assert.equal(packet.queue, undefined)
      assert.equal(packet.first, undefined)
      assert.equal(packet.players.filter((p) => p.online).length, n)
      assert.equal(new Set(packet.players.map((p) => p.seat)).size, packet.players.length)
      const current = packet.players.find((p) => p.seat === packet.turn)
      for (const p of packet.players) {
        assert.ok(p.planes.every((d) => Number.isInteger(d) && d >= -1 && d <= 56))
        assert.ok(Number.isSafeInteger(p.score))
      }
      if (packet.phase === 'roll' && !current.bot) assert.ok(send(s, current.alias, 'roll'))
      else if (packet.phase === 'pick' && !current.bot)
        assert.ok(send(s, current.alias, 'pick', { plane: packet.moves[0].plane }))
      else {
        if (packet.phase === 'mini') {
          for (const action of gestures(packet)) {
            toTime(s, action.t)
            for (let alias = 0; alias < n; alias++) assert.ok(send(s, alias, 'play', action))
          }
        }
        advance(s)
      }
    }
    assert.equal(s.phase, 'done')
    assert.ok(s.champion)
  }
})

test('one inactive peer cannot monopolize later turns or mini games, and a real response restores normal timing', () => {
  const s = race()
  fly(s, 0)
  assert.equal(s.turn, 1)
  assert.equal(s.time, 8)
  advance(s)
  assert.equal(s.time, 1.6)
  advance(s)
  advance(s)
  assert.equal(s.phase, 'mini')
  assert.equal(s.time, READY + DURATION)
  advance(s)
  assert.equal(snapshot(s).unattended, undefined)
  advance(s)
  fly(s, 0, 1)
  assert.equal(s.turn, 1)
  assert.equal(s.time, 1.8)
  advance(s)
  assert.equal(s.time, 0.8)
  advance(s)
  advance(s)
  assert.equal(s.phase, 'mini')
  const first = gestures(s)[0]
  toTime(s, first.t)
  assert.ok(send(s, 1, 'play', first))
  while (s.phase !== 'roll') advance(s)
  fly(s, 0, 0)
  assert.equal(s.turn, 1)
  assert.equal(s.time, 8)
})

test('one reverse face per game, new destinations, no extra roll points, stale picks and second flips denied', () => {
  const s = race()
  assert.ok(send(s, 0, 'roll'))
  const old = s.die,
    step = s.step,
    points = score(s, 0)
  assert.equal(send(s, 1, 'flip'), false)
  assert.ok(send(s, 0, 'flip'))
  assert.equal(s.die, 7 - old)
  assert.equal(s.step, step + 1)
  assert.equal(s.phase, 'pick')
  assert.equal(score(s, 0), points)
  assert.equal(s.moves[0].to, s.die + (s.die === 4 ? 4 : 0))
  assert.equal(input(s, 0, { type: 'pick', plane: 0, step }), false)
  assert.equal(send(s, 0, 'flip'), false)
  leave(s, 0)
  join(s, pilot(0))
  assert.equal(send(s, 0, 'flip'), false)
  assert.ok(send(s, 0, 'pick', { plane: 1 }))
})

test('island crews can switch in time and split the gold, with no double payout for a rejoin', () => {
  const s = contest('treasure', 6)
  const [e] = s.events
  const lane = e.coins.indexOf(20)
  const x = (lane + 0.5) / 3
  const move = (seq, t, x) => ({ cmd: 'tap', seq, t, x })
  toTime(s, 0.2)
  for (let n = 0; n < 6; n++) assert.ok(send(s, n, 'play', move(1, 0.2, x)))
  assert.ok(snapshot(s, 1).rivals.every((r) => r.lane === lane))
  const safe = e.coins.indexOf(12)
  const newX = (safe + 0.5) / 3
  toTime(s, 1.5)
  assert.ok(send(s, 2, 'play', move(2, 1.48, newX)))
  assert.equal(send(s, 2, 'play', move(3, 1.49, x)), false)
  leave(s, 2)
  join(s, pilot(2))
  assert.equal(snapshot(s, 2).run.lanes[0], safe)
  toTime(s, e.at + 0.1)
  assert.equal(send(s, 2, 'play', move(3, e.at + 0.01, x)), false)
  toTime(s, e.at + 0.24)
  assert.deepEqual(
    s.players.map((p) => p.hits),
    [4, 4, 12, 4, 4, 4],
  )
  assert.equal(send(s, 0, 'play', move(2, e.at - 0.04, newX)), false)
  advance(s)
  assert.deepEqual(
    s.players.map((p) => p.hits),
    [4, 4, 12, 4, 4, 4],
  )
  assert.equal(s.players[2].place, 1)
  assert.equal(s.players[0].place, 2)
})

test('only sustained slow drawing during the intro can lower mini resolution', () => {
  const probe = (gaps, start = -2.4, visible = true) => {
    const quality = new RoundResolution()
    let ms = 100
    return gaps.filter((gap) => quality.sample(start + (ms += gap) / 1000, ms, visible)).length
  }
  assert.equal(probe(Array(24).fill(33.34)), 0)
  assert.equal(probe([17, 114, ...Array(20).fill(27)]), 0)
  assert.equal(probe(Array(20).fill(53)), 1)
  assert.equal(probe([...Array(15).fill(32), ...Array(12).fill(50)]), 1)
  assert.equal(probe(Array(20).fill(60), -0.2), 0)
  assert.equal(probe(Array(20).fill(60), 0), 0)
  assert.equal(probe(Array(20).fill(60), -2.4, false), 0)
})

test('styles are independent across seats, match settings are bounded and rematches reset the economy', () => {
  const s = create()
  for (let i = 0; i < 6; i++) assert.ok(join(s, pilot(i)))
  for (const bad of [-1, 3, 1.5, [], '1', Infinity, null]) {
    assert.equal(send(s, 0, 'style', { style: bad }), false)
    assert.equal(send(s, 0, 'start', { theme: bad }), false)
    assert.equal(send(s, 0, 'start', { mode: bad }), false)
  }
  const step = s.step
  assert.ok(send(s, 0, 'style', { step, style: 2, alias: 1 }))
  assert.ok(send(s, 1, 'style', { step, style: 1 }))
  assert.equal(send(s, 0, 'style', { style: 2 }), false)
  assert.equal(send(s, 0, 'start', { mode: 'practice' }), false)
  assert.ok(send(s, 0, 'start', { step, mode: 'classic', theme: 2 }))
  assert.equal(s.mode, 'classic')
  assert.equal(s.theme, 2)
  assert.deepEqual(
    s.players.map((p) => p.style),
    [2, 1, 0, 0, 0, 0],
  )
  assert.equal(send(s, 0, 'style', { style: 0 }), false)
  s.players[0].planes = [56, 56, 56, 55]
  assert.ok(send(s, 0, 'use', { item: 'choose', value: 1 }))
  assert.ok(send(s, 0, 'pick', { plane: 3 }))
  advance(s)
  assert.equal(s.phase, 'done')
  assert.ok(send(s, 0, 'style', { style: 1 }))
  assert.equal(s.champion.style, 2)
  assert.ok(send(s, 1, 'restart', { mode: 'party', theme: 1 }))
  assert.equal(s.mode, 'party')
  assert.equal(s.theme, 1)
  assert.equal(s.turn, 1)
  assert.equal(s.players[0].style, 1)
  assert.equal(s.players[0].coins, 8)
  assert.equal(s.used, '')
  assert.equal(s.sixes, 0)
  assert.equal(s.attempts, 0)
})

test('the referee validates purchases, stacks engine and boost once and rejects forged costs and stale commands', (t) => {
  t.mock.method(Math, 'random', () => 0.2)
  const s = race()
  const p = s.players[0]
  const before = snapshot(s, 0)
  for (const item of ['toString', '__proto__', 'constructor', 'turbo', ['engine'], null, 1])
    assert.equal(send(s, 0, 'use', { item }), false)
  for (const value of [undefined, 0, -1, 1.5, '6', 7, Infinity, [4]])
    assert.equal(send(s, 0, 'use', { item: 'choose', value }), false)
  assert.equal(send(s, 1, 'use', { item: 'engine' }), false)
  assert.deepEqual(snapshot(s, 0), before)
  p.boost = 4
  p.coins = prices.engine - 1
  assert.equal(send(s, 0, 'use', { item: 'engine', price: 0, coins: 999 }), false)
  p.coins = 100
  assert.ok(send(s, 0, 'use', { item: 'engine', price: 0, boost: 1000 }))
  assert.equal(s.phase, 'roll')
  assert.equal(s.used, 'engine')
  assert.equal(p.boost, 7)
  assert.equal(p.coins, 100 - prices.engine)
  assert.equal(send(s, 0, 'use', { item: 'shield' }), false)
  assert.equal(send(s, 0, 'roll', { step: before.step }), false)
  assert.ok(leave(s, 0))
  assert.ok(join(s, pilot(0)))
  assert.equal(send(s, 0, 'use', { item: 'engine' }), false)
  assert.ok(send(s, 0, 'roll'))
  assert.equal(s.moves[3].to, 9)
  assert.equal(send(s, 0, 'use', { item: 'shield' }), false)
  assert.ok(send(s, 0, 'pick', { plane: 3, route: [56], group: [0, 1, 2, 3] }))
  assert.deepEqual(p.planes, [-1, -1, -1, 9])
  assert.equal(p.coins, 100 - prices.engine + 3)
  assert.equal(p.boost, 0)
  advance(s)
  assert.equal(s.used, '')
  const q = s.players[1]
  q.shield = true
  assert.equal(send(s, 1, 'use', { item: 'shield' }), false)
  q.shield = false
  assert.ok(send(s, 1, 'use', { item: 'shield' }))
  assert.equal(q.coins, 8 - prices.shield)
  assert.ok(q.shield)
})

test('crates grant one of three usable items, spend stock first and cap storm losses at the current balance', (t) => {
  let value = 0
  t.mock.method(Math, 'random', () => value)
  for (const [index, item] of ['engine', 'shield', 'choose'].entries()) {
    value = (index + 0.5) / 3
    const s = race()
    const p = s.players[0]
    p.planes[0] = 9
    assert.ok(send(s, 0, 'use', { item: 'choose', value: 2 }))
    assert.equal(p.coins, 8 - prices.choose)
    assert.equal(s.die, 2)
    assert.equal(s.moves[0].tile, 'crate')
    assert.ok(send(s, 0, 'pick', { plane: 0 }))
    assert.equal(p.items[item], 1)
    const packet = snapshot(s, 0)
    packet.players[0].items[item]++
    assert.equal(p.items[item], 1)
    advance(s)
    fly(s, 1)
    advance(s)
    advance(s)
    assert.ok(send(s, 0, 'use', { item, value: 2 }))
    assert.equal(p.coins, 0)
    assert.equal(p.items[item], 0)
    assert.equal(s.phase, item === 'choose' ? 'pick' : 'roll')
  }
  value = 0.99
  for (const coins of [0, 1, 2, 3, 4, 8]) {
    const s = race()
    s.players[0].coins = coins
    fly(s, 0)
    assert.equal(s.players[0].coins, Math.max(0, coins - 3))
    assert.equal(s.turn, 1)
  }
})

test('same-colour jumps do not chain into a portal and a formation flies, scores and lands together', () => {
  for (const seat of starts.keys()) {
    const s = race(6, seat)
    const p = s.players[seat]
    p.planes = [1, 1, 1, -1]
    assert.ok(send(s, seat, 'use', { item: 'choose', value: 3 }))
    assert.equal(s.moves.length, 4)
    assert.deepEqual(s.moves[3].group, [3])
    const m = s.moves[2]
    assert.deepEqual(m.group, [0, 1, 2])
    assert.equal(m.from, 1)
    const firstTile = tile(cell(seat, 4))
    const bonus = firstTile === 'gate' ? 0 : firstTile === 'portal' ? 12 : 4
    assert.equal(m.bonus, bonus)
    assert.equal(m.to, 4 + bonus)
    if (seat === 0) assert.equal(m.tile, 'portal')
    assert.ok(send(s, seat, 'pick', { plane: 2 }))
    assert.deepEqual(p.planes, [m.to, m.to, m.to, -1])
    assert.equal(p.score, 5 + (m.to - 1) * 5 * 3)
  }
  const s = race()
  s.players[0].planes = [54, 54, 54, 54]
  assert.ok(send(s, 0, 'use', { item: 'choose', value: 6 }))
  assert.deepEqual(s.moves[0].route, [55, 56])
  assert.ok(send(s, 0, 'pick', { plane: 0 }))
  assert.deepEqual(s.players[0].planes, [56, 56, 56, 56])
  advance(s)
  assert.equal(s.champion.score, 5 + 4 * (10 + 100) + 200)
})

test('classic departure consumes at most three retries and uses the die before boosts or after flipping', (t) => {
  t.mock.method(Math, 'random', () => 0.5)
  const s = race(2, 0, { mode: 'classic' })
  const p = s.players[0]
  p.boost = 4
  assert.ok(send(s, 0, 'use', { item: 'engine' }))
  for (let i = 0; i < 4; i++) {
    assert.equal(s.turn, 0)
    assert.equal(s.attempts, i)
    assert.equal(send(s, 0, 'use', { item: 'shield' }), false)
    assert.ok(send(s, 0, 'roll'))
    assert.equal(s.die, 4)
    assert.equal(s.phase, 'fly')
    assert.deepEqual(s.moves, [])
    assert.equal(s.time, 1.25)
    assert.equal(send(s, 0, 'flip'), false)
    assert.equal(send(s, 0, 'pick', { plane: 0 }), false)
    assert.equal(p.boost, 7)
    advance(s)
  }
  assert.equal(p.score, 5)
  assert.equal(p.boost, 4)
  assert.equal(p.items.engine, 1)
  assert.equal(s.turn, 1)
  assert.equal(s.attempts, 0)
  assert.ok(send(s, 1, 'use', { item: 'choose', value: 5 }))
  assert.equal(s.moves.length, 4)
  assert.ok(send(s, 1, 'flip'))
  assert.equal(s.die, 2)
  assert.deepEqual(s.moves, [])
  assert.equal(s.phase, 'fly')
  assert.equal(s.attempts, 1)
  assert.equal(s.players[1].canFlip, false)
})

test('classic blocks impossible purchases without charging coins or spending a free item', (t) => {
  t.mock.method(Math, 'random', () => 0.99)
  const s = race(2, 0, { mode: 'classic' })
  const p = s.players[0]
  p.planes[0] = 56
  const initial = snapshot(s, 0)
  for (let value = 1; value < 5; value++) {
    assert.equal(send(s, 0, 'use', { item: 'choose', value }), false)
    assert.deepEqual(snapshot(s, 0), initial)
  }
  fly(s, 0, 1)
  fly(s, 0, 1)
  assert.equal(s.sixes, 2)
  p.items.choose = 1
  const before = snapshot(s, 0)
  assert.equal(send(s, 0, 'use', { item: 'choose', value: 6 }), false)
  assert.deepEqual(snapshot(s, 0), before)
  assert.ok(send(s, 0, 'use', { item: 'choose', value: 1 }))
  assert.equal(p.items.choose, 0)
  assert.equal(s.moves.length, 1)
  assert.equal(s.moves[0].plane, 1)
  assert.ok(send(s, 0, 'flip'))
  assert.equal(s.sixes, 3)
  assert.deepEqual(s.moves, [])
  advance(s)
  assert.equal(s.turn, 1)
})

test('an engine returns to inventory if a pilot disconnects before committing the flight', () => {
  const s = race()
  const p = s.players[0]
  assert.ok(send(s, 0, 'use', { item: 'engine' }))
  assert.ok(send(s, 0, 'roll'))
  assert.ok(leave(s, 0))
  advance(s)
  assert.equal(s.turn, 1)
  assert.equal(p.boost, 0)
  assert.equal(p.items.engine, 1)
  assert.ok(join(s, pilot(0)))
  assert.equal(p.coins, 8 - prices.engine)
  assert.equal(p.items.engine, 1)
})

test('classic sixes allow two extra rolls but cancel the third six, with one purchase per turn', (t) => {
  t.mock.method(Math, 'random', () => 0.99)
  const s = race(2, 0, { mode: 'classic' })
  const p = s.players[0]
  p.coins = 50
  assert.ok(send(s, 0, 'use', { item: 'engine' }))
  fly(s, 0)
  assert.equal(s.sixes, 1)
  assert.equal(s.turn, 0)
  assert.equal(p.planes[0], 9)
  assert.equal(p.boost, 0)
  assert.equal(send(s, 0, 'use', { item: 'engine' }), false)
  fly(s, 0)
  assert.equal(s.sixes, 2)
  assert.equal(s.turn, 0)
  assert.equal(p.planes[0], 15)
  assert.ok(send(s, 0, 'roll'))
  assert.equal(s.sixes, 3)
  assert.equal(s.phase, 'fly')
  assert.deepEqual(s.moves, [])
  assert.deepEqual(p.planes, [15, -1, -1, -1])
  advance(s)
  assert.equal(s.sixes, 0)
  assert.equal(s.turn, 1)
  assert.equal(s.used, '')
  assert.ok(send(s, 1, 'use', { item: 'choose', value: 5 }))
  assert.ok(send(s, 1, 'pick', { plane: 1 }))
  advance(s)
  assert.equal(s.phase, 'mini')
})

test('classic final approach is private, reflects excess steps and accepts an exact die even with a boost', () => {
  const s = race(2, 0, { mode: 'classic' })
  s.lap = 13
  s.players[0].planes = [56, 53, 56, 56]
  s.players[1].planes = [41, 51, 1, -1]
  assert.ok(send(s, 0, 'use', { item: 'choose', value: 5 }))
  assert.equal(s.moves.length, 1)
  assert.equal(s.moves[0].tile, 'home')
  assert.deepEqual(s.moves[0].route, [54, 55, 56, 55, 54])
  assert.deepEqual(s.moves[0].hit, [])
  assert.ok(send(s, 0, 'pick', { plane: 1 }))
  advance(s)
  assert.equal(s.players[0].planes[1], 54)
  assert.equal(s.players[1].planes[0], 41)
  assert.ok(send(s, 1, 'use', { item: 'choose', value: 5 }))
  assert.ok(send(s, 1, 'pick', { plane: 0 }))
  advance(s)
  advance(s)
  advance(s)
  assert.equal(s.lap, 14)
  s.players[0].boost = 4
  s.players[0].items.choose = 1
  assert.ok(send(s, 0, 'use', { item: 'choose', value: 2 }))
  assert.deepEqual(s.moves[0].route, [55, 56])
  assert.ok(send(s, 0, 'pick', { plane: 1 }))
  advance(s)
  assert.equal(s.winner, 0)
})

test('a replacement cannot get a paid die from the CPU or stall the table on an impossible pick', (t) => {
  t.mock.method(Math, 'random', () => 0)
  for (const bought of [false, true]) {
    const s = race(1, 0, { mode: 'classic' })
    const bot = s.players[1]
    bot.planes[0] = bought ? 55 : 3
    assert.ok(send(s, 0, 'use', { item: 'choose', value: 5 }))
    assert.ok(send(s, 0, 'pick', { plane: 0 }))
    advance(s)
    advance(s)
    assert.equal(s.turn, 1)
    assert.equal(s.phase, 'pick')
    assert.ok(join(s, pilot(10)))
    assert.equal(s.players[1].coins, 8)
    assert.equal(s.used, '')
    assert.deepEqual(s.moves, [])
    if (!bought) {
      assert.equal(s.phase, 'fly')
      advance(s)
    }
    assert.equal(s.phase, 'roll')
    assert.equal(s.turn, 1)
    assert.ok(send(s, 10, 'use', { item: 'choose', value: 5 }))
    assert.equal(s.moves.length, 4)
  }
})

test('party ranks by arrivals before mileage and the last mini-game can break a flight tie', (t) => {
  t.mock.method(Math, 'random', () => 0)
  for (const tied of [false, true]) {
    const s = race()
    s.lap = 12
    s.bag = ['jump']
    s.players[0].planes = [56, -1, -1, -1]
    s.players[1].planes = tied ? [56, -1, -1, -1] : [41, -1, 41, 41]
    fly(s, 0, 1)
    fly(s, 1, 1)
    assert.equal(s.phase, 'mini')
    assert.equal(score(s, 1), score(s, 0))
    for (const act of gestures(s)) {
      toTime(s, act.t)
      assert.ok(send(s, 1, 'play', act))
    }
    advance(s)
    assert.equal(s.phase, 'award')
    assert.ok(score(s, 1) > score(s, 0))
    advance(s)
    assert.equal(s.winner, tied ? 1 : 0)
  }
})

test('seeded classic matches finish with four arrivals across solo, multiplayer and idle six-seat tables', (t) => {
  let seed = 68407
  t.mock.method(Math, 'random', () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  for (let count = 1; count <= 6; count++) {
    for (const idle of [false, true]) {
      const s = race(count, 0, { mode: 'classic', theme: count % 3 })
      for (let i = 0; s.phase !== 'done' && i < 4500; i++) {
        const p = s.players.find((p) => p.seat === s.turn)
        assert.ok(s.attempts <= 3 && s.sixes <= 3)
        assert.equal(s.players.length, Math.max(2, count))
        for (const player of s.players) {
          assert.ok(player.coins >= 0)
          assert.equal(player.planes.length, 4)
          assert.ok(player.planes.every((d) => d >= -1 && d <= 56 && Number.isInteger(d)))
          if (idle && !player.bot) assert.equal(player.score, 0)
        }
        const step = s.step
        if (s.phase === 'pick') {
          assert.ok(s.moves.length)
          for (const m of s.moves) {
            assert.equal(m.to, m.route.at(-1))
            assert.equal(m.from, p.planes[m.plane])
            assert.ok(m.group.includes(m.plane))
            assert.ok(m.from !== -1 || s.die >= 5)
            let last = m.from
            for (const d of m.route) {
              assert.equal(Math.abs(last - d), 1)
              assert.ok(d >= 0 && d <= 56)
              last = d
            }
          }
        }
        if (!idle && !p.bot && s.phase === 'roll') {
          const near = p.planes.find((d) => d >= 50 && d < 56)
          const use = near !== undefined && send(s, p.alias, 'use', { item: 'choose', value: 56 - near })
          if (!use) assert.ok(send(s, p.alias, 'roll'))
        } else if (!idle && !p.bot && s.phase === 'pick') {
          const m = s.moves[Math.floor(Math.random() * s.moves.length)]
          assert.ok(send(s, p.alias, 'pick', { plane: m.plane }))
        } else advance(s)
        assert.ok(s.step > step)
      }
      assert.equal(s.phase, 'done')
      assert.ok(s.players.find((p) => p.seat === s.winner).planes.every((d) => d === 56))
    }
  }
})

test('a portal near the finish keeps its takeoff and any classic rebound on the board', () => {
  for (const mode of ['party', 'classic']) {
    const s = race(2, 0, { mode })
    s.players[0].planes = [46, 47, 48, 55]
    assert.ok(send(s, 0, 'use', { item: 'choose', value: 1 }))
    const m = s.moves[0]
    assert.equal(m.bonus, 12)
    assert.equal(m.jumpAt, 1)
    const points = flightPath(m)
    assert.deepEqual(points, mode === 'party' ? [46, 47, 56] : [46, 47, 56, 55, 54, 53])
    assert.ok(send(s, 0, 'pick', { plane: 0 }))
    assert.equal(s.players[0].planes[0], points.at(-1))
  }
})

test('flight interpolation stays finite and ends on the authoritative tile for all 6 routes', () => {
  for (const mode of ['party', 'classic'])
    for (const seat of starts.keys()) {
      for (let from = -1; from <= 55; from += 4)
        for (let roll = 1; roll <= 6; roll++) {
          const s = race(6, seat, { mode })
          const player = s.players[seat]
          player.planes = player.planes.map((_, i) => Math.min(from + i, 55))
          player.boost = (from + roll + seat) % 5
          assert.ok(send(s, seat, 'use', { item: 'choose', value: roll }))
          for (const m of s.moves) {
            const pts = flightPath(m)
            assert.equal(pts[0], m.from)
            assert.equal(pts.at(-1), m.to)
            for (let f = 0; f <= 24; f++) {
              const { j, u, up } = flightPosition(pts, m.jumpAt, f / 24)
              assert.ok(Number.isFinite(pts[j]) && Number.isFinite(pts[j + 1]))
              assert.ok(Number.isFinite(up) && u >= 0 && u <= 1.00001)
              if (f === 24) assert.ok(Math.abs(j + u - pts.length + 1) < 0.00001)
            }
          }
        }
    }
})
