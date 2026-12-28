// Run on loopback only. Chromium drives real touch events while the server owns the dice and movement.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { checkCustom } from './custom-controls.mjs'
import { board, observeParty, positions, press, seat, playMini, stage, zone } from './party-actions.mjs'

const seed = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [seed] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const webgl = process.env.PARTY_WEBGL === '1'
const browser = await chromium.launch({
  args: webgl
    ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader-webgl', '--disable-gpu-compositing']
    : ['--disable-webgl'],
})
const sizes = [
  [375, 812],
  [320, 568],
  [360, 740],
  [640, 320],
  [414, 896],
  [1280, 820],
]
const errors = []
const observations = new Map()
const shots = process.env.PARTY_SHOTS
const shot = async (p, name) => {
  if (!shots) return
  await mkdir(shots, { recursive: true })
  await p.screenshot({ path: join(shots, name + '.png') })
}
async function member(i, inviteCode) {
  const [width, height] = sizes[i]
  const p = await browser.newPage({
    viewport: { width, height },
    locale: 'zh-CN',
    hasTouch: i !== 5,
    isMobile: i !== 5,
    reducedMotion: i === 2 || (webgl && i !== 0 && i !== 5) ? 'reduce' : 'no-preference',
  })
  observations.set(p, observeParty(p))
  p.setDefaultTimeout(webgl ? 45000 : 20000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', async (d) => {
    errors.push('native dialog')
    await d.dismiss()
  })
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const r = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'pilot-' + i,
      password: creationCode(),
      avatar: i,
      inviteCode,
      ...(i ? {} : { communityName: '本机飞行' }),
    },
  })
  assert.equal(r.status(), 200)
  await p.goto(origin)
  await p.locator('.feed').waitFor()
  return p
}
async function fit(p, id, step) {
  const hit = await zone(p, id, step)
  assert.ok(hit.w >= 32 && hit.h >= 32, JSON.stringify({ id, hit }))
}
const act = async (p, id, step) => {
  await fit(p, id, step)
  await press(p, id, step)
}
async function checkSurface(p) {
  assert.equal(await board(p).getAttribute('data-renderer'), webgl ? 'webgl' : 'canvas')
  const measurement = await board(p).evaluate((canvas) => {
    const area = canvas.closest('[aria-label="游戏操作区"]')
    const rect = canvas.getBoundingClientRect()
    return {
      children: area.querySelectorAll('*').length,
      onlyCanvas: area.firstElementChild === canvas,
      w: rect.width,
      h: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      screen: [innerWidth, innerHeight],
      overflow: Math.max(area.scrollWidth - area.clientWidth, area.scrollHeight - area.clientHeight),
    }
  })
  const { onlyCanvas, children, w, h, left, right, top, bottom, screen, overflow } = measurement
  assert.ok(
    onlyCanvas &&
      children === 1 &&
      w > 0 &&
      h > 0 &&
      left >= -1 &&
      top >= -1 &&
      right <= screen[0] + 1 &&
      bottom <= screen[1] + 1 &&
      overflow <= 1,
    JSON.stringify(measurement),
  )
}
async function rotate(p, width, height) {
  await p.setViewportSize({ width, height })
  await p.waitForFunction(
    ({ width, height }) => {
      const canvas = document.querySelector('canvas.party-game')
      if (!canvas) return false
      const { width: w, height: h } = canvas.getBoundingClientRect()
      return innerWidth === width && innerHeight === height && w > h === width > height
    },
    { width, height },
  )
  await checkSurface(p)
  await fit(p, 'start')
  await fit(p, 'sound')
}
const room = (p, n) => p.evaluate((n) => (location.hash = '#play/1/party/' + n), n)
const count = (p, n) =>
  p
    .locator('.room-info .online')
    .filter({ hasText: n + '/6' })
    .waitFor()
