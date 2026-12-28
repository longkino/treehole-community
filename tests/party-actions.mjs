// Drive the same controls on touch and desktop. Only observe the room packets
// that the real clients received, never access a room or mutate its state.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export function observeParty(page) {
  const log = { sent: [], frames: 0, sockets: 0 }
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/play/party/')) return
    const id = ++log.sockets
    log.state = undefined
    ws.on('framereceived', ({ payload }) => {
      if (log.sockets !== id) return
      log.frames++
      log.received = performance.now()
      log.state = JSON.parse(payload).state
    })
    ws.on('framesent', ({ payload }) => {
      if (payload === 'ping') return
      const { type, step, cmd, seq, t } = JSON.parse(payload)
      if (type !== 'hidden') log.sent.push({ type, step, cmd, seq, t })
    })
  })
  return log
}

export const board = (p) => p.locator('canvas.party-game')
export const stage = (p, phase) => p.locator('canvas.party-game[data-phase="' + phase + '"]')
export async function seat(p) {
  const value = await board(p).getAttribute('data-seat')
  assert.match(value, /^[0-5]$/)
  return Number(value)
}
// The board is a single canvas. Resolve logical hit rectangles in CSS pixels,
// then send genuine pointer events at the visible viewport coordinates.
export async function zone(page, id, step) {
  const until = Date.now() + 5500
  const canvas = board(page)
  await canvas.waitFor()
  let probe
  do {
    probe = await canvas.evaluate(
      (canvas, { id, step }) => {
        const { zones, phase, step: current } = canvas.dataset
        const rect = canvas.getBoundingClientRect()
        const hit = JSON.parse(zones || '[]').find((z) => z.id === id)
        if (!hit || (step !== undefined && Number(current) !== step)) return { phase, current }
        const x = rect.x + hit.x + hit.w / 2,
          y = rect.y + hit.y + hit.h / 2
        const usable =
          x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight && document.elementFromPoint(x, y) === canvas
        return { x, y, usable, touch: navigator.maxTouchPoints > 0, w: hit.w, h: hit.h, phase, current }
      },
      { id, step },
    )
    if (probe.usable) return probe
    await page.waitForTimeout(22)
  } while (Date.now() < until)
  assert.fail('Canvas control unavailable ' + id + ': ' + JSON.stringify(probe))
}
export async function press(page, id, step) {
  const { touch, x, y } = await zone(page, id, step)
  if (touch) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

export async function fly(active, peer, plane = 0) {
  const turn = await seat(active)
  const both = (fn) => Promise.all([active, peer].map(fn))
  const roll = (p) => p.locator('canvas.party-game[data-phase=roll][data-turn="' + turn + '"]')
  await both((p) => roll(p).waitFor())
  await press(active, 'roll')
  // The server also acts on timeouts. Demand a response well before either
  // automatic action, so a dead control cannot pass by waiting for the CPU.
  await both((p) => stage(p, 'pick').waitFor({ timeout: 4500 }))
  const step = await stage(active, 'pick').getAttribute('data-step')
  assert.equal(await board(peer).getAttribute('data-step'), step)
  await press(active, 'pick' + plane, Number(step))
  await both((p) =>
    p.waitForFunction(
      (previous) => Number(document.querySelector('.party-game')?.dataset.step) > previous,
      Number(step),
      { timeout: 4500 },
    ),
  )
}

export async function firstFlight(a, b) {
  const pair = [a, b]
  await Promise.all(pair.map((p) => stage(p, 'ready').waitFor()))
  await press(a, 'start')
  await Promise.all(pair.map((p) => stage(p, 'roll').waitFor()))
  const seats = await Promise.all(pair.map(seat))
  assert.notEqual(seats[0], seats[1])
  await fly(a, b)
  return seats
}

export async function rejoined(a, b, seats) {
  const current = await Promise.all(
    [a, b].map(async (p) => {
      await p.locator('canvas.party-game[data-step]:not([data-phase=ready])').waitFor()
      assert.ok(Number(await board(p).getAttribute('data-step')) >= 3)
      return seat(p)
    }),
  )
  assert.deepEqual(current, seats)
}

export function positions(log) {
  return log.state.players.map(({ seat, planes }) => [seat, ...planes]).sort((a, b) => a[0] - b[0])
}

// Align input with each browser's own received countdown, including the preview.
// Do not bypass Phaser, send socket messages or write any game state.
async function perform(page, log) {
  const { step, kind, events } = log.state
  const at = async (seconds) => {
    while (true) {
      assert.equal(log.state.step, step, kind + ' ended before the gesture')
      const wait = (seconds - (9 - log.state.time)) * 1000 - (performance.now() - log.received)
      if (wait <= 0) return
      await delay(Math.min(wait, 100))
    }
  }
  const area = await zone(page, kind === 'pop' ? 'arena' : 'pad', step)
  assert.ok(area.w >= 44 && area.h >= 44, 'touch surface too small: ' + kind)
  const { x, y, w, h, touch } = area
  const targets = events.filter((event) => kind !== 'pop' || !event.bad)
  const tap = (px, py = y) => (touch ? page.touchscreen.tap(px, py) : page.mouse.click(px, py))
  const team = kind === 'treasure' ? await seat(page) : 0
  // Chromium's touchscreen.tap has no hold or drag. Drive continuous contact
  // through the same browser input protocol used by Playwright.
  const contact = kind === 'charge' || kind === 'rings'
  const cdp = touch && contact ? await page.context().newCDPSession(page) : null
  const finger = (type, px) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y }] })
  async function down(px) {
    if (touch) return finger('touchStart', px)
    await page.mouse.move(px, y)
    await page.mouse.down()
  }
  const up = () => (touch ? finger('touchEnd') : page.mouse.up())
  try {
    if (kind === 'rings') {
      // A phone user can place a thumb on the slider before GO.
      await at(touch ? -0.45 : 0.14)
      await down(x)
    }
    for (const target of targets) {
      if (kind === 'treasure') {
        // Share the richest island once. On the next waves spread out by seat,
        // including one change of destination while there's still time.
        const richest = target.coins.indexOf(Math.max(...target.coins))
        const island = target === targets[0] ? richest : (richest + team) % 3
        await at(target.at - 1.2)
        await tap(x + ((island - 1) * w) / 3)
        if (target === targets[2]) {
          await at(target.at - 0.55)
          await tap(x + ((((island + 1) % 3) - 1) * w) / 3)
        }
      } else if (kind === 'rings') {
        const px = x + (target.x - 0.5) * w
        await at(target.at - 0.4)
        if (touch) await finger('touchMove', px)
        else await page.mouse.move(px, y)
      } else if (kind === 'charge') {
        await at(target.at + 0.25)
        const start = performance.now()
        await down(x)
        await delay(Math.max(0, target.x * 1200 - (performance.now() - start)))
        await up()
      } else {
        await at(target.at + (kind === 'jump' ? -0.36 : kind === 'pop' ? 0.36 : 0.22))
        if (kind === 'pop') await tap(x + (target.x - 0.5) * w, y + (target.y - 0.5) * h)
        else await tap(x)
      }
    }
    if (kind === 'rings') {
      await at(targets.at(-1).at + 0.1)
      await up()
    }
  } finally {
    await cdp?.detach()
  }
  await stage(page, 'award').waitFor({ timeout: 5500 })
  const sent = log.sent.filter((m) => m.step === step)
  assert.ok(sent.length >= 3 && sent.every((m) => m.type === 'play'), 'missing arcade input: ' + kind)
  assert.equal(new Set(sent.map((m) => m.seq)).size, sent.length, 'duplicate input sequence')
  if (kind === 'charge') {
    assert.deepEqual(
      sent.map((m) => m.cmd),
      targets.flatMap(() => ['down', 'up']),
    )
  } else if (kind === 'rings') {
    assert.ok(sent.every((m) => m.cmd === 'move' && m.t >= 0))
  } else if (kind === 'treasure') {
    assert.equal(sent.length, targets.length + 1, 'island input times ' + JSON.stringify(sent.map((a) => a.t)))
    assert.ok(sent.every((m) => m.cmd === 'tap'))
  } else {
    assert.ok(sent.every((m) => m.cmd === 'tap') && sent.length <= targets.length)
  }
}

