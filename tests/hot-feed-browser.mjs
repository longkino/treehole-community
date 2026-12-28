// Exercise real offset changes while a second local member likes older posts.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'

const grant = creationCode()
const extraGrant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const reader = await browser.newPage({
  viewport: { width: 320, height: 700 },
  locale: 'zh-CN',
  hasTouch: true,
  isMobile: true,
})
reader.setDefaultTimeout(30000)
const friend = await browser.newContext()
const errors = [],
  requests = []
const buttons = (name) => reader.getByRole('button', { name, exact: true }).first()
const tap = (name) => buttons(name).tap()
const articles = reader.locator('.feed .post')
const hint = reader.locator('.hot-feed-update')
const end = reader.getByText('已经到底啦', { exact: true })
const body = (number) => '第' + number + '片叶子'
const list = (url) => /\/api\/communities\/\d+\/posts\?/.test(url)
reader.on('pageerror', (e) => errors.push(e.name))
reader.on('request', (req) => {
  if (list(req.url())) requests.push(new URL(req.url()).searchParams)
})
await reader.route('**/*', (route) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
)
async function api(actor, path, data) {
  const res = await actor.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
    maxRedirects: 0,
  })
  assert.equal(res.status(), 200)
  return res.json()
}
async function waitUntilLoaded(n) {
  await reader.waitForFunction(
    (n) => document.querySelectorAll('.posts[aria-busy="false"] .post').length === n,
    n,
  )
  const content = await articles.locator('.content').allInnerTexts()
  assert.equal(new Set(content).size, n, 'Duplicate post rendered')
  return content
}
async function loadFromButton(name) {
  const loaded = reader.waitForResponse((r) => list(r.url()))
  await tap(name)
  assert.equal((await loaded).status(), 200)
}
async function holdPage() {
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await reader.route(
    '**/posts?*offset=40*',
    async (route) => {
      const response = await route.fetch()
      pending.resolve()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const guard = setTimeout(() => {
    release.resolve()
    pending.reject(new Error('Timed out waiting for page two'))
  }, 30000).unref()
  await Promise.all([tap('加载更多'), pending.promise])
  clearTimeout(guard)
  return async () => {
    const received = reader.waitForResponse((r) => r.url().includes('offset=40'))
    release.resolve()
    await received
  }
}
try {
  const owner = await api(reader, 'register', {
    username: 'local-reader',
    password: creationCode(),
    avatar: 2,
    inviteCode: grant,
    communityName: '梧桐',
  })
  const first = 'communities/' + owner.communities[0].id
  const invitation = await api(reader, first + '/invite')
  await api(friend, 'register', {
    username: 'local-friend',
    password: creationCode(),
    avatar: 3,
    inviteCode: invitation.code,
  })
  const additional = await api(reader, 'communities/join', {
    code: await createInvitation(browser, origin, extraGrant, '银杏'),
  })
  await api(reader, 'communities/' + additional.community.id + '/posts', {
    content: '独立的社区',
    category: '日常',
  })
  const ids = []
  for (let i = 1; i <= 82; i++) {
    const result = await api(reader, first + '/posts', {
      category: i <= 41 ? '日常' : '分享',
      content: body(i),
    })
    ids[i] = result.post.id
  }
  const like = (i) => api(friend, first + '/posts/' + ids[i] + '/like', { liked: true })
  await reader.goto(origin)
  await waitUntilLoaded(40)
  await loadFromButton('日常')
  await tap('排序方式')
  await loadFromButton('最受欢迎')
  const initial = await waitUntilLoaded(40)
  assert.ok(!initial.includes(body(1)))
  await like(1)
  const before = requests.length
  const finish = await holdPage()
  await tap('写树洞')
  const draft = reader.getByLabel('树洞正文')
  await draft.fill('还未发出的草稿')
  await finish()
  await hint.waitFor()
  assert.equal(await draft.inputValue(), '还未发出的草稿')
  await tap('关闭')
  await tap('继续写')
  assert.equal(await draft.inputValue(), '还未发出的草稿')
  await tap('关闭')
  await tap('放弃')
  assert.deepEqual(await waitUntilLoaded(40), initial)
  assert.equal(await end.count(), 0)
  await reader.evaluate(() => window.dispatchEvent(new Event('focus')))
  await reader.waitForTimeout(300)
  assert.equal(requests.length, before + 1, 'A changed rank must not request an extra feed')
  assert.ok(
    await hint.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await loadFromButton('刷新热门')
  await articles
    .first()
    .filter({ hasText: body(1) })
    .waitFor()
  assert.equal(await reader.evaluate(() => scrollY), 0)
  assert.equal(requests.length, before + 2)
  assert.equal(requests.at(-1).get('category'), '日常')
  assert.equal(requests.at(-1).get('sort'), 'hot')
  assert.equal(requests.at(-1).has('offset'), false)
  await loadFromButton('加载更多')
  await waitUntilLoaded(41)
  await end.waitFor()
  assert.equal(await hint.count(), 0)
  console.log(
    'PASS 41 posts: changed rank signaled once, draft kept, no automatic reload, one filtered refresh',
  )

  await reader.setViewportSize({ width: 1280, height: 860 })
  await loadFromButton('全部')
  await waitUntilLoaded(40)
  await like(2)
  await loadFromButton('加载更多')
  await waitUntilLoaded(79)
  await hint.waitFor()
  await loadFromButton('加载更多')
  assert.equal(requests.at(-1).get('offset'), '80')
  await waitUntilLoaded(81)
  await hint.waitFor()
  assert.equal(await end.count(), 0)
  await loadFromButton('分享')
  await waitUntilLoaded(40)
  assert.equal(await hint.count(), 0)
  await tap('排序方式')
  await loadFromButton('最新发布')
  await like(42)
  await loadFromButton('加载更多')
  await waitUntilLoaded(41)
  await end.waitFor()
  assert.equal(await hint.count(), 0)
  console.log(
    'PASS 82 posts: correct next offset after overlap, reset on filter and no warnings in chronological view',
  )

  await tap('排序方式')
  await loadFromButton('最受欢迎')
  const pageOne = await waitUntilLoaded(40)
  const missing = Array.from({ length: 41 }, (_, i) => i + 42).find((i) => !pageOne.includes(body(i)))
  await like(missing)
  const delayed = await holdPage()
  await tap('切换社区')
  await loadFromButton('银杏')
  assert.deepEqual(await waitUntilLoaded(1), ['独立的社区'])
  await delayed()
  await reader.waitForTimeout(300)
  assert.deepEqual(await waitUntilLoaded(1), ['独立的社区'])
  assert.equal(await hint.count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS late hot-page response cannot change another community')
} finally {
  await browser.close()
  server.close()
}
