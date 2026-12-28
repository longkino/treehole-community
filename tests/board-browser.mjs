// Requires a local build. Never contacts a live room or writes game state.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { checkCustom } from './custom-controls.mjs'
import { creationCode } from './invite-fixtures.mjs'
import { board, observeParty, positions, seat, stage, zone } from './party-actions.mjs'
import { chooseRoom, roomPicker } from './room-picker.mjs'

const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
const shots = process.env.PARTY_SHOTS
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader-webgl', '--disable-gpu-compositing'],
})
const logs = new Map()
const errors = []
const state = (p) => logs.get(p).state
const both = (fn) => Promise.all(Array.from(logs.keys(), fn))
const pilot = (p, target) => state(p).players.find((pilot) => pilot.seat === target)
const zones = (p) => board(p).evaluate((canvas) => JSON.parse(canvas.dataset.zones).map((z) => z.id))
const view = (p) => board(p).evaluate((canvas) => JSON.parse(canvas.dataset.view))
const sent = (p) => logs.get(p).sent.map((m) => m.type)
const button = async (p, id) => {
  const target = await zone(p, id)
  assert.ok(target.w >= 32 && target.h >= 32, 'Small touch target: ' + id)
  if (target.touch) await p.touchscreen.tap(target.x, target.y)
  else await p.mouse.click(target.x, target.y)
}
// Plane controls are also available on the aircraft itself. Both hit areas
// must exist, and the projected one must be tappable on the phone.
async function tapAircraft(p, id) {
  const [action, aircraft] = await board(p).evaluate((c, id) => {
    const rect = c.getBoundingClientRect()
    return JSON.parse(c.dataset.zones)
      .filter((z) => z.id === id)
      .map((z) => ({
        x: rect.left + z.x + z.w * 0.5,
        y: rect.top + z.y + z.h * 0.5,
      }))
  }, id)
  assert.ok(aircraft && aircraft.y < action.y)
  await p.touchscreen.tap(aircraft.x, aircraft.y)
}
const shot = async (p, name) => {
  if (!shots) return
  await mkdir(shots, { recursive: true })
  await p.screenshot({ path: join(shots, 'board-' + name + '.png') })
}

async function joinRoom(origin, inviteCode, mobile) {
  const p = await browser.newPage({
    viewport: mobile ? { width: 375, height: 812 } : { width: 900, height: 600 },
    reducedMotion: 'reduce',
    hasTouch: mobile,
    isMobile: mobile,
    locale: 'zh-CN',
  })
  p.setDefaultTimeout(45000)
  logs.set(p, observeParty(p))
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && /WEBGL|THREE\./i.test(m.text())) errors.push(m.text())
  })
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const response = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: mobile ? 'air-touch' : 'air-keys',
      password: creationCode(),
      avatar: mobile ? 1 : 3,
      inviteCode,
      ...(mobile ? { communityName: '飞行棋验收' } : {}),
    },
  })
  assert.equal(response.status(), 200)
  await p.goto(origin + '/#play/1/party/1')
  await stage(p, 'ready').waitFor()
  console.log('✓ connected', mobile ? 'phone' : 'desktop')
  await roomPicker(p, 1).waitFor()
  await checkCustom(p)
  await surface(p)
  return p
}

async function surface(p) {
  const metrics = await board(p).evaluate((c) => {
    const { left, top, right, bottom } = c.getBoundingClientRect()
    return {
      renderer: c.dataset.renderer,
      children: c.closest('[aria-label="游戏操作区"]').querySelectorAll('*').length,
      fits: left >= -1 && top >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1,
    }
  })
  assert.deepEqual(metrics, { renderer: 'webgl', children: 1, fits: true })
}

async function resized(p, width, height) {
  await p.setViewportSize({ width, height })
  await p.waitForFunction((landscape) => {
    const c = document.querySelector('canvas.party-game')
    return c && c.width > c.height === landscape && c.clientWidth > c.clientHeight === landscape
  }, width > height)
  await surface(p)
  await zone(p, 'start')
}

