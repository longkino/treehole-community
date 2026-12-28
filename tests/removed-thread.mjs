import assert from 'node:assert/strict'
import { chromium, request } from 'playwright-core'
import { once } from 'node:events'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const owner = await request.newContext()
const page = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 320, height: 640 },
  isMobile: true,
  hasTouch: true,
})
page.setDefaultTimeout(25000)
const calls = [],
  errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (req) => {
  const path = new URL(req.url()).pathname.split('/posts/')[1]
  if (path) calls.push(req.method() + ' ' + path)
})
async function send(ctx, path, data, method = data ? 'POST' : 'GET') {
  const response = await ctx.fetch(origin + '/api/' + path, {
    data,
    method,
    headers: { origin },
    maxRedirects: 0,
  })
  assert.equal(response.status(), 200, path)
  return response.json()
}
const detail = page.locator('.detail-dialog[data-open]')
const button = (root, name) => root.getByRole('button', { name, exact: true })
const tap = (root, name) => button(root, name).tap()
const card = (id) => page.locator('.feed .post').filter({ hasText: '这是一条留言' + id })
const opened = () => detail.locator('.conversation[aria-busy="false"]').waitFor()
const removed = () => detail.getByText('这条树洞已不存在。', { exact: true }).waitFor()
const posts = 'communities/1/posts'
const erase = (id) => send(owner, posts + '/' + id, {}, 'DELETE')
const draft = '还没写完的留言，先留下。'
try {
  await send(owner, 'register', {
    username: 'local-writer',
    password: creationCode(),
    avatar: 1,
    inviteCode: grant,
    communityName: '秋日信箱',
  })
  const { code } = await send(owner, 'communities/1/invite')
  await send(page.request, 'register', {
    username: 'local-reader',
    password: creationCode(),
    avatar: 2,
    inviteCode: code,
  })
  for (let i = 1; i <= 4; i++) await send(owner, posts, { category: '日常', content: '这是一条留言' + i })
  await page.clock.install()
  await page.goto(origin)
  await card(1).waitFor()
  const held = Promise.withResolvers(),
    release = Promise.withResolvers()
  await page.route(
    '**/posts/1',
    async (route) => {
      const response = await route.fetch()
      held.resolve()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await tap(card(1), '查看评论')
  await held.promise
  await tap(detail, '点赞')
  await button(detail, '取消点赞').waitFor()
  await tap(detail, '收藏')
  await button(detail, '取消收藏').waitFor()
  release.resolve()
  await opened()
  for (const root of [card(1), detail]) {
    assert.equal(await button(root, '取消点赞').count(), 1)
    assert.equal(await button(root, '取消收藏').count(), 1)
  }
  console.log('PASS delayed initial thread response preserves both reactions')
  const input = page.getByLabel('评论', { exact: true })
  await input.fill(draft)
  await erase(1)
  calls.length = 0
  await page.clock.fastForward(21000)
  await removed()
  await page.clock.fastForward(64000)
  await page.waitForTimeout(200)
  assert.deepEqual(calls, ['GET 1'])
  assert.equal(await card(1).count(), 0)
  assert.equal(await button(detail, '发送').count(), 0)
  assert.equal(await detail.locator('.post').count(), 0)
  const saved = page.getByLabel('评论草稿', { exact: true })
  assert.equal(await saved.inputValue(), draft)
  assert.equal(await saved.isEditable(), false)
  await tap(detail, '关闭')
  await tap(detail, '保留')
  assert.equal(await saved.inputValue(), draft)
  await tap(detail, '返回列表')
  await tap(detail, '放弃')
  await detail.waitFor({ state: 'hidden' })
  console.log('PASS removed post stops polling, preserves only the unsent draft and confirms discard')
  calls.length = 0
  await page.context().setOffline(true)
  await tap(card(2), '查看评论')
  await detail.getByText(/网络已断开/).waitFor()
  await input.fill(draft)
  await page.clock.fastForward(65000)
  assert.deepEqual(calls, [])
  assert.equal(await button(detail, '发送').isDisabled(), true)
  await page.context().setOffline(false)
  await detail.getByText(/网络已断开/).waitFor({ state: 'detached' })
  await opened()
  assert.deepEqual(calls, ['GET 2'])
  assert.equal(await input.inputValue(), draft)
  console.log('PASS offline detail retains draft and loads once on reconnect')
  await erase(2)
  calls.length = 0
  await tap(detail, '发送')
  await removed()
  assert.deepEqual(calls, ['POST 2/comments'])
  assert.equal(await saved.inputValue(), draft)
  await tap(detail, '关闭')
  await tap(detail, '放弃')
  for (const [id, action] of [
    [3, '收藏'],
    [4, '查看评论'],
  ]) {
    await erase(id)
    if (id === 3) await tap(card(id), action)
    else {
      await tap(card(id), action)
      await removed()
      assert.equal(await saved.count(), 0)
      await tap(detail, '返回列表')
    }
    await card(id).waitFor({ state: 'detached' })
  }
  assert.deepEqual(errors, [])
  console.log('PASS deletion before send, save or open clears the item without duplicate detail reads')
} finally {
  await browser.close()
  await owner.dispose()
  server.close()
}
