// Close in the same task as the first roll. The new score has to come from the next lobby refresh.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { chooseRoom } from './room-picker.mjs'
const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const page = await browser.newPage({ viewport: { width: 375, height: 740 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(8000)
const base = origin + '/api/communities/1/'
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const enter = async () => {
  await page.locator('.game-library .row-party').click()
  await page.locator('.party-game').waitFor()
}
// The Phaser scene needs animation frames to boot and present the first turn.
// Keep the lobby timers deterministic, including the exact Retry-After boundary.
async function start() {
  await enter()
  const frame = async (phase) => {
    const view = page.locator('canvas.party-game[data-phase=' + phase + ']')
    const deadline = Date.now() + 5000
    while (!(await view.isVisible())) {
      assert.ok(Date.now() < deadline, 'scene did not reach ' + phase)
      await page.clock.runFor(50)
      await wait(25)
    }
    return view
  }
  await (await frame('ready')).press('Enter')
  await frame('roll')
}
const score = page.locator('.game-library .row-party .game-stats>span').last()
const show = (value) => score.filter({ hasText: '最佳 ' + value }).waitFor()
const advance = async (ms) => {
  await page.clock.fastForward(ms)
  await wait(180)
}
let count = 0,
  limited = false
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  if (url.href === base + 'scores') {
    count++
    if (limited)
      return r.fulfill({ status: 429, headers: { 'Retry-After': '42' }, json: { error: '请稍后再试' } })
  }
  return r.continue()
})
async function until(fn) {
  const until = Date.now() + 5000
  while (Date.now() < until) {
    if (fn()) return
    await wait(15)
  }
  throw Error('Missing game state ' + fn)
}
try {
  const r = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-lobby',
      password: creationCode(),
      avatar: 1,
      inviteCode: code,
      communityName: '本机测试',
    },
  })
  assert.equal(r.status(), 200)
  await page.clock.install()
  await page.goto(origin + '/#play/1/party/1')
  await page.locator('.party-game').waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1400))
  await click('关闭')
  await show(0)
  assert.equal(count, 1)
  await enter()
  await chooseRoom(page, 2)
  await page.locator('.party-game').waitFor()
  await click('关闭')
  await advance(10500)
  assert.equal(count, 1)
  console.log('PASS idle room changes and cooldown, no score refresh')
  await click('树洞广场')
  await click('摸鱼游戏')
  await until(() => count === 2)
  await wait(100)
  const readAt = await page.evaluate(() => Date.now())
  await start()
  // A single task prevents receipt of a score frame between the click and close.
  await page
    .getByRole('button', { name: '关闭', exact: true })
    .first()
    .evaluate((close) => {
      const canvas = document.querySelector('canvas.party-game')
      canvas.focus()
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
      close.click()
    })
  await page.locator('.game-dialog').waitFor({ state: 'detached' })
  let final
  const end = Date.now() + 5000
  do {
    await wait(40)
    final = (await (await page.request.get(base + 'scores')).json()).party
  } while (!final && Date.now() < end)
  assert.ok(final > 0)
  await show(0)
  // The cooldown begins on the score request, before the scene's first frame.
  await advance(readAt + 5000 - (await page.evaluate(() => Date.now())))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await advance(4900)
  assert.equal(count, 2)
  await advance(200)
  await show(final)
  assert.equal(count, 3)
  console.log('PASS roll on immediate return, one read after 10s, saved and shown', final)
  await start()
  await chooseRoom(page, 3)
  await page.locator('.party-game').waitFor()
  await advance(11000)
  assert.equal(count, 3)
  limited = true
  const throttle = page.waitForResponse((r) => r.url() === base + 'scores' && r.status() === 429)
  await click('关闭')
  // The cooldown starts after the browser receives the response, not when
  // the network handler first observes the request. Keep virtual time frozen.
  assert.equal(await (await throttle).finished(), null)
  assert.equal(count, 4)
  limited = false
  await enter()
  await click('关闭')
  await advance(41900)
  assert.equal(count, 4)
  await advance(200)
  await until(() => count === 5)
  assert.equal(count, 5)
  await advance(30000)
  assert.equal(count, 5)
  await show(final)
  await start()
  await click('关闭')
  await click('切换社区')
  await click('管理邀请码')
  await page.getByLabel('当前邀请码').waitFor()
  await advance(20000)
  assert.equal(count, 5)
  await click('关闭')
  await until(() => count === 6)
  await advance(30000)
  assert.equal(count, 6)
  console.log('PASS invitation covers deferred read and allows one catch-up')
  assert.deepEqual(errors, [])
  console.log('PASS paused while in room, Retry-After preserved across room visits, no recurring score poll')
} catch (e) {
  console.error('During test', count, errors, await page.locator('.game-dialog').allTextContents())
  throw e
} finally {
  await browser.close()
  server.close()
}
