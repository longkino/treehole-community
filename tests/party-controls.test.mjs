import test from 'node:test'
import assert from 'node:assert/strict'
import { Controls } from '../src/games/party/controls.ts'
import { course, newRun, DURATION } from '../src/games/party/minis.js'

const pad = { x: 10, y: 300, w: 200, h: 100, id: 'pad' }
function game(t, kind) {
  let now = 10000
  t.mock.method(performance, 'now', () => now)
  const events = course(kind),
    actions = []
  const controls = new Controls(
    (a) => actions.push(a),
    () => {},
  )
  const frame = { step: 8, time: DURATION + 0.5, kind, events, run: newRun(events.length) }
  controls.sync(frame)
  function advance(ms) {
    now += ms
    controls.redraw()
  }
  return { controls, advance, actions, frame }
}

test('placing a thumb before GO keeps the same drag alive for the whole ring course', (t) => {
  const { controls, advance, actions, frame } = game(t, 'rings')
  controls.start(1, pad, 110, 350)
  controls.move(1, 70)
  controls.move(2, 44)
  advance(420)
  assert.equal(controls.x, 0.3)
  assert.deepEqual(actions, [])
  controls.sync({ ...frame, time: DURATION + 0.08 })
  advance(110)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].t, 0.03)
  assert.equal(actions[0].x, 0.3)
  for (const e of frame.events) {
    controls.move(1, pad.x + e.x * pad.w)
    advance(600)
    assert.equal(actions.at(-1).x, e.x)
  }
  controls.release(1)
  assert.equal(controls.down, false)
  assert.ok(actions.every((a) => a.step === 8 && a.t >= 0 && a.cmd === 'move'))
})

test('cancelled or released pre-start touches and other games cannot send early input', (t) => {
  const { controls, advance, actions, frame } = game(t, 'rings')
  for (const cancel of [true, false]) {
    controls.start(1, pad, 33, 350)
    controls.release(1, cancel)
  }
  advance(600)
  assert.deepEqual(actions, [])
  for (const [i, kind] of ['jump', 'charge', 'signal', 'treasure', 'pop'].entries()) {
    const events = course(kind)
    controls.sync({ ...frame, step: 10 + i, kind, events, run: newRun(events.length) })
    controls.start(2, pad, 50, 350)
    advance(600)
    controls.release(2)
    assert.equal(controls.down, false)
    assert.deepEqual(actions, [])
  }
})
