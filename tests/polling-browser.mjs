// Real Chromium and SQLite, virtual browser time. Set POLLING_BASELINE=1 to
// measure an older build without requiring it to satisfy the new call budgets.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const baseline = process.env.POLLING_BASELINE === '1'
const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
const errors = []
const counts = {}
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const click = (name) =>
  button(name).evaluate((button) => {
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    button.click()
  })
let limited = ''
page.on('pageerror', (e) => errors.push(e.name))
page.on('request', (req) => {
  const { pathname } = new URL(req.url())
  if (!pathname.startsWith('/api/')) return
  const key = /\/posts\/\d+$/.test(pathname) ? 'detail' : pathname.split('/').at(-1)
  counts[key] = (counts[key] ?? 0) + 1
})
await page.route('**/*', (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== origin) return route.abort()
  if (limited && url.pathname.endsWith('/' + limited))
    return route.fulfill({ status: 429, headers: { 'Retry-After': '90' }, json: { error: '请稍后重试' } })
  return route.continue()
})
// Wait for the browser to consume each response before advancing to the next tick.
await page.addInitScript(() => {
  const fetch = window.fetch
  const pending = new Set()
  window.fetch = (...args) => {
    const call = fetch(...args)
    const body = call.then((res) => res.clone().text()).catch(() => {})
    pending.add(body)
    body.finally(() => pending.delete(body))
    return call
  }
  window.flushRequests = async () => {
    while (pending.size) await Promise.all([...pending])
  }
})
async function settle() {
  await page.evaluate(() => window.flushRequests())
  await page.waitForTimeout(30)
}
async function advance(seconds) {
  while (seconds > 0) {
    const step = Math.min(seconds, 10)
    await page.clock.fastForward(step * 1000)
    await settle()
    seconds -= step
  }
}
function total() {
  return Object.values(counts).reduce((a, b) => a + b, 0)
}
function report(label) {
  console.log(label, total(), JSON.stringify(counts))
  for (const key of Object.keys(counts)) delete counts[key]
}
async function hidden(value) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, value)
  await settle()
}
async function focus() {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await settle()
}
try {
  const registration = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-poll',
      password: creationCode(),
      avatar: 2,
      inviteCode: grant,
      communityName: '安静的小屋',
    },
  })
  assert.equal(registration.status(), 200)
  const { id } = (await registration.json()).communities[0]
  const post = await page.request.post(origin + '/api/communities/' + id + '/posts', {
    headers: { origin },
    data: { content: '看一看轮询', category: '日常' },
  })
  assert.equal(post.status(), 200)
  const start = Date.now()
  await page.clock.install({ time: new Date(start) })
  await page.goto(origin)
  await page.locator('.post').waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1500))
  await settle()
  report('initial')
  await advance(300)
  if (!baseline) assert.ok(!counts.me && !counts.posts && total() <= 10)
  report('home idle 5m')
  await advance(120)
  if (!baseline) assert.equal(total(), 0)
  report('home still idle +2m')
  await page.mouse.click(5, 5)
  await settle()
  if (!baseline) assert.ok(counts.notifications && !counts.posts)
  report('first input')
  await advance(5)
  for (let n = 0; n < 6; n++) await focus()
  if (!baseline) assert.ok(!counts.posts && total() <= 3)
  report('six successive focus events')
  await hidden(true)
  await advance(60)
  assert.equal(total(), 0)
  await hidden(false)
  await focus()
  if (!baseline) assert.ok(!counts.posts && total() <= 3)
  report('back from hidden tab')
  await click('查看评论')
  await page.locator('.conversation[aria-busy="false"]').waitFor()
  await page.getByLabel('评论', { exact: true }).fill('写好后离开一会儿')
  await settle()
  report('opened detail')
  await advance(300)
  if (!baseline) assert.ok(counts.detail && total() <= 10)
  report('detail idle 5m')
  await click('发送')
  await page.locator('.reply').filter({ hasText: '写好后离开一会儿' }).waitFor()
  await settle()
  assert.equal(counts.comments, 1)
  if (!baseline) assert.equal(counts.detail, 1, 'refresh the comments once, after submission')
  report('send a draft after 5m')
  await advance(200)
  report('detail idle again')
  await click('关闭')
  await page.locator('.modal').waitFor({ state: 'detached' })
  await settle()
  if (!baseline) assert.ok(!counts.detail, 'closing an idle detail should not re-read it')
  report('close idle detail')
  await click('摸鱼游戏')
  await page.locator('.game-library').waitFor()
  await settle()
  report('opened game lobby')
  await advance(300)
  if (!baseline) assert.ok(counts.rooms && total() <= 15)
  report('lobby idle 5m')
  await advance(120)
  if (!baseline) assert.equal(total(), 0)
  report('lobby still idle +2m')
  await focus()
  if (!baseline) assert.ok(counts.rooms && counts.notifications)
  report('returned to game lobby')
  await page.context().setOffline(true)
  await advance(60)
  if (!baseline) assert.equal(total(), 0)
  report('offline 1m')
  await page.context().setOffline(false)
  await settle()
  await click('树洞广场')
  await page.locator('.post').waitFor()
  await settle()
  report('online again')
  limited = 'notifications'
  await advance(20)
  assert.ok(counts.notifications)
  report('first notification 429')
  await advance(80)
  if (!baseline) assert.ok(!counts.notifications)
  report('during Retry-After')
  limited = ''
  await advance(10)
  if (!baseline) assert.equal(counts.notifications, 1)
  report('after Retry-After')
  await click('通知')
  await page.locator('.notifications-panel').waitFor()
  await settle()
  assert.equal(counts.notifications, 1)
  report('explicit notification open')
  limited = 'posts'
  await click('树洞广场')
  await page.getByText('请稍后重试', { exact: true }).waitFor()
  await settle()
  assert.equal(counts.posts, 1)
  report('first feed request 429')
  await advance(80)
  if (!baseline) assert.ok(!counts.posts)
  report('during feed Retry-After')
  limited = ''
  await advance(10)
  if (!baseline) {
    assert.ok(!counts.posts, 'feed deadline alone must not cause a read')
    await click('刷新树洞')
    await page.locator('.post').waitFor()
    await settle()
    assert.equal(counts.posts, 1)
  }
  report('after feed Retry-After and manual refresh')
  await advance(200)
  const logout = await page.request.post(origin + '/api/logout', { headers: { origin }, data: {} })
  assert.equal(logout.status(), 200)
  await focus()
  await page.locator('.entry-login').waitFor()
  assert.equal(await page.locator('.feed, .notifications-panel').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS expired session hidden on wake')
} catch (err) {
  console.error(
    'Calls on failure',
    counts,
    errors,
    await page
      .locator('body')
      .innerText()
      .then((text) => text.slice(0, 80)),
  )
  throw err
} finally {
  await browser.close()
  server.close()
}
