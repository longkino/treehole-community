// Local-only Chromium check. Use identical avatars and a maximum-length
// nickname to verify that local names and six-digit aliases stay paired.
import { chooseRoom, roomPicker } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { WebSocket } from 'ws'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const peers = new Map(),
  errors = []
const nicknames = new Map()
const count = (p, n) =>
  p
    .locator('.room-info .online')
    .filter({ hasText: n + '/6' })
    .waitFor()
const roster = (p) => p.getByRole('list', { name: '房间成员' })
const toggle = (p) => p.getByRole('button', { name: /房间成员/ })
const copy = (p) => p.locator('.room-copy')
const fallback = (p) => p.locator('.room-share-fallback [aria-label="房间链接"]')
const url = (n) => origin + '/#play/1/party/' + n
async function page(mobile) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: mobile ? { width: 320, height: 640 } : { width: 1100, height: 820 },
    isMobile: mobile,
    hasTouch: mobile,
  })
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', async (d) => {
    errors.push('Unexpected native dialog: ' + d.type())
    await d.dismiss()
  })
  // Delayed completion stands in for the browser's permission prompt.
  await p.addInitScript(() => {
    window.writes = []
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (link) => new Promise((ok, bad) => writes.push({ link, ok, bad })) },
    })
  })
  return p
}
async function register(i, inviteCode, p) {
  const data = {
    username: 'hidden-user-' + i,
    password: creationCode(),
    avatar: 2,
    inviteCode,
    ...(i === 0 ? { communityName: '一起玩' } : {}),
  }
  if (p) {
    const r = await p.request.post(origin + '/api/register', { headers: { origin }, data })
    assert.equal(r.status(), 200)
    const { alias, nickname } = (await r.json()).communities[0]
    nicknames.set(alias, nickname)
    if (i === 1) {
      const name = '风吹过山间云端野花盛开的五月清晨'
      assert.equal([...name].length, 16)
      const renamed = await p.request.post(origin + '/api/communities/1/nickname', {
        headers: { origin },
        data: { nickname: name },
      })
      assert.equal(renamed.status(), 200)
      nicknames.set(alias, name)
    }
    return alias
  }
  const r = await fetch(origin + '/api/register', {
    headers: { origin, 'content-type': 'application/json' },
    method: 'POST',
    body: JSON.stringify(data),
  })
  assert.equal(r.status, 200)
  const cookie = r.headers.get('set-cookie').split(';')[0]
  const peer = new WebSocket(origin.replace('http:', 'ws:') + '/api/communities/1/play/party/9', {
    headers: { origin, cookie },
  })
  peers.set(i, peer)
  await once(peer, 'message', { signal: AbortSignal.timeout(10000) })
  const { alias, nickname } = (await r.json()).communities[0]
  nicknames.set(alias, nickname)
  return alias
}
async function checkList(p, me, all) {
  const list = roster(p)
  await list.waitFor()
  const lines = await list.getByRole('listitem').allTextContents()
  assert.deepEqual(lines.sort(), all.map((n) => nicknames.get(n) + '#' + n + (n === me ? '我' : '')).sort())
  assert.doesNotMatch(lines.join(' '), /hidden-user-/)
  const fits = await list.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return (
      box.left >= 0 &&
      box.right <= innerWidth &&
      box.bottom <= innerHeight &&
      Array.from(el.children).every((li) => li.scrollWidth <= li.clientWidth + 1)
    )
  })
  assert.ok(fits, 'all six aliases must fit')
}
try {
  const a = await page(false),
    b = await page(true)
  const host = await register(0, code, a)
  const invite = (await (await a.request.get(origin + '/api/communities/1/invite')).json()).code
  const friend = await register(1, invite, b)
  await a.goto(url(9))
  await count(a, 1)
  const extra = await Promise.all([2, 3, 4, 5].map((i) => register(i, invite)))
  await b.goto(url(9))
  await Promise.all([count(a, 6), count(b, 6), b.locator('.party-game').waitFor()])
  await toggle(b).tap()
  await checkList(b, friend, [host, ...extra, friend])
  if (process.env.ROOM_SHOTS) await b.screenshot({ path: '/tmp/th-room-roster-mobile.png' })
  // Pinch zoom changes the visual viewport without changing the CSS media query.
  const cdp = await b.context().newCDPSession(b)
  const zoom = (pageScaleFactor) => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor })
  for (const [width, height] of [
    [320, 640],
    [568, 320],
    [640, 320],
    [375, 667],
  ]) {
    await zoom(1)
    await b.setViewportSize({ width, height })
    await zoom(2)
    await b.waitForFunction(() => {
      const v = visualViewport
      const seats = Array.from(document.querySelectorAll('.room-roster-panel li'))
      return (
        v.scale === 2 &&
        seats.length === 6 &&
        seats.every((li) => {
          const r = li.getBoundingClientRect()
          return (
            r.left >= v.offsetLeft - 1 &&
            r.right <= v.offsetLeft + v.width + 1 &&
            r.top >= v.offsetTop - 1 &&
            r.bottom <= v.offsetTop + v.height + 1 &&
            li.scrollWidth <= li.clientWidth + 1 &&
            li.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        })
      )
    })
    if (process.env.ROOM_SHOTS) await b.screenshot({ path: '/tmp/th-room-roster-zoom-' + width + '.png' })
    console.log('PASS', width, height, 'all six aliases readable at 200%')
  }
  await b.keyboard.press('Escape')
  await roster(b).waitFor({ state: 'hidden' })
  assert.ok(await toggle(b).evaluate((el) => el === document.activeElement))
  await b.keyboard.press('Enter')
  await roster(b).waitFor()
  await zoom(1)
  await b.setViewportSize({ width: 320, height: 640 })
  await toggle(a).click()
  await checkList(a, host, [host, ...extra, friend])
  if (process.env.ROOM_SHOTS) await a.screenshot({ path: '/tmp/th-room-roster-desktop.png' })
  // Registration hashes run in parallel, so socket creation order can vary.
  peers.get(2).close()
  await count(b, 5)
  await checkList(b, friend, [host, ...extra.slice(1), friend])
  await b.locator('.modal-heading h2').tap()
  await roster(b).waitFor({ state: 'hidden' })
  await a.keyboard.press('Escape')
  await roster(a).waitFor({ state: 'hidden' })
  await count(a, 5)
  await count(b, 5)
  assert.ok(await toggle(a).evaluate((el) => el === document.activeElement))
  await a.keyboard.press('Enter')
  await roster(a).waitFor()
  await a.keyboard.press('Escape')
  await roster(a).waitFor({ state: 'hidden' })
  console.log('PASS six matching avatars, self, live departures, outside tap, Enter and Escape')
  await copy(b).tap()
  await b.evaluate(() => writes[0].bad(new Error('denied')))
  await fallback(b).waitFor()
  assert.equal(await fallback(b).textContent(), url(9))
  await b.getByRole('button', { name: '收起链接', exact: true }).tap()
  await fallback(b).waitFor({ state: 'hidden' })
  await count(b, 5)

  // An open picker or roster takes precedence over the manual copy panel.
  await copy(b).tap()
  await b.evaluate(() => writes[1].bad(new Error('denied')))
  await fallback(b).waitFor()
  await roomPicker(b).tap()
  const rooms = b.getByRole('listbox')
  await rooms.waitFor()
  assert.equal(await rooms.getByRole('option').count(), 12)
  await b.keyboard.press('Escape')
  await rooms.waitFor({ state: 'hidden' })
  assert.ok(await fallback(b).isVisible())
  await toggle(b).tap()
  await roster(b).waitFor()
  await b.keyboard.press('Escape')
  await roster(b).waitFor({ state: 'hidden' })
  assert.ok(await fallback(b).isVisible())
  await b.keyboard.press('Escape')
  await fallback(b).waitFor({ state: 'hidden' })
  await count(b, 5)
  await b.keyboard.press('Escape')
  await b.locator('.game-dialog').waitFor({ state: 'detached' })
  await copy(a).click()
  await chooseRoom(a, 10)
  await count(a, 1)
  await a.evaluate(() => writes[0].ok())
  await wait(200)
  assert.equal(await copy(a).innerText(), '复制房间链接')
  await copy(a).click()
  await chooseRoom(a, 11)
  await count(a, 1)
  await a.evaluate(() => writes[1].bad(new Error('denied')))
  await wait(160)
  assert.equal(await fallback(a).count(), 0)
  await copy(a).click()
  await copy(a).click()
  await a.evaluate(() => {
    writes[3].ok()
    writes[2].bad(new Error('denied'))
  })
  await copy(a).filter({ hasText: '已复制' }).waitFor()
  assert.equal(await fallback(a).count(), 0)
  assert.deepEqual(await a.evaluate(() => writes.map((w) => w.link)), [9, 10, 11, 11].map(url))
  await copy(a).click()
  await a.getByRole('button', { name: '关闭', exact: true }).click()
  await a.locator('.modal').waitFor({ state: 'detached' })
  await a.evaluate(() => writes[4].bad(new Error('denied')))
  await wait(180)
  assert.equal(await fallback(a).count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS manual room link, Escape order, delayed success, delayed rejection, duplicate copy and post-close denial',
  )
} finally {
  for (const w of peers.values()) w.terminate()
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
