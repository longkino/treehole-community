// One loopback browser page with a virtual clock. Run after a local build.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { mkdtempDisposableSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempDisposableSync(join(tmpdir(), 'treehole-refresh-'))
const grants = [creationCode(), creationCode()]
const dbPath = join(dir.path, 'local.sqlite')
const server = createLocalServer({ dbPath, creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const db = new DatabaseSync(dbPath)
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const page = await browser.newPage({ viewport: { width: 375, height: 740 }, reducedMotion: 'reduce' })
const requests = [],
  errors = []
let limited = '',
  failScore = false
page.on('pageerror', (e) => errors.push(e.name))
page.on('request', (r) => {
  const u = new URL(r.url())
  if (!u.pathname.startsWith('/api/')) return
  requests.push(
    u.pathname.replace(/^\/api\/(communities\/)?/, '') + (u.searchParams.has('badge') ? '?badge' : ''),
  )
})
await page.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  if (limited && url.pathname.endsWith('/' + limited))
    return r.fulfill({ status: 429, headers: { 'Retry-After': '90' }, json: { error: '请稍后再试' } })
  if (failScore && url.pathname.endsWith('/scores'))
    return r.fulfill({ status: 503, json: { error: '暂时不可用' } })
  return r.continue()
})
await page.addInitScript(() => {
  const nativeFetch = window.fetch,
    pending = new Set()
  window.fetch = (...args) => {
    const promise = nativeFetch(...args),
      body = promise.then((r) => r.clone().text()).catch(() => {})
    pending.add(body)
    body.finally(() => pending.delete(body))
    return promise
  }
  window.settle = async () => {
    while (pending.size) await Promise.all([...pending])
  }
})
async function flush() {
  await page.waitForTimeout(60)
  await page.evaluate(() => window.settle())
  await page.waitForTimeout(110)
}
const button = (name) => page.getByRole('button', { name, exact: true }).first()
async function click(name) {
  await button(name).click()
  await flush()
}
async function advance(ms) {
  await page.clock.fastForward(ms)
  await flush()
}
async function hidden(value) {
  await page.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: v })
    document.dispatchEvent(new Event('visibilitychange'))
    if (!v) window.dispatchEvent(new Event('focus'))
  }, value)
  await flush()
}
async function account(index) {
  const response = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-refresh-' + index,
      password: creationCode(),
      avatar: 1,
      inviteCode: grants[index],
      communityName: '大厅' + index,
    },
  })
  assert.equal(response.status(), 200)
  return (await response.json()).communities[0]
}
function check(label, kind, ...expected) {
  const actual = requests.splice(0).filter((x) => kind.test(x))
  assert.deepEqual(actual.sort(), expected.sort(), label)
  console.log('PASS', label, actual.join(', ') || 'zero')
}
const inbox = /notifications/
const scores = /scores/
const showScore = async (value) => {
  const score = page.locator('.game-library .row-party .game-stats>span').last()
  await score.filter({ hasText: '最佳 ' + value }).waitFor()
}
async function game(duration) {
  await page.locator('.game-library .row-party').click()
  await page.locator('.game-dialog').waitFor()
  await advance(duration)
  await click('关闭')
  await page.locator('.game-dialog').waitFor({ state: 'detached' })
}
try {
  const first = await account(0)
  db.prepare("INSERT INTO arcade_scores VALUES(?,?,'party',128)").run(first.id, first.alias)
  await page.clock.install()
  await page.goto(origin)
  await page.locator('.feed').waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1200))
  await flush()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await flush()
  requests.length = 0
  await advance(19900)
  await click('通知')
  await page.locator('.notifications-panel').waitFor()
  await advance(130)
  check('manual list read 100ms before tick', inbox, '1/notifications')
  await advance(19800)
  check('list not due 19.93s after manual read', inbox)
  await advance(100)
  check('list refresh follows manual read by 20s', inbox, '1/notifications')
  await click('通知')
  limited = 'notifications'
  await click('通知')
  await page.locator('.notifications-error').waitFor()
  check('manual list rate limited', inbox, '1/notifications')
  const retry = page.locator('.notifications-error button')
  assert.equal(await retry.isDisabled(), true)
  assert.equal(await retry.innerText(), '90 秒后重试')
  await advance(1000)
  assert.equal(await retry.innerText(), '89 秒后重试')
  await retry.evaluate((button) => button.click())
  await hidden(true)
  await advance(88950)
  await hidden(false)
  check('retry and visibility events obey Retry-After', inbox)
  limited = ''
  await advance(100)
  check('open panel recovers at 90s with full list', inbox, '1/notifications')
  assert.equal(await page.locator('.notifications-error').count(), 0)
  await click('通知')
  failScore = true
  await click('摸鱼游戏')
  await showScore('—')
  check('temporary score error', scores, '1/scores')
  failScore = false
  await advance(19900)
  check('score retry respects backoff', scores)
  await advance(130)
  check('score retry recovers', scores, '1/scores')
  await showScore('128')
  await advance(25_000)
  check('no recurring score poll after success', scores)
  limited = 'scores'
  await game(11000)
  check('score rate limited after leaving a game', scores, '1/scores')
  await game(1100)
  await advance(10000)
  check('backoff survives another visit to the game', scores)
  limited = ''
  await page.context().setOffline(true)
  await flush()
  await advance(90000)
  check('offline even past the retry deadline', /.*/)
  await hidden(true)
  await page.context().setOffline(false)
  await flush()
  check('online in a hidden tab', /.*/)
  await hidden(false)
  check('visible after deadline', scores, '1/scores')
  await showScore('128')
  await hidden(true)
  await page.context().clearCookies()
  await account(1)
  await page.evaluate(() => {
    const bus = new BroadcastChannel('treehole-session')
    const signal = 'in:' + Date.now()
    window.dispatchEvent(new StorageEvent('storage', { key: 'treehole-session', newValue: signal }))
    bus.postMessage(signal)
    bus.close()
  })
  await flush()
  check('two login signals refresh the profile once while hidden', /.*/, 'me')
  assert.equal(await page.locator('.game-library, .notifications-panel').count(), 0)
  await hidden(false)
  check('new account on resume', /.*/, '2/notifications?badge', '2/posts')
  await click('摸鱼游戏')
  check('new community loads its own scores', scores, '2/scores')
  await showScore('0')
  for (let i = 0; i < 3; i++) {
    await click('树洞广场')
    await page.locator('.feed').waitFor()
    await advance(450)
    await click('摸鱼游戏')
    await showScore('0')
  }
  check('three returns in 1.35s share the latest lobby snapshot', /.*/, '2/posts', '2/posts', '2/posts')
  await advance(8700)
  check('returning does not reset the room timer', /.*/, '2/rooms')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error('Recent requests', requests, errors)
  throw e
} finally {
  await browser.close()
  server.close()
  db.close()
  dir.remove()
}