async function camera(p) {
  const base = await view(p)
  const rect = await board(p).boundingBox()
  const cx = rect.x + rect.width * 0.5,
    y = rect.y + rect.height * 0.45
  const cdp = await p.context().newCDPSession(p)
  const touch = (type, ...offsets) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: offsets.map((dx, i) => ({ id: i + 1, x: cx + dx, y })),
    })
  const changed = async (property, before) =>
    p.waitForFunction(
      ({ property, before }) => {
        const cam = JSON.parse(document.querySelector('.party-game').dataset.view)
        return Math.abs(cam[property] - before) > 0.04
      },
      { property, before },
    )
  try {
    await touch('touchStart', -40)
    await touch('touchMove', 40)
    await touch('touchEnd')
    await changed('yaw', base.yaw)
    await touch('touchStart', -40, 40)
    await touch('touchMove', -75, 75)
    await touch('touchEnd')
    await changed('zoom', base.zoom)
    assert.ok((await view(p)).zoom > 1)
    await shot(p, 'pinch')
  } finally {
    await cdp.detach()
  }
  for (const zoom of [false, true, false]) {
    const prior = await view(p)
    await button(p, 'camera')
    await changed('zoom', prior.zoom)
    const current = await view(p)
    if (zoom) assert.ok(current.zoom > 1)
    else assert.deepEqual(current, base)
  }
}

