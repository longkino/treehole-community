// Two separate browser sessions. Only loopback, disposable accounts and data.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { WebSocket } from 'ws'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grants = [creationCode(), creationCode()]
const server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const errors = []
async function user(mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 360, height: 768 } : { width: 1240, height: 860 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
  })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  return page
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const posts = 'communities/1/posts'
const card = (p, content) => p.locator('.feed .post').filter({ hasText: content })
async function api(p, path, data) {
  const result = await p.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
  })
  assert.equal(result.status(), 200, path)
  return result.json()
}
async function register(page, name, code, founder = false) {
  await api(page, 'register', {
    username: name,
    avatar: 1,
    password: creationCode(),
    inviteCode: code,
    ...(founder && { communityName: name }),
  })
}
async function forbidden(page, id, override) {
  const me = await page.request.get(origin + '/api/me')
  const cookie = (await page.context().cookies()).find((c) => c.name === 'treehole')
  const ws = new WebSocket(
    origin.replace('http:', 'ws:') + '/api/communities/' + id + '/live',
    override || 'treehole.' + me.headers()['x-treehole-context'],
    { headers: { origin, cookie: 'treehole=' + cookie.value }, handshakeTimeout: 3000 },
  )
  const status = await new Promise((resolve, reject) => {
    ws.on('error', reject)
    ws.on('open', () => {
      ws.terminate()
      resolve(101)
    })
    ws.on('unexpected-response', (_, res) => {
      res.resume()
      resolve(res.statusCode)
    })
  })
  assert.equal(status, 403)
}
try {
  const [a, b, c] = await Promise.all([user(false), user(true), user(false)])
  await register(a, '沿岸过客', grants[0], true)
  const { code } = await api(a, 'communities/1/invite')
  await register(b, '林间小路', code)
  await register(c, '独立广场', grants[1], true)
  await forbidden(c, 1)
  await forbidden(b, 1, 'treehole.' + creationCode().slice(0, 22))
  console.log('PASS nonmembers and mismatched page contexts rejected')
  const events = []
  const live = []
  let reads = 0
  b.on('websocket', (ws) => {
    if (!ws.url().endsWith('/live')) return
    live.push(ws)
    ws.on('framereceived', ({ payload }) => events.push(JSON.parse(payload)))
  })
  b.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/' + posts) reads++
  })
  const publish = (content, category = '日常') => api(a, posts, { category, content })
  for (let i = 0; i < 43; i++) await publish('散步记录' + i)
  await Promise.all(
    [a, b].map(async (p) => {
      await p.goto(origin)
      await card(p, '散步记录42').waitFor()
    }),
  )
  await button(a, '写树洞').click()
  await a.getByLabel('树洞正文').fill('山顶的初雪')
  await button(a, '匿名发布').click()
  await card(b, '山顶的初雪').waitFor({ timeout: 5000 })
  assert.equal(live.length, 1)
  assert.equal(reads, 2)
  assert.equal(events.at(-1).type, 'post')
  assert.deepEqual(Object.keys(events.at(-1)).sort(), ['category', 'id', 'type'])
  console.log('PASS desktop publishes, phone follows without refresh or post text on the socket')
  await button(card(b, '山顶的初雪'), '查看评论').tap()
  await b.locator('.conversation[aria-busy=false]').waitFor()
  const draft = b.getByLabel('评论', { exact: true })
  await draft.fill('正在写的草稿')
  await button(card(a, '山顶的初雪'), '查看评论').click()
  await a.getByLabel('评论', { exact: true }).fill('可以看到日出吗')
  await button(a, '发送').click()
  await b.locator('.reply').filter({ hasText: '可以看到日出吗' }).waitFor({ timeout: 4000 })
  assert.equal(await draft.inputValue(), '正在写的草稿')
  await draft.fill('')
  await button(b, '关闭').tap()
  await button(a, '关闭').click()
  console.log('PASS incoming reply appears while phone draft survives')
  await button(b, '加载更多').tap()
  await b.locator('.posts[aria-busy=false]').waitFor()
  await b.evaluate(() => scrollTo(0, 700))
  const y = await b.evaluate(() => scrollY)
  assert.equal(await b.locator('.feed .post').count(), 44)
  const before = reads
  await publish('窗边的雪')
  await publish('一场冬雨')
  await b.locator('.live-notice button').waitFor()
  assert.equal(await b.evaluate(() => scrollY), y)
  assert.equal(reads, before)
  await b.locator('.live-notice button').tap()
  await card(b, '一场冬雨').waitFor()
  assert.equal(await b.locator('.feed .post').count(), 46)
  assert.equal(await b.evaluate(() => scrollY), 0)
  assert.equal(reads, before + 1)
  console.log('PASS scrolled reader keeps two pages and position, two new posts merged in one read')
  await b.evaluate(() => scrollTo(0, 620))
  await publish('回到页首自动更新')
  await b.locator('.live-notice button').waitFor()
  await b.evaluate(() => scrollTo(0, 0))
  await card(b, '回到页首自动更新').waitFor()
  assert.equal(await b.locator('.feed .post').count(), 47)
  await button(b, '提问').tap()
  await b.locator('.posts[aria-busy=false] .empty').waitFor()
  const filtered = reads
  await publish('筛选之外')
  await api(c, 'communities/2/posts', { content: '另一个社区的消息', category: '提问' })
  await b.waitForTimeout(650)
  assert.equal(reads, filtered)
  assert.equal(await b.locator('.live-notice').count(), 0)
  assert.equal(events.filter((e) => e.category === '提问').length, 0)
  await b.context().setOffline(true)
  await b.waitForFunction(() => !navigator.onLine)
  await publish('断线时的新帖', '提问')
  await b.context().setOffline(false)
  await card(b, '断线时的新帖').waitFor()
  assert.equal(live.length, 2)
  assert.equal(await b.locator('.feed .post').count(), 1)
  const closed = new Promise((resolve) => live.at(-1).once('close', resolve))
  await api(b, 'logout', {})
  await Promise.race([closed, b.waitForTimeout(4000).then(() => assert.fail('revocation did not close feed'))])
  await c.addInitScript(() => Object.defineProperty(window, 'WebSocket', { value: undefined }))
  await c.clock.install()
  await c.goto(origin)
  await card(c, '另一个社区的消息').waitFor()
  await api(c, 'communities/2/posts', { content: '网络不支持长连接', category: '日常' })
  const badge = c.waitForResponse((r) => r.url().includes('badge=1&heads=1'))
  await c.clock.fastForward(21000)
  await badge
  await card(c, '网络不支持长连接').waitFor()
  console.log('PASS existing badge request catches up without WebSocket')
  assert.deepEqual(errors, [])
  console.log('PASS category and community isolation, offline catch-up and logout closure')
} finally {
  await browser.close()
  server.close()
}
