// Measure returns to the same lobby with the browser clock held between user actions.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const page = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
})
const calls = [],
  errors = []
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
page.on('pageerror', (e) => errors.push(e.name))
const observed = async (name) => {
  const res = await page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/' + name))
  assert.equal(res.status(), 200)
  await res.finished()
  await page.waitForTimeout(130)
}
async function check(label, ...expected) {
  await page.waitForTimeout(150)
  assert.deepEqual(calls.splice(0).sort(), expected.sort(), label)
  assert.deepEqual(errors, [])
  console.log('PASS', label, expected.join(', ') || 'zero calls')
}

try {
  const account = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-budget',
      password: creationCode(),
      inviteCode: grant,
      avatar: 1,
      communityName: '本机大厅',
    },
  })
  assert.equal(account.status(), 200)
  const alpha = (await account.json()).communities[0].id
  await page.clock.install()
  await page.goto(origin + '/#play/' + alpha + '/party/5')
  await page.locator('.party-game').waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 2000))
  const reads = Promise.all(['notifications', 'rooms', 'scores'].map(observed))
  await click('关闭')
  await reads
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/')) calls.push(path.replace('/api/communities/', ''))
  })
  page.on('websocket', (ws) => calls.push('WS ' + new URL(ws.url()).pathname.replace('/api/communities/', '')))
  // Replay five rapid lobby visits against the same account and community.
  // Keep real UI clicks and sockets, and advance the client clock by 7.4s.

  for (let i = 0; i < 5; i++) {
    await page.locator('.game-library .row-party').click()
    await page.locator('.party-game').waitFor()
    await page.clock.fastForward(1480)
    await click('关闭')
    await page.locator('.game-dialog').waitFor({ state: 'detached' })
  }
  await check(
    'five games in 7.4 seconds without redundant lobby reads',
    ...Array(5).fill('WS ' + alpha + '/play/party/1'),
  )
  const refresh = observed('rooms')
  await page.clock.fastForward(3000)
  await refresh
  await check('room refresh still due at ten seconds', alpha + '/rooms')
  const second = Promise.all([observed('rooms'), observed('notifications')])
  await page.clock.fastForward(11_000)
  await second
  await check('next lobby refresh also updates unread badge', alpha + '/rooms', alpha + '/notifications')
  await click('切换社区')
  await click('管理邀请码')
  await page.getByLabel('当前邀请码').waitFor()
  await check('one invite read', alpha + '/invite')
  for (let i = 0; i < 3; i++) {
    await page.clock.fastForward(10_100)
    await page.waitForTimeout(220)
  }
  console.log('Lobby calls while showing invite for 30s', calls.length, ...calls)
  await check('no hidden lobby polls while managing the invitation')
  const resumed = Promise.all(['notifications', 'rooms'].map(observed))
  await click('关闭')
  await resumed
  await check('one catch-up on return, no extra scores', alpha + '/rooms', alpha + '/notifications')
  const baseline = process.argv.includes('--baseline')
  // When a game is the first action after idle, the covered panel should
  // refresh on return. Its previous snapshot isn't useful at launch.
  for (const key of ['Enter', 'Space', 'tap']) {
    const row = page.locator('.game-library .row-party')
    await row.focus()
    await page.clock.fastForward(181_000)
    await check('lobby stops after three minutes')
    if (key === 'tap') await row.tap()
    else await page.keyboard.press(key)
    await page.locator('.party-game').waitFor()
    await check(
      key + ' opens the game after idle',
      'WS ' + alpha + '/play/party/1',
      ...(baseline ? [alpha + '/rooms', alpha + '/notifications'] : []),
    )
    const back = Promise.all(['notifications', 'rooms', 'scores'].map(observed))
    await click('关闭')
    await back
    await check(
      'refresh stale lobby once after play',
      alpha + '/rooms',
      alpha + '/notifications',
      alpha + '/scores',
    )
  }
  await page.clock.resume()
  await page.goto('about:blank')
  await page.setViewportSize({ width: 1280, height: 920 })
  // Start a fresh page for the home shortcut so its separate five-minute
  // membership refresh is not due after the three preceding idle periods.
  const home = Promise.all([observed('posts'), observed('notifications')])
  await page.goto(origin)
  await home
  await check('home feed', '/api/me', alpha + '/posts', alpha + '/notifications', 'WS ' + alpha + '/live')
  const shortcut = page.locator('.game-list .row-party')
  await shortcut.waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1200))
  await page.clock.fastForward(181_000)
  await check('feed idle')
  await shortcut.press('Enter')
  await page.locator('.game-dialog .online').waitFor()
  await check(
    'home shortcut after idle',
    'WS ' + alpha + '/play/party/1',
    ...(baseline ? [alpha + '/posts', alpha + '/notifications'] : []),
  )
  await click('关闭')
  await page.locator('.game-dialog').waitFor({ state: 'detached' })
  await check('resume feed badge and subscription', alpha + '/notifications', 'WS ' + alpha + '/live')
  if (!baseline) {
    // A finger can start on the shortcut and slide off it. An abandoned
    // press must not leave the feed or its badge permanently suspended.
    await page.clock.fastForward(181_000)
    const box = await shortcut.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(1, 1)
    await page.mouse.up()
    assert.equal(await page.locator('.game-dialog').count(), 0)
    await check('cancelled press costs no socket or immediate reads')
    const badge = observed('notifications')
    await page.clock.fastForward(20_100)
    await badge
    await check('badge still refreshes after cancellation', alpha + '/notifications')
    await page.clock.fastForward(10_100)
    await check('no timed feed refresh after cancellation')
    const feed = observed('posts')
    await click('刷新树洞')
    await feed
    await check('manual refresh after cancellation', alpha + '/posts')
  }
  await page.clock.resume()
} finally {
  await browser.close()
  server.close()
}
