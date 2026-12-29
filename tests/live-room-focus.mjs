// Only the two room directories are mocked. Authentication, switching
// memberships, game admission and the room picker use the loopback app.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
const grant = creationCode()
const extraGrant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  viewport: { width: 320, height: 640 },
  hasTouch: true,
  isMobile: true,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(25000)
const rows = (n, game = 'party') => Array.from({ length: n }, (_, i) => ({ game, room: i + 1, count: 2 }))
const other = rows(6).reverse()
let current = rows(6),
  revision = 0
const sockets = [],
  errors = []
let holdOther
p.on('pageerror', (e) => errors.push(e.message))
p.on('websocket', (w) => {
  if (w.url().includes('/play/')) sockets.push(new URL(w.url()).pathname)
})
await p.route('**/*', async (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== origin) return r.abort()
  const id = u.pathname.match(/^\/api\/communities\/(\d+)\/rooms$/)?.[1]
  if (!id) return r.continue()
  if (id === '2' && holdOther) await holdOther
  return r.fulfill({
    headers: { 'X-Local-Revision': '' + revision },
    json: { rooms: id === '1' ? current : other },
  })
})
await p.clock.install()
const post = async (path, data) => {
  const res = await p.request.post(origin + '/api/' + path, { headers: { origin }, data })
  assert.equal(res.status(), 200, path)
}
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const toggle = p.locator('.live-rooms-heading button')
const tiles = p.locator('.live-room')
const tile = (n) => p.locator('.live-room[data-game=party][data-room="' + n + '"]')
const key = (k) => p.keyboard.press(k)
const tick = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
const check = async (locator, label) => {
  await tick()
  assert.ok(await locator.evaluate((node) => node === document.activeElement), label)
}
const slot = (i) => p.locator('.live-rooms-items [role=listitem]').nth(i)
const fit = async () => {
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}
const collapsed = async () => {
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await tiles.count(), 4)
}
const update = async (list) => {
  current = list
  revision++
  await key('Shift')
  const read = p.waitForResponse(
    (r) => r.url() === origin + '/api/communities/1/rooms' && r.headers()['x-local-revision'] === '' + revision,
  )
  await p.clock.fastForward(10300)
  await (await read).finished()
  await tick()
  await tick()
}
const change = async (name) => {
  await button('切换社区').tap()
  await button(name).tap()
  await button('摸鱼游戏').tap()
  await tiles.first().waitFor()
}
const expand = async () => {
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.tap()
}
try {
  await post('register', {
    username: '临时游玩',
    password: creationCode(),
    inviteCode: grant,
    communityName: '甲社区',
    avatar: 3,
  })
  await post('communities/join', { code: await createInvitation(browser, origin, extraGrant, '乙社区') })
  await p.goto(origin)
  if ((await button('切换社区').innerText()) !== '甲社区') await change('甲社区')
  else await button('摸鱼游戏').tap()
  await tile(1).waitFor()
  await p.evaluate(() => document.fonts.ready)
  await fit()
  await collapsed()
  await toggle.focus()
  await key('Enter')
  assert.equal(await tiles.count(), 6)
  await update(rows(4))
  await check(p.locator('.live-rooms-heading h2'), 'heading after toggle disappeared')
  await key('Tab')
  await check(tile(1), 'first room')
  await update(rows(8))
  await collapsed()
  await expand()
  await tile(5).focus()
  await update(rows(8).map((r) => (r.room === 5 ? { ...r, count: 6 } : r)))
  assert.ok(await tile(5).isDisabled())
  await check(slot(4), 'full')
  await key('Enter')
  assert.equal(await p.getByRole('dialog').count(), 0)
  await key('Tab')
  await check(tile(6), 'next available')
  await update(rows(8).filter((r) => r.room !== 6))
  await check(slot(4), 'departed')
  await key('Shift+Tab')
  await check(tile(4), 'previous available')
  await tile(8).focus()
  await update(rows(4))
  await check(slot(3), 'nearest surviving item')
  await tile(4).focus()
  await update(rows(4).map((r) => ({ ...r, count: 6 })))
  await check(slot(3), 'all full')
  await update(rows(6))
  await collapsed()
  await tile(2).focus()
  await update([])
  await check(p.locator('.game-library .row-party'), 'last room closed')
  await update(rows(12))
  await collapsed()
  console.log('PASS 320px collapse, full, departure, empty and keyboard fallback')
  await expand()
  await p.setViewportSize({ width: 640, height: 320 })
  await tile(10).focus()
  await tile(10).evaluate((b) => b.scrollIntoView({ block: 'center' }))
  const before = (await tile(10).boundingBox()).y
  const wide = rows(12).map((r) => ({ ...r, count: 3 }))
  await update(wide)
  await check(tile(10), 'same room after occupancy changes')
  assert.ok(Math.abs((await tile(10).boundingBox()).y - before) < 8)
  await fit()
  await tile(10).tap()
  const picker = p.getByRole('combobox', { name: '选择房间' })
  const modal = p.getByRole('dialog')
  await p.locator('.party-game').waitFor()
  await picker.tap()
  await key('End')
  const end = p.getByRole('option', { name: '12 号房间', exact: true })
  const box = await end.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= 320)
  assert.equal(await picker.getAttribute('aria-activedescendant'), await end.getAttribute('id'))
  await key('Escape')
  await check(picker, 'cancel picker')
  await key('Escape')
  await modal.waitFor({ state: 'detached' })
  await check(tile(10), 'return to the same room')
  const y = (await tile(10).boundingBox()).y
  await update(wide.filter((r) => !(r.room === 10 && r.game === 'party')))
  await check(slot(9), 'deep room lost')
  assert.ok(Math.abs((await slot(9).boundingBox()).y - y) < 8)
  await key('Enter')
  await key('Tab')
  await check(tile(11), 'adjacent seat after returning')
  assert.deepEqual(sockets, ['/api/communities/1/play/party/10'])
  console.log('PASS landscape position, custom picker, cancel and no accidental joins')
  let release
  holdOther = new Promise((resolve) => {
    release = resolve
  })
  await button('切换社区').tap()
  await button('乙社区').tap()
  await button('摸鱼游戏').tap()
  await p.locator('.game-library').waitFor()
  assert.equal(await tiles.count(), 0)
  release()
  await tiles.first().waitFor()
  await collapsed()
  assert.equal(await tiles.first().getAttribute('data-room'), '6')
  await change('甲社区')
  await collapsed()
  assert.equal(await tiles.first().getAttribute('data-room'), '1')
  assert.deepEqual(errors, [])
  console.log('PASS community isolation')
} finally {
  await browser.close()
  server.close()
}