const close = (p) => p.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
const log = (p) => observations.get(p)
const phase = (p, name) => stage(p, name).waitFor()
const state = (p) => log(p).state
try {
  const a = await member(0, seed)
  const invite = await a.request.get(origin + '/api/communities/1/invite')
  assert.equal(invite.status(), 200)
  const code = (await invite.json()).code
  await a.getByRole('button', { name: '摸鱼游戏', exact: true }).first().tap()
  const launcher = a.locator('.game-library .game-row')
  await launcher.waitFor()
  assert.equal(await launcher.count(), 1)
  assert.match(await launcher.innerText(), /飞行派对/)
  await shot(a, 'hall-phone')
  await launcher.tap()
  await phase(a, 'ready')
  await checkCustom(a)
  await fit(a, 'start')
  await checkSurface(a)
  await shot(a, 'ready-phone')
  await rotate(a, 568, 320)
  await shot(a, 'ready-landscape')
  await act(a, 'sound')
  await act(a, 'sound')
  if (await a.evaluate(() => document.fullscreenEnabled)) {
    await a.getByRole('button', { name: '全屏游戏' }).tap()
    await a.getByRole('button', { name: '退出全屏' }).waitFor()
    await checkSurface(a)
    await fit(a, 'start')
    await a.getByRole('button', { name: '退出全屏' }).tap()
    await a.getByRole('button', { name: '全屏游戏' }).waitFor()
  }
  await rotate(a, ...sizes[0])
  assert.deepEqual(log(a).sent, [], 'local controls should never send room actions')
  assert.equal(log(a).sockets, 1)
  const idle = log(a).frames
  await a.waitForTimeout(1300)
  assert.equal(log(a).frames, idle, 'waiting room streamed redundant frames')
  await act(a, 'start')
  await phase(a, 'roll')
  assert.equal(state(a).players.filter((x) => x.bot).length, 1)
  assert.equal(state(a).turn, await seat(a))
  await act(a, 'roll')
  await phase(a, 'pick')
  await shot(a, 'pick-phone')
  const rolled = state(a)
  assert.ok(rolled.die >= 1 && rolled.die <= 6)
  await act(a, 'flip', rolled.step)
  await a.locator('canvas.party-game[data-phase=pick][data-step="' + (rolled.step + 1) + '"]').waitFor()
  const flipped = state(a)
  assert.equal(flipped.step, rolled.step + 1)
  assert.equal(flipped.die, 7 - rolled.die)
  assert.equal(flipped.players.find((x) => !x.bot).canFlip, false)
  assert.equal(await board(a).evaluate((c) => JSON.parse(c.dataset.zones).some((z) => z.id === 'flip')), false)
  await shot(a, 'flipped-phone')
  await act(a, 'pick1', flipped.step)
  // Check the chosen plane before the computer gets a chance to send it home.
  await phase(a, 'fly')
  assert.equal(state(a).players.find((x) => !x.bot).planes[1], flipped.moves.find((m) => m.plane === 1).to)
  await phase(a, 'mini')
  assert.ok(
    state(a)
      .players.find((x) => x.bot)
      .planes.some((n) => n >= 0),
    'solo opponent did not move',
  )
  assert.deepEqual(
    log(a).sent.map((x) => x.type),
    ['start', 'roll', 'flip', 'pick'],
  )
  await close(a)
  console.log('✓ touch, rotation, local sound, fullscreen, idle room, die flip, chosen plane and CPU')
  const pages = [a, ...(await Promise.all([1, 2, 3, 4, 5].map((i) => member(i, code))))]
  const all = (fn) => Promise.all(pages.map(fn))
  await all((p) => room(p, 6))
  await all((p) => count(p, 6))
  await all(async (p) => {
    await phase(p, 'ready')
    await checkCustom(p)
    await fit(p, 'start')
    await checkSurface(p)
  })
  await shot(pages[5], 'six-desktop')
  await shot(a, 'six-phone')
  const seats = new Map(await all(async (p) => [await seat(p), p]))
  assert.equal(seats.size, 6)
  await press(a, 'start')
  await all((p) => phase(p, 'roll'))
  assert.equal(state(a).players.length, 6)
  assert.ok(state(a).players.every((x) => !x.bot))
  const flown = new Set()
  for (let i = 0; i < 6; i++) {
    await all((p) => phase(p, 'roll'))
    const s = state(a)
    const p = seats.get(s.turn)
    assert.ok(p && !flown.has(s.turn))
    flown.add(s.turn)
    await act(p, 'roll')
    await all((p) => phase(p, 'pick'))
    const pick = state(p)
    assert.ok(pick.die >= 1 && pick.die <= 6)
    for (const peer of pages) {
      assert.equal(state(peer).die, pick.die)
      assert.equal(state(peer).step, pick.step)
      if (peer !== p)
        assert.ok(
          !(await board(peer).evaluate((c) =>
            JSON.parse(c.dataset.zones).some((z) => z.id === 'flip' || z.id.startsWith('pick')),
          )),
        )
    }
    if (p === pages[1] || p === pages[3] || p === pages[5]) await shot(p, 'pick-' + p.viewportSize().width)
    await act(p, 'pick' + (i % 2), pick.step)
    await all((peer) =>
      peer.waitForFunction((n) => Number(document.querySelector('.party-game').dataset.step) > n, pick.step),
    )
    for (const peer of pages) assert.deepEqual(positions(log(peer)), positions(log(p)))
    console.log('✓ flight', i + 1, 'of 6, roll', pick.die, 'at', p.viewportSize().width)
  }
  await all((p) => phase(p, 'mini'))
  await all(checkSurface)
  await playMini(
    pages,
    observations,
    shots && (() => Promise.all([shot(a, 'challenge-phone'), shot(pages[5], 'challenge-desktop')])),
  )
  await all(checkSurface)
  if (shots) {
    await a.waitForTimeout(920)
    await Promise.all([shot(a, 'award-phone'), shot(pages[3], 'award-landscape')])
  }
  await all(close)
  assert.deepEqual(errors, [])
  console.log(
    '✓ 6/6 browsers rotated turns with shared dice, identical positions, simultaneous arcade controls and matching rewards',
  )
} finally {
  await browser.close()
  server.close()
}
