// Single loopback page, disposable in-memory communities and two friends using the same avatar.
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
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 320, height: 568 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(25000)
const names = ['林间漫步', '海边夜读']
const accounts = ['月亮笔记', '麦芽友人', '杨柳友人']
const same = '我也想一起散步。'
const calls = [],
  issues = [],
  errors = []
const path = (i) => '/api/communities/' + (i + 1)
const post = '夜里听到了春天的第一声蛙鸣。'
const second = '早晨的海风'
const gone = '这个回复所在的帖子稍后会删除。'
const bell = p.locator('.notifications-toggle')
const menu = p.locator('.notifications-panel')
const item = (text) => menu.locator('.notification-item').filter({ hasText: text })
const alert = p.locator('.toast').first()
const btn = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const tap = async (name, root) => {
  await btn(name, root).tap()
  await settle()
}
const key = async (el) => {
  await el.focus()
  await el.press('Enter')
  await settle()
}
const settle = async () => {
  await p.waitForTimeout(240)
  if (await menu.count()) await menu.locator('[aria-busy=false]').waitFor()
}
const focused = () =>
  p.evaluate(() => {
    const el = document.activeElement
    return el.closest('.notifications') ? el.className : el.tagName
  })
const retained = () =>
  p.evaluate(
    () => !!document.activeElement.closest('.notifications') && !document.activeElement.matches(':disabled'),
  )
