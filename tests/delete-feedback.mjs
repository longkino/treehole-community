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
const p = await browser.newPage({
  viewport: { width: 375, height: 740 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(18000)
const wait = () => p.waitForTimeout(260)
const btn = (el, name) => el.getByRole('button', { name, exact: true }).first()
const dialog = p.getByRole('dialog')
const findings = []
const record = (name, ok, data) => {
  console.log(ok ? 'PASS' : 'OBSERVED', name, data ?? '')
  if (!ok) findings.push(name)
}
const delayed = Promise.withResolvers(),
  release = Promise.withResolvers()
const nextRefresh = Promise.withResolvers(),
  allowRefresh = Promise.withResolvers()
let holdNext = false,
  first = 0,
  second = 0
const path = '/api/communities/1/posts'
await p.route('**/*', async (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  const id = url.pathname.slice(path.length)
  if (url.pathname.startsWith(path) && r.request().method() === 'DELETE') {
    if (id === '/2') {
      delayed.resolve()
      await release.promise
    }
    if (id === '/1/comments/1' && first++ === 0) return r.abort('connectionfailed')
    if (id === '/1/comments/2' && second++ === 0) {
      const result = await r.fetch()
      assert.equal(result.status(), 200)
      holdNext = true
      return r.abort('connectionfailed')
    }
  }
  if (holdNext && id === '/1' && r.request().method() === 'GET') {
    holdNext = false
    nextRefresh.resolve()
    await allowRefresh.promise
  }
  return r.continue()
})
async function create(path, data, context = p) {
  const result = await context.request.post(origin + path, { headers: { origin }, data })
  assert.equal(result.status(), 200)
  return result.json()
}
async function cleanup() {
  if (await dialog.isVisible()) {
    await btn(dialog, '关闭').click()
    await wait()
    if (await btn(dialog, '放弃').isVisible()) await btn(dialog, '放弃').click()
  }
  await dialog.waitFor({ state: 'hidden' })
}
try {
  await create('/api/register', {
    username: '青竹',
    password: creationCode(),
    inviteCode: grant,
    avatar: 1,
    communityName: '松林',
  })
  await create(path, { category: '日常', content: '评论测试' })
  await create(path + '/1/comments', { content: '先断网再删除' })
  await create(path + '/1/comments', { content: '删除已完成，回执丢失' })
  await create(path, { category: '日常', content: '迟到的回执' })
  await p.goto(origin)
  const post = p.locator('.feed .post').filter({ hasText: '迟到的回执' })
  await btn(post, '更多操作').click()
  await btn(post, '删除树洞').click()
  await btn(post, '确认删除').click()
  await delayed.promise
  record('cannot cancel an already submitted deletion', !(await btn(post, '取消').isEnabled()))
  await btn(post, '查看评论').click()
  const draft = '这段话还在写，别把它弄丢。'
  const input = dialog.getByLabel('评论', { exact: true })
  await input.fill(draft)
  release.resolve()
  await post.waitFor({ state: 'detached' })
  await wait()
  const preserved = await dialog.locator('textarea').evaluateAll((list) => list.map((el) => el.value))
  record('late deletion does not discard a new comment draft', preserved.includes(draft), preserved)
  await cleanup()
  await btn(p, '查看评论').click()
  const target = (i) => dialog.locator('[data-reply="' + i + '"]')
  const error = dialog.locator('p.error')
  for (const i of [1, 2]) {
    const row = target(i)
    await btn(row, '删除评论').click()
    await btn(row, '确认删除').click()
    await error.waitFor()
    if (i === 2) await nextRefresh.promise
    await wait()
    const [response] = await Promise.all([
      p.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().endsWith('/comments/' + i)),
      btn(row, '确认删除').click(),
    ])
    const status = response.status()
    if (i === 2) allowRefresh.resolve()
    await row.waitFor({ state: 'detached' })
    await wait()
    const warnings = await error.allTextContents()
    record(
      'comment retry ' + i + ' removes only the intended comment and clears errors',
      status === 200 && warnings.length === 0,
      { status, warnings },
    )
  }
  const data = await (await p.request.get(origin + path + '/1')).json()
  assert.equal(data.post.commentCount, 0)
  assert.equal(data.comments.length, 0)
  const friend = await browser.newContext()
  const invite = await (await p.request.get(origin + '/api/communities/1/invite')).json()
  await create(
    '/api/register',
    { username: '湖边', password: creationCode(), inviteCode: invite.code, avatar: 2 },
    friend,
  )
  const { comment } = await create(path + '/1/comments', { content: '其他成员的评论' }, friend)
  const denied = await p.request.delete(origin + path + '/1/comments/' + comment.id, {
    headers: { origin },
    data: {},
  })
  assert.equal(denied.status(), 403)
  assert.equal((await (await p.request.get(origin + path + '/1')).json()).post.commentCount, 1)
  console.log('PASS deleting another member’s comment remains forbidden')
  await btn(dialog, '更多操作').click()
  await btn(dialog, '删除树洞').click()
  await btn(dialog, '确认删除').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.feed .post').count(), 0)
  console.log('PASS no pending draft, successful deletion returns to list')
  assert.deepEqual(findings, [])
} finally {
  release.resolve()
  allowRefresh.resolve()
  await browser.close()
  server.close()
}
