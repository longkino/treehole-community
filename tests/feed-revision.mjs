// Capture a real SQLite list response, complete changes in the mobile UI,
// then deliver that old response. No requests leave the loopback server.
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
const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 375, height: 780 },
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
})
const errors = []
let lists = 0
page.on('pageerror', (e) => errors.push(e.name))
page.on('request', (r) => {
  if (r.method() === 'GET' && r.url().startsWith(origin + '/api/communities/1/posts?')) lists++
})
await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
const name = (i) => '沿海散步第' + i + '天'
const rows = page.locator('.feed .post')
const card = (i) => rows.filter({ hasText: name(i) })
const button = (scope, label) => scope.getByRole('button', { name: label, exact: true }).first()
const tap = (scope, label) => button(scope, label).tap()
const idle = () => page.locator('.posts[aria-busy=false]').waitFor()
const busy = () => page.locator('.posts[aria-busy=true]').waitFor()
const listPath = origin + '/api/communities/1/posts?*'

async function seed(path, data) {
  const res = await page.request.post(origin + '/api/' + path, { data, headers: { origin }, maxRedirects: 0 })
  assert.equal(res.status(), 200, path)
}
async function hold(trigger) {
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(
    listPath,
    async (route) => {
      try {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        pending.resolve(route.request())
        await release.promise
        await route.fulfill({ response })
      } catch (error) {
        pending.reject(error)
      }
    },
    { times: 1 },
  )
  await trigger()
  await busy()
  const request = await pending.promise
  return async () => {
    release.resolve()
    const response = await request.response()
    assert.equal(response?.status(), 200, 'held snapshot must reach the browser')
    await response.finished()
    await page.waitForTimeout(150)
  }
}
async function holdRefresh() {
  await page.evaluate(() => window.scrollTo(0, 0))
  return hold(() => tap(page, '刷新树洞'))
}
async function remove(i) {
  await tap(card(i), '更多操作')
  await tap(card(i), '删除树洞')
  await tap(card(i), '确认删除')
  await card(i).waitFor({ state: 'detached' })
}
async function home(i) {
  await tap(page, '树洞广场')
  await card(i).waitFor()
  await idle()
}
async function total(n) {
  await tap(page, '展开侧栏')
  const panel = page.getByRole('dialog', { name: '树洞', exact: true })
  await panel.waitFor()
  assert.ok((await page.locator('.community-info .hint').textContent()).includes(n + ' 条树洞'))
  await tap(panel, '关闭')
  await panel.waitFor({ state: 'detached' })
}
try {
  await seed('register', {
    username: 'local-feed',
    password: creationCode(),
    avatar: 2,
    communityName: '步道',
    inviteCode: grant,
  })
  for (let i = 1; i <= 45; i++) await seed('communities/1/posts', { category: '日常', content: name(i) })
  await page.goto(origin)
  await card(45).waitFor()
  await idle()

  const before = lists
  const first = await holdRefresh()
  await button(page, '刷新树洞').evaluate((el) => el.click())
  assert.equal(await rows.count(), 40)
  await tap(card(45), '点赞')
  await button(card(45), '取消点赞').waitFor()
  await tap(card(45), '收藏')
  await button(card(45), '取消收藏').waitFor()
  await tap(card(45), '查看评论')
  await page.locator('.conversation[aria-busy=false]').waitFor()
  await page.getByLabel('评论', { exact: true }).fill('明天继续走到灯塔吧')
  await tap(page, '发送')
  await page.locator('.detail-dialog .reply').waitFor()
  await tap(page, '关闭')
  await first()
  await idle()
  assert.equal(await button(card(45), '取消点赞').count(), 1)
  assert.equal(await button(card(45), '取消收藏').count(), 1)
  assert.equal(await button(card(45), '查看评论').innerText(), '1')
  assert.equal(lists, before + 1, 'a stale feed must not force an additional refresh')
  console.log('PASS confirmed like, bookmark and comment survive one late refresh')

  await tap(page, '我的收藏')
  await idle()
  await button(card(45), '取消收藏').waitFor()
  const bookmark = await holdRefresh()
  await tap(card(45), '取消收藏')
  await card(45).waitFor({ state: 'detached' })
  await bookmark()
  await idle()
  assert.equal(await rows.count(), 0)
  await total(45)
  console.log('PASS unsaved post stays out of Saved, total unchanged')

  await home(45)
  const deletion = await holdRefresh()
  await remove(45)
  await deletion()
  await idle()
  assert.equal(await card(45).count(), 0)
  await total(44)
  console.log('PASS deleted post not restored by old list')

  await home(44)
  const more = await hold(() => tap(page, '加载更多'))
  await remove(44)
  await tap(card(43), '点赞')
  await button(card(43), '取消点赞').waitFor()
  await more()
  await idle()
  assert.equal(await rows.count(), 43)
  assert.equal(await card(44).count(), 0)
  assert.equal(await card(1).count(), 1)
  assert.equal(await button(card(43), '取消点赞').count(), 1)
  await total(43)
  console.log('PASS pending next page appends unseen items and preserves earlier mutations')

  await home(43)
  const olderPage = await hold(() => tap(page, '加载更多'))
  await tap(page, '写树洞')
  await page.getByLabel('树洞正文').fill(name(46))
  await tap(page, '匿名发布')
  await card(46).waitFor()
  await idle()
  await olderPage()
  await idle()
  assert.equal(await card(46).count(), 1)
  assert.equal(await rows.count(), 40)
  assert.equal(await card(1).count(), 0)
  await total(44)
  console.log('PASS publication supersedes the previous pagination request')

  const outdated = await holdRefresh()
  const topic = await hold(() => tap(page.locator('.filters'), '提问'))
  await outdated()
  assert.equal(await page.locator('.posts').getAttribute('aria-busy'), 'true')
  await topic()
  await idle()
  assert.equal(await rows.count(), 0)
  const interrupted = await holdRefresh()
  await page.context().setOffline(true)
  await tap(page.locator('.filters'), '日常')
  await page.locator('.feed .empty').filter({ hasText: '网络连接失败' }).waitFor()
  await interrupted()
  await idle()
  await page.context().setOffline(false)
  await card(46).waitFor()
  await idle()
  assert.deepEqual(errors, [])
  console.log('PASS old responses cannot finish a newer request or leave a switched feed busy offline')
} finally {
  await browser.close()
  server.close()
}
