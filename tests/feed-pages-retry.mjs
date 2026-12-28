// One in-memory SQLite store and one browser page. Failed fetches use the local route only.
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
  viewport: { width: 375, height: 740 },
  locale: 'zh-CN',
  hasTouch: true,
  isMobile: true,
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(20000)
const calls = [],
  findings = [],
  errors = []
let fault = 0
const path = '/api/communities/1/posts'
page.on('pageerror', (e) => errors.push(e.name))
await page.route('**/*', (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== origin) return route.abort()
  if (url.pathname === path && route.request().method() === 'GET') {
    calls.push(Object.fromEntries(url.searchParams))
    if (fault) {
      const status = fault
      fault = 0
      return route.fulfill({
        status,
        headers: status === 429 ? { 'Retry-After': '60' } : {},
        json: { error: '请稍后重试' },
      })
    }
  }
  return route.continue()
})
const btn = (name, root = page) => root.getByRole('button', { name, exact: true }).first()
const tap = async (name, root) => {
  await btn(name, root).tap()
  await idle()
}
const rows = page.locator('.feed .post')
const dialog = page.getByRole('dialog')
const retry = page.locator('.posts .empty button')
const position = () => page.evaluate(() => scrollY)
const idle = async () => {
  await page.waitForTimeout(120)
  await page.locator('.posts[aria-busy=false]').waitFor()
}
const step = async (ms) => {
  await page.clock.fastForward(ms)
  await idle()
}
function record(name, ok, data) {
  console.log(ok ? 'PASS' : 'OBSERVED', name, JSON.stringify(data))
  if (!ok) findings.push(name)
}
async function api(context, path, data) {
  const response = await context.request.fetch(origin + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
  })
  assert.equal(response.status(), 200)
  return response.json()
}
async function failedNext(status = 503) {
  fault = status
  await tap('加载更多')
  await retry.waitFor()
  return calls.at(-1)
}
async function retryNext(name, expected, previous) {
  const before = await position(),
    start = calls.length
  await retry.tap()
  await idle()
  const after = await position(),
    added = calls.slice(start)
  const count = await rows.count()
  record(
    name,
    count === expected &&
      Math.abs(after - before) < 90 &&
      added.length === 1 &&
      JSON.stringify(added[0]) === JSON.stringify(previous),
    { before, after, count, previous, added },
  )
}
try {
  await api(page, '/api/register', {
    username: '青竹',
    password: creationCode(),
    inviteCode: grant,
    avatar: 1,
    communityName: '散步群',
  })
  const friend = await browser.newContext()
  const invite = await api(page, '/api/communities/1/invite')
  await api(friend, '/api/register', {
    username: '湖边',
    password: creationCode(),
    inviteCode: invite.code,
    avatar: 2,
  })
  // Split the four pages across both members within the normal per-user write budget.
  for (let i = 1; i <= 125; i++)
    await api(i % 2 ? page : friend, path, {
      category: i <= 3 ? '提问' : '日常',
      content: '散步笔记第' + i + '篇',
    })
  await api(friend, path + '/1/comments', { content: '我也想去散步' })
  await page.clock.install()
  await page.goto(origin)
  await rows.first().waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1100))
  assert.equal(await rows.count(), 40)
  assert.equal(calls.at(-1).limit, '40')
  await tap('加载更多')
  assert.equal(await rows.count(), 80)
  const latest = await failedNext()
  await retryNext('retry page 3 with the original cursor', 120, latest)
  await tap('树洞广场')
  await tap('加载更多')
  await tap('加载更多')
  assert.equal(await rows.count(), 120)
  const countBefore = calls.length
  await rows.nth(116).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const near = await position()
  await tap('查看评论', rows.nth(116))
  await dialog.locator('.conversation[aria-busy=false]').waitFor()
  const reply = dialog.getByLabel('评论', { exact: true })
  await reply.fill('走过小桥就到啦。')
  await page.context().setOffline(true)
  await step(12000)
  await page.context().setOffline(false)
  await idle()
  assert.equal(await reply.inputValue(), '走过小桥就到啦。')
  await tap('关闭', dialog)
  await tap('继续写', dialog)
  assert.equal(await reply.inputValue(), '走过小桥就到啦。')
  await tap('关闭', dialog)
  await tap('放弃', dialog)
  const back = await position()
  record(
    'detail, offline, draft prompt and return',
    calls.length === countBefore && (await rows.count()) === 120 && Math.abs(near - back) < 200,
    { near, back, count: await rows.count() },
  )
  await tap('通知')
  const notice = page.locator('.notification-item').filter({ hasText: '我也想去散步' }).first()
  await notice.waitFor()
  const fromNotice = await position()
  await notice.tap()
  await dialog.locator('.reply-target').waitFor()
  await tap('关闭', dialog)
  record(
    'return from notification keeps loaded feed',
    (await rows.count()) === 120 &&
      calls.length === countBefore &&
      Math.abs((await position()) - fromNotice) < 20,
    { fromNotice, after: await position(), count: await rows.count() },
  )
  await tap('排序方式')
  await tap('最受欢迎')
  await tap('加载更多')
  const hot = await failedNext()
  await retryNext('retry hot page 3 with the same offset', 120, hot)
  await tap('树洞广场')
  await tap('加载更多')
  assert.equal(await rows.count(), 80)
  const liveCursor = calls.at(-1)
  const offlineStart = calls.length
  await page.context().setOffline(true)
  await page.waitForFunction(() => navigator.onLine === false)
  await tap('加载更多')
  await retry.waitFor()
  await retry.tap()
  await idle()
  record('offline clicks issue no GET', calls.length === offlineStart, calls.slice(offlineStart))
  await page.context().setOffline(false)
  await idle()
  record(
    'reconnect preserves page 2',
    calls.length === offlineStart && (await rows.count()) === 80 && (await retry.isVisible()),
    { count: await rows.count(), after: calls.slice(offlineStart) },
  )
  if (await retry.isVisible()) {
    const start = calls.length
    await retry.tap()
    await idle()
    record(
      'reconnecting retries the next page only once',
      (await rows.count()) === 120 &&
        calls.length === start + 1 &&
        calls.at(-1).beforeId === '46' &&
        liveCursor.beforeId === '86',
      calls.slice(start),
    )
  }
  await tap('树洞广场')
  await tap('打开搜索')
  const input = page.getByLabel('搜索树洞', { exact: true })
  async function searchFor(text) {
    // Use the actual query response to separate the debounce and render.
    // Before it arrives the previous page can also be aria-busy=false.
    const ready = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === path && url.searchParams.get('q') === text && response.ok()
    })
    await input.fill(text)
    await step(500)
    assert.equal(await (await ready).finished(), null)
    await rows.first().waitFor()
    await idle()
  }
  await searchFor('散步')
  const limited = await failedNext(429)
  assert.ok(await retry.isDisabled())
  const before = calls.length
  await step(59000)
  record('no search before Retry-After', calls.length === before, calls.slice(before))
  await step(1000)
  record(
    'deadline never auto-replaces page 2 with page 1',
    calls.length === before && (await retry.isVisible()) && (await retry.isEnabled()),
    calls.slice(before),
  )
  if (await retry.isVisible()) await retryNext('retry limited page 2', 80, limited)
  await searchFor('笔记')
  assert.equal(await rows.count(), 40)
  await failedNext()
  const edits = calls.length
  await searchFor('第65篇')
  record(
    'edited search drops stale page cursor',
    calls.length === edits + 1 &&
      calls.at(-1).q === '第65篇' &&
      !calls.at(-1).beforeId &&
      !calls.at(-1).offset &&
      (await rows.count()) === 1,
    calls.slice(edits),
  )
  await tap('树洞广场')
  await tap('加载更多')
  await failedNext()
  await tap('提问', page.locator('.filters'))
  record(
    'new topic starts without stale cursor',
    (await rows.count()) === 3 && !calls.at(-1).beforeId && !calls.at(-1).offset,
    calls.at(-1),
  )
  await tap('日常', page.locator('.filters'))
  await tap('排序方式')
  await tap('最受欢迎')
  await tap('打开搜索')
  await searchFor('笔记')
  const filtered = calls.at(-1)
  assert.equal(filtered.q, '笔记')
  assert.equal(filtered.category, '日常')
  assert.equal(filtered.sort, 'hot')
  await tap('加载更多')
  assert.equal(calls.at(-1).offset, '40')
  const contents = () => rows.locator('.content').allTextContents()
  const loaded = await contents()
  assert.equal(loaded.length, 80)
  const incoming = '散步笔记新的一篇'
  await api(friend, path, { category: '日常', content: incoming })
  const start = calls.length
  await step(65_000)
  assert.equal(calls.length, start)
  fault = 503
  await tap('刷新树洞')
  assert.deepEqual(await contents(), loaded, 'a refresh error must preserve both pages')
  assert.deepEqual(calls.slice(start), [filtered])
  await tap('重试', page.locator('.feed'))
  assert.deepEqual(calls.slice(start), [filtered, filtered])
  assert.equal(await rows.count(), 40)
  assert.equal((await contents())[0], incoming)
  assert.equal(await input.inputValue(), '笔记')
  assert.equal(await page.locator('.filters [aria-pressed=true]').innerText(), '日常')
  for (const count of [80, 120, 123]) {
    await tap('加载更多')
    assert.equal(await rows.count(), count)
  }
  assert.equal(new Set(await contents()).size, 123)
  assert.equal(await btn('加载更多').count(), 0)
  await page.getByText('已经到底啦', { exact: true }).waitFor()
  console.log('PASS manual refresh retries the same filters, keeps failed pages and loads all 123 posts once')
  assert.deepEqual(errors, [])
  assert.deepEqual(findings, [])
} finally {
  await browser.close()
  server.close()
}