export async function playMini(pages, logs, capture) {
  const all = (fn) => Promise.all(pages.map(fn))
  await all((p) => stage(p, 'mini').waitFor())
  const { step, kind, events, players } = logs.get(pages[0]).state
  assert.ok(['jump', 'rings', 'charge', 'signal', 'pop', 'treasure'].includes(kind))
  await all(async (p) => {
    const log = logs.get(p)
    assert.equal(log.state.step, step)
    assert.equal(log.state.kind, kind)
    assert.deepEqual(log.state.events, events)
    assert.equal(await board(p).getAttribute('data-kind'), kind)
    assert.equal(await p.locator('canvas.party-game').count(), 1)
  })
  // Capture the obstacle or signal in motion, before a successful tap hides it.
  const moment = {
    jump: events[2].at,
    rings: 3.9,
    charge: 2.7,
    pop: 3.84,
    signal: events[1].at + 0.12,
    treasure: 1.12,
  }
  await Promise.all([
    all((p) => perform(p, logs.get(p))),
    capture && delay((2.8 + moment[kind]) * 1000).then(() => capture(kind)),
  ])
  const results = await all(async (p) => {
    const state = logs.get(p).state
    const team = await seat(p)
    const own = state.players.find((pilot) => pilot.seat === team)
    const before = players.find((pilot) => pilot.seat === team)
    assert.ok(own.hits > 0 && own.boost > 0 && own.boost <= 4, kind + ' did not reward seat ' + team)
    assert.equal(own.place, 1 + state.players.filter((pilot) => pilot.hits > own.hits).length)
    assert.equal(own.score, before.score + own.boost * 10)
    if (own.boost === 4) assert.ok(own.shield)
    return state.players.map(({ seat, hits, place, boost, shield, score }) => [
      seat,
      hits,
      place,
      boost,
      shield,
      score,
    ])
  })
  for (const result of results) assert.deepEqual(result, results[0])
  console.log(
    '✓',
    kind,
    pages.length,
    'players, synchronized awards',
    results[0].map(([, hits]) => hits),
  )
  return kind
}