// Wait for both rendered controls and the corresponding authoritative packet.
// A timeout must not count as a successful tap.
async function phase(name, turn, after = -1) {
  await both((p) =>
    p.waitForFunction(
      ({ name, turn, after }) => {
        const d = document.querySelector('.party-game')?.dataset
        return d?.phase === name && +d.step > after && (turn === undefined || +d.turn === turn)
      },
      { name, turn, after },
      { timeout: 7000 },
    ),
  )
  for (const p of logs.keys()) {
    assert.equal(state(p).phase, name)
    if (turn !== undefined) assert.equal(state(p).turn, turn)
  }
}
async function synchronized(test) {
  const until = Date.now() + 7000
  while (Date.now() < until) {
    if ([...logs.keys()].every((p) => state(p) && test(p))) return
    await wait(40)
  }
  assert.fail('Peers did not synchronize: ' + [...logs.keys()].map((p) => state(p)?.event))
}
async function changeRoom(p, n, expected) {
  const sockets = logs.get(p).sockets
  await chooseRoom(p, n)
  if (expected === 'resume') await p.locator('canvas.party-game[data-step]:not([data-phase="ready"])').waitFor()
  else await stage(p, expected).waitFor()
  assert.equal(logs.get(p).sockets, sockets + 1)
  await surface(p)
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const a = await joinRoom(origin, code, true)
  const invite = await a.request.get(origin + '/api/communities/1/invite')
  assert.equal(invite.status(), 200)
  const b = await joinRoom(origin, (await invite.json()).code, false)
  await synchronized((p) => state(p).players.length === 2)
  const [first, second] = await both(seat)
  assert.notEqual(first, second)
  await button(a, 'help')
  await zone(a, 'close')
  assert.deepEqual(await zones(a), ['close'])
  await shot(a, 'help')
  await button(a, 'close')
  await camera(a)
  await resized(a, 812, 375)
  await shot(a, 'landscape')
  await resized(a, 375, 812)
  await button(a, 'mode')
  await button(a, 'theme')
  assert.deepEqual(logs.get(a).sent, [])
  await button(a, 'style')
  await synchronized((p) => pilot(p, first).style === 1)
  await shot(a, 'classic')
  console.log('✓ WebGL2, phone rotation, pinch, reset, help, map and synchronized jet')
  await button(a, 'start')
  await phase('roll', first)
  for (const p of [a, b]) {
    assert.equal(state(p).mode, 'classic')
    assert.equal(state(p).theme, 1)
    assert.ok(state(p).players.every((q) => !q.bot && q.planes.length === 4 && q.planes.every((d) => d === -1)))
  }
  await button(a, 'choose')
  await zone(a, 'face6')
  assert.deepEqual(await zones(a), ['face5', 'face6', 'close'], 'only takeoff rolls can be purchased')
  await button(a, 'close')
  await button(a, 'choose')
  await button(a, 'face6')
  await phase('pick', first)
  const step = state(a).step
  for (const p of [a, b]) {
    assert.equal(state(p).used, 'choose')
    assert.equal(state(p).die, 6)
    assert.equal(pilot(p, first).coins, 0)
    assert.deepEqual(
      state(p).moves.map((m) => m.plane),
      [0, 1, 2, 3],
    )
  }
  assert.ok(!(await zones(b)).some((id) => /^(pick|roll|flip)/.test(id)))
  await Promise.all([0, 1, 2, 3].map((i) => zone(a, 'pick' + i, step)))
  const destination = state(a).moves[3].to
  await button(a, 'pick3')
  await phase('roll', first, step)
  assert.deepEqual(positions(logs.get(a)), positions(logs.get(b)))
  assert.deepEqual(pilot(a, first).planes, [-1, -1, -1, destination])
  assert.equal(state(a).sixes, 1)
  assert.ok(!(await zones(a)).some((id) => ['choose', 'engine', 'shield'].includes(id)))
  await board(a).press('Enter')
  await phase('pick', first)
  // A second six would grant another turn. Flip that roll to a one.
  if (state(a).die === 6) {
    const before = state(a).step
    await board(a).press('f')
    await phase('pick', first, before)
    assert.equal(state(b).die, 1)
  }
  await board(a).press('4')
  await phase('roll', second)
  await button(b, 'choose')
  await zone(b, 'face5')
  await board(b).press('5')
  await phase('pick', second)
  assert.equal(state(a).die, 5)
  await board(b).press('3')
  await phase('mini')
  assert.ok(pilot(a, second).planes[2] >= 5)
  assert.deepEqual(positions(logs.get(a)), positions(logs.get(b)))
  assert.deepEqual(
    sent(a).filter((t) => t !== 'flip'),
    ['style', 'start', 'use', 'pick', 'roll', 'pick'],
  )
  assert.deepEqual(sent(b), ['use', 'pick'])
  console.log('✓ classic room, four planes, chosen six, extra throw, number keys and both clients flying')
  const prior = positions(logs.get(a))
  await changeRoom(a, 2, 'ready')
  assert.equal(state(a).players.length, 1)
  await changeRoom(a, 1, 'resume')
  assert.deepEqual(await both(seat), [first, second])
  assert.deepEqual(positions(logs.get(a)), prior)
  assert.equal(state(a).mode, 'classic')
  assert.equal(pilot(a, first).style, 1)
  await synchronized((p) => state(p).players.every((q) => q.online))
  await changeRoom(b, 2, 'ready')
  await changeRoom(a, 2, 'ready')
  await synchronized((p) => state(p).players.length === 2)
  const [passenger, captain] = await both(seat)
  await board(b).press('Enter')
  await phase('roll', captain)
  assert.equal(state(a).mode, 'party')
  let previous = state(b).step
  await button(b, 'shield')
  await phase('roll', captain, previous)
  assert.ok(pilot(a, captain).shield)
  assert.equal(pilot(a, captain).coins, 2)
  await board(b).press('Space')
  await phase('pick', captain)
  const rolled = state(b).die
  previous = state(b).step
  await board(b).press('f')
  await phase('pick', captain, previous)
  assert.equal(state(a).die, 7 - rolled)
  assert.equal(pilot(a, captain).canFlip, false)
  await board(b).press('2')
  await phase('roll', passenger)
  previous = state(a).step
  await button(a, 'engine')
  await phase('roll', passenger, previous)
  assert.equal(pilot(b, passenger).boost, 3)
  assert.equal(pilot(b, passenger).coins, 3)
  await button(a, 'roll')
  await phase('pick', passenger)
  const move = state(a).moves[0]
  assert.ok(move.to >= state(a).die + 3)
  await tapAircraft(a, 'pick0')
  await phase('mini')
  assert.equal(pilot(b, passenger).planes[0], move.to)
  assert.deepEqual(positions(logs.get(a)), positions(logs.get(b)))
  assert.equal(state(a).kind, state(b).kind)
  assert.deepEqual(sent(a).slice(-3), ['use', 'roll', 'pick'])
  assert.deepEqual(sent(b).slice(-5), ['start', 'use', 'roll', 'flip', 'pick'])
  await both(surface)
  assert.deepEqual(errors, [])
  console.log('✓ room switch, reconnect, keyboard, shield, engine, flip and shared challenge')
} catch (error) {
  if (errors.length) console.error(errors)
  for (const [p, log] of logs) {
    console.error({ phase: log.state?.phase, step: log.state?.step, sent: log.sent.map((m) => m.type) })
    await shot(p, 'error-' + p.viewportSize().width).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  server.close()
}
