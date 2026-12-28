import { firstFlight, fly } from './party-actions.mjs'
// Run against a fresh memory database or a loopback Wrangler fixture (LOBBY_PORT
// and two unused LOBBY_GRANTS separated by a comma). No production mode.
import { roomNumber } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const { LOBBY_PORT: port, LOBBY_GRANTS: supplied } = process.env
let grants, server, browser
if (port !== undefined || supplied !== undefined) {
  assert.ok(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535, 'Expected a loopback port')
  grants = (supplied ?? '').split(',').map((s) => s.trim())
  assert.ok(
    grants.length === 2 && grants[0] !== grants[1] && grants.every((code) => /^[\w-]{43}$/.test(code)),
    'Expected two different local creation codes',
  )
} else {
  grants = [creationCode(), creationCode()]
  server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
}
const origin = 'http://127.0.0.1:' + (port || server.address().port)
const errors = []
const run = creationCode().slice(0, 10)
const button = (page, name) => page.getByRole('button', { name, exact: true })
const directory = (id) => origin + '/api/communities/' + id + '/rooms'
const tile = 'section.live-rooms button.live-room[data-game="party"][data-room="9"]'
const expected = (count) => (count ? [{ game: 'party', room: 9, count }] : [])
const headcount = (page, n) =>
  page
    .locator('.room-info .online')
    .filter({ hasText: n + '/6' })
    .waitFor()
async function context(mobile = false) {
  const c = await browser.newContext({
    locale: 'zh-CN',
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 800 },
  })
  c.setDefaultTimeout(30000)
  await c.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  c.on('page', (page) => page.on('pageerror', (err) => errors.push(err.name)))
  return c
}
async function account(c, index, inviteCode, communityName) {
  const response = await c.request.post(origin + '/api/register', {
    maxRedirects: 0,
    headers: { origin },
    data: {
      username: 'lobby-' + run + '-' + index,
      password: creationCode(),
      avatar: index,
      inviteCode,
      ...(communityName ? { communityName } : {}),
    },
  })
  assert.equal(response.status(), 200, 'Registration with local invitation')
  return (await response.json()).communities[0].id
}
// Wait for publication, not for the 45-second stale-room lease to expire.
async function checkDirectory(c, id, n) {
  const until = Date.now() + 10000
  while (true) {
    const r = await c.request.get(directory(id), { maxRedirects: 0 })
    assert.equal(r.status(), 200)
    const body = await r.json()
    if (
      Date.now() >= until ||
      (body.rooms.length === expected(n).length && (!n || body.rooms[0].count === n))
    ) {
      assert.deepEqual(body, { rooms: expected(n) })
      return
    }
    await pause(200)
  }
}
async function openLobby(c, id, n) {
  const page = await c.newPage()
  await page.goto(origin)
  const [r] = await Promise.all([page.waitForResponse(directory(id)), button(page, '摸鱼游戏').click()])
  assert.equal(r.status(), 200)
  assert.deepEqual(await r.json(), { rooms: expected(n) })
  await page.locator('.game-library .row-party').waitFor()
  await page.evaluate(() => document.fonts.ready)
  if (n)
    await page
      .locator(tile)
      .filter({ hasText: /1\s*\/\s*6/ })
      .waitFor()
  else assert.equal(await page.locator('.live-room').count(), 0)
  return page
}
try {
  browser = await chromium.launch()
  const [host, friend, other] = await Promise.all([context(), context(true), context()])
  const [group, outside] = await Promise.all([
    account(host, 0, grants[0], '月光茶室'),
    account(other, 2, grants[1], '松林驿站'),
  ])
  assert.notEqual(group, outside)
  const r = await host.request.get(origin + '/api/communities/' + group + '/invite', { maxRedirects: 0 })
  assert.equal(r.status(), 200)
  assert.equal(await account(friend, 1, (await r.json()).code), group)
  const a = await host.newPage()
  await a.goto(origin + '/#play/' + group + '/party/9')
  await headcount(a, 1)
  await checkDirectory(friend, group, 1)
  const b = await openLobby(friend, group, 1)
  for (const width of [320, 1280, 375, 390]) {
    await b.setViewportSize({ width, height: width === 1280 ? 960 : 812 })
    const fits = await b.locator(tile).evaluate((el) => {
      const box = el.getBoundingClientRect()
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        box.left >= 0 &&
        box.right <= innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1
      )
    })
    assert.ok(fits, 'Mobile room list must fit at ' + width + 'px')
    if (process.env.LOBBY_SHOTS === '1' && (width === 375 || width === 1280)) {
      await b.waitForFunction(() => document.querySelector('.game-library .row-party > img')?.naturalWidth > 0)
      await b.evaluate(() => document.fonts.ready)
      await b.screenshot({
        path: '/tmp/th-presence-' + (width === 375 ? 'mobile' : 'desktop') + '.png',
        animations: 'disabled',
        mask: [b.locator('.code-field, .account-dialog input, .entry input')],
      })
    }
  }
  const joined = b.waitForEvent('websocket')
  await b.locator(tile).tap()
  assert.equal(new URL((await joined).url()).pathname, '/api/communities/' + group + '/play/party/9')
  await Promise.all(
    [a, b].map(async (page) => {
      await headcount(page, 2)
      assert.equal(await roomNumber(page), '9')
    }),
  )
  await checkDirectory(host, group, 2)
  await firstFlight(a, b)
  await fly(b, a)
  console.log('PASS two players joined the correct party room and flew in turn')
  await button(b, '关闭').click()
  await headcount(a, 1)
  await checkDirectory(friend, group, 1)
  await b.close()

  const c = await openLobby(other, outside, 0)
  assert.equal((await other.request.get(directory(group), { maxRedirects: 0 })).status(), 403)
  await c.close()
  const guest = await context()
  const visitor = await guest.newPage()
  const requests = []
  visitor.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/communities/')) requests.push(req.method())
  })
  await visitor.goto(origin + '/#play/' + group + '/party/9')
  await visitor.getByLabel('邀请码', { exact: true }).waitFor()
  assert.equal(await visitor.locator('.game-library,.live-rooms,.live-room,.game-dialog').count(), 0)
  assert.deepEqual(requests, [])
  assert.equal((await guest.request.get(directory(group), { maxRedirects: 0 })).status(), 401)
  await guest.close()
  console.log('PASS another community and guest cannot list the room while the host is still playing')

  const again = await openLobby(friend, group, 1)
  await button(a, '关闭').click()
  await checkDirectory(friend, group, 0)
  await again.evaluate(() => window.dispatchEvent(new Event('focus')))
  await again.locator(tile).waitFor({ state: 'detached' })
  await again.reload()
  const [response] = await Promise.all([
    again.waitForResponse(directory(group)),
    button(again, '摸鱼游戏').click(),
  ])
  assert.deepEqual(await response.json(), { rooms: [] })
  await again.locator('.game-library .row-party').waitFor()
  assert.equal(await again.locator('.live-room').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS last player left and refreshed lobby is empty')
} finally {
  await browser?.close()
  server?.close()
}