function report(label, ok, extra = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(extra))
  if (!ok) issues.push(label)
}
async function api(ctx, path, data, method) {
  const res = await ctx.request.fetch(origin + path, {
    headers: { origin },
    data,
    method: method || (data ? 'POST' : 'GET'),
  })
  assert.equal(res.status(), 200, path)
  return res.json()
}
async function switchTo(index) {
  await tap('切换社区')
  await tap(names[index], p.locator('.communities'))
  await p
    .locator('.feed .post')
    .filter({ hasText: index === 0 ? post : second })
    .waitFor()
}
const readList = async (text = same) => {
  const loaded = p.waitForResponse((r) => /\/notifications$/.test(r.url()))
  await tap('通知')
  await loaded
  await item(text).first().waitFor()
  await settle()
}
const countSince = (start, kind) => calls.slice(start).filter((c) => c === kind).length
p.on('pageerror', (e) => errors.push(e.name))
let intercept
await p.route('**/*', async (route) => {
  const req = route.request(),
    url = new URL(req.url())
  if (url.origin !== origin) return route.abort()
  if (url.pathname.startsWith('/api/communities/')) {
    const short = url.pathname.split('/').slice(3).join('/')
    calls.push(short + (url.searchParams.has('badge') ? '?badge' : ''))
    if (intercept && req.method() === 'GET' && /^1\/posts\/\d+$/.test(short)) {
      const handler = intercept
      intercept = null
      return handler(route)
    }
  }
  return route.continue()
})
try {
  await api(p, '/api/register', {
    username: accounts[0],
    password: creationCode(),
    avatar: 0,
    inviteCode: grant,
    communityName: names[0],
  })
  await api(p, '/api/communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  const invite = (await api(p, path(0) + '/invite')).code
  const a = (await api(p, path(0) + '/posts', { category: '日常', content: post })).post
  const b = (await api(p, path(0) + '/posts', { category: '日常', content: '暂存草稿' })).post
  await api(p, path(1) + '/posts', { category: '日常', content: second })
  const peers = []
  for (const user of accounts.slice(1)) {
    const ctx = await browser.newContext()
    const profile = await api(ctx, '/api/register', {
      username: user,
      password: creationCode(),
      inviteCode: invite,
      avatar: 2,
    })
    await api(ctx, path(0) + '/posts/' + a.id + '/comments', { content: same })
    peers.push({ ctx, alias: profile.communities[0].alias })
  }
  await api(peers[0].ctx, path(0) + '/posts/' + b.id + '/comments', { content: gone })
  await p.clock.install()
  await p.goto(origin)
  await p.locator('.notifications-count').waitFor()
  await p.clock.pauseAt(new Date((await p.evaluate(() => Date.now())) + 1200))
  await readList()
  const matched = item(same)
  const copies = await matched.allInnerTexts()
  const snapshots = await Promise.all([matched.nth(0).ariaSnapshot(), matched.nth(1).ariaSnapshot()])
  const readable =
    copies.length === 2 &&
    peers.every(
      ({ alias }) =>
        copies.some((t) => t.includes('#' + alias)) && snapshots.some((t) => t.includes('#' + alias)),
    )
  const overflow = await menu.evaluate((el) => el.scrollWidth - el.clientWidth)
  const anonymous = accounts.every((user) => !copies.some((t) => t.includes(user)))
  report(
    'identical avatars and text retain separate community aliases',
    readable && anonymous && overflow <= 1,
    { distinct: new Set(copies).size, anonymous, overflow },
  )
  let start = calls.length
  const joined = item('加入了你的社区').first()
  await key(joined)
  report(
    'keyboard focus retained after marking one join',
    (await retained()) && countSince(start, '1/notifications/read') === 1,
    { focus: await focused(), calls: calls.slice(start) },
  )
  const heldJoin = Promise.withResolvers(),
    releaseJoin = Promise.withResolvers()
  await p.route(
    origin + path(0) + '/notifications/read',
    async (route) => {
      const response = await route.fetch()
      heldJoin.resolve()
      await releaseJoin.promise
      return route.fulfill({ response })
    },
    { times: 1 },
  )
  const otherJoin = menu.locator('.notification-item.unread').filter({ hasText: '加入了你的社区' })
  await otherJoin.focus()
  await otherJoin.press('Enter')
  await heldJoin.promise
  await matched.first().focus()
  releaseJoin.resolve()
  await otherJoin.waitFor({ state: 'detached' })
  report(
    'slow join receipt never takes focus from a new selection',
    await matched.first().evaluate((el) => document.activeElement === el),
  )
  start = calls.length
  await key(btn('全部已读'))
  await p.locator('.notifications-count').waitFor({ state: 'detached' })
  report(
    'marking all read retains keyboard focus',
    (await retained()) && countSince(start, '1/notifications/read') === 1,
    { focus: await focused(), calls: calls.slice(start) },
  )
  start = calls.length
  const failed = (route) => route.fulfill({ status: 503, json: { error: '详情暂时不可用' } })
  intercept = failed
  await key(matched.first())
  await alert.waitFor()
  await settle()
  report(
    'detail failure leaves inbox intact without list reload',
    countSince(start, '1/notifications') === 0 &&
      countSince(start, '1/notifications/read') === 0 &&
      (await retained()),
    { focus: await focused(), calls: calls.slice(start) },
  )
  const sent = Promise.withResolvers(),
    release = Promise.withResolvers()
  intercept = async (route) => {
    sent.resolve()
    await release.promise
    return failed(route)
  }
  start = calls.length
  await matched.first().tap()
  await sent.promise
  await bell.tap()
  await menu.waitFor({ state: 'detached' })
  release.resolve()
  await p.waitForTimeout(600)
  report(
    'a closed inbox never refreshes for a late detail failure',
    countSince(start, '1/notifications') === 0 && countSince(start, '1/posts/' + a.id) === 1,
    { calls: calls.slice(start) },
  )
  await readList(gone)
  await api(p, path(0) + '/posts/' + b.id, {}, 'DELETE')
  start = calls.length
  await key(item(gone))
  await item(gone).waitFor({ state: 'detached' })
  await settle()
  report(
    'deleted post removes stale item once and retains focus',
    (await retained()) &&
      countSince(start, '1/notifications') === 1 &&
      countSince(start, '1/notifications/read') === 0 &&
      (await alert.innerText()).includes('树洞已不存在'),
    { focus: await focused(), calls: calls.slice(start) },
  )
  await bell.tap()
  const withdrawn = '刚才那句我想收回。'
  const removed = (await api(peers[0].ctx, path(0) + '/posts/' + a.id + '/comments', { content: withdrawn }))
    .comment
  await readList(withdrawn)
  await api(peers[0].ctx, path(0) + '/posts/' + a.id + '/comments/' + removed.id, {}, 'DELETE')
  start = calls.length
  await key(item(withdrawn))
  await item(withdrawn).waitFor({ state: 'detached' })
  await settle()
  report(
    'withdrawn unread reply reconciles without opening an unrelated thread',
    (await retained()) &&
      countSince(start, '1/notifications') === 1 &&
      countSince(start, '1/notifications/read') === 1 &&
      countSince(start, '1/posts/' + a.id) === 0,
    { focus: await focused(), calls: calls.slice(start) },
  )
  await bell.tap()
  const receipt = '发出了但没能确认回执。'
  await api(peers[0].ctx, path(0) + '/posts/' + a.id + '/comments', { content: receipt })
  await readList(receipt)
  await p.route(
    origin + path(0) + '/notifications/read',
    async (route) => {
      calls.push('1/notifications/read')
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      return route.fulfill({ status: 503, json: { error: '未收到回执' } })
    },
    { times: 1 },
  )
  start = calls.length
  await key(item(receipt))
  await p.locator('.notifications-count').waitFor({ state: 'detached' })
  await settle()
  report(
    'one refresh reconciles an ambiguous read receipt without repeating the write',
    countSince(start, '1/notifications/read') === 1 &&
      countSince(start, '1/notifications') === 1 &&
      countSince(start, '1/posts/' + a.id) === 0,
    { calls: calls.slice(start) },
  )
  start = calls.length
  await p.context().setOffline(true)
  await p.waitForFunction(() => navigator.onLine === false)
  await key(matched.first())
  await settle()
  report(
    'offline click does not attempt a post fetch or a list refresh',
    calls.length === start && (await retained()),
    { calls: calls.slice(start) },
  )
  await bell.tap()
  await bell.tap()
  await settle()
  await menu.locator('.notifications-error button').tap()
  await settle()
  report('opening an offline inbox and manual retry stay local', calls.length === start, {
    calls: calls.slice(start),
  })
  await p.context().setOffline(false)
  await settle()
  await menu.locator('.notifications-error').waitFor({ state: 'detached' })
  report(
    'reconnection clears the offline warning with one read and no replay',
    countSince(start, '1/notifications') === 1 && countSince(start, '1/notifications/read') === 0,
    { calls: calls.slice(start) },
  )
  start = calls.length
  await key(matched.first())
  const detail = p.locator('.detail-dialog')
  await detail.locator('.reply-target').waitFor()
  report(
    'already-read notification goes straight to its reply',
    countSince(start, '1/notifications/read') === 0 &&
      countSince(start, '1/posts/' + a.id) === 1 &&
      countSince(start, '1/notifications') === 0,
    { calls: calls.slice(start) },
  )
  await tap('收藏', detail)
  await btn('取消收藏', detail).waitFor()
  const reply = '这周六一起走吧。'
  await detail.getByLabel('评论', { exact: true }).fill(reply)
  await tap('发送', detail)
  await detail.locator('.reply').filter({ hasText: reply }).waitFor()
  await p.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })
  report(
    'closing a bookmarked discussion restores the notification trigger',
    await bell.evaluate((el) => document.activeElement === el),
    { focus: await focused() },
  )
  await tap('我的收藏')
  await p.locator('.feed .post').filter({ hasText: post }).waitFor()
  await readList()
  const delayed = Promise.withResolvers(),
    resume = Promise.withResolvers()
  intercept = async (route) => {
    const response = await route.fetch()
    delayed.resolve()
    await resume.promise
    return route.fulfill({ response })
  }
  await matched.first().tap()
  await delayed.promise
  await switchTo(1)
  resume.resolve()
  await settle()
  await tap('我的收藏')
  await p.getByText('还没有收藏的树洞', { exact: true }).waitFor()
  await tap('通知')
  await menu.locator('.notifications-empty').filter({ hasText: '还没有新通知' }).waitFor()
  report(
    'late notification cannot open in another community or copy its bookmarks',
    !(await detail.count()) && !(await item(same).count()) && !(await p.locator('.feed .post').count()),
  )
  await bell.tap()
  await switchTo(0)
  await tap('我的收藏')
  const saved = p.locator('.feed .post').filter({ hasText: post })
  await saved.waitFor()
  await readList()
  start = calls.length
  intercept = (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: '请稍后重试' } })
  await key(matched.first())
  await key(matched.last())
  await alert.filter({ hasText: '秒后可再次查看评论' }).waitFor()
  await bell.tap()
  await tap('查看评论', saved)
  const retry = detail.locator('.error .text-action')
  await retry.waitFor()
  report(
    'notifications for different replies and a bookmark share the post read deadline',
    countSince(start, '1/posts/' + a.id) === 1 && (await retry.isDisabled()),
    { calls: calls.slice(start) },
  )
  await tap('关闭', detail)
  const expired = '这条新回复用来确认登录失效时的行为。'
  await api(peers[0].ctx, path(0) + '/posts/' + a.id + '/comments', { content: expired })
  await readList(expired)
  await api(p, '/api/logout', {})
  start = calls.length
  await item(expired).tap()
  await p.locator('.entry-login').waitFor()
  await p.waitForTimeout(400)
  report(
    'expired login clears the inbox without a second protected request',
    countSince(start, '1/notifications/read') === 1 && calls.length === start + 1 && !(await menu.count()),
    { calls: calls.slice(start) },
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.close()
}
