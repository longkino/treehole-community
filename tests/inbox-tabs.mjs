// Two tabs in one Chromium context, loopback HTTP only. All posts, drafts and logins are fictional.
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

const ctx = await browser.newContext({
  locale: 'zh-CN',
  viewport: { width: 375, height: 680 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
const p = await ctx.newPage(),
  q = await ctx.newPage()
const peer = await browser.newContext()
const peerAccount = { username: '一片叶', password: creationCode() }
await ctx.addInitScript(() => {
  window.receipts = []
  window.savedReceipt = false
  const post = BroadcastChannel.prototype.postMessage
  BroadcastChannel.prototype.postMessage = function (data) {
    if (this.name.startsWith('treehole-read-')) receipts.push([this.name, structuredClone(data)])
    return post.call(this, data)
  }
  const store = Storage.prototype.setItem
  Storage.prototype.setItem = function (key, value) {
    if (String(key).includes('treehole-read') || String(value).includes('treehole-read'))
      window.savedReceipt = true
    return store.call(this, key, value)
  }
})
const names = ['竹林', '海边']
const post = '一起散步。'
const path = (n) => '/api/communities/' + n
const rows = [],
  issues = [],
  errors = []
const bell = (page) => page.locator('.notifications-toggle')
const mark = (page) => page.getByRole('button', { name: '全部已读' })
const menu = (page) => page.locator('.notifications-panel')
const item = (page, text) => menu(page).locator('.notification-item').filter({ hasText: text }).first()
const badge = (page) => page.locator('.notifications-count')
const count = async (page) => Number((await badge(page).allInnerTexts())[0] ?? 0)
const settle = () => p.waitForTimeout(230)
const go = async (seconds) => {
  await p.clock.fastForward(seconds * 1000)
  await settle()
}
const since = (from, prefix = '') => rows.slice(from).filter((x) => x.startsWith(prefix))
function report(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(c, path, data) {
  const r = await c.request.fetch(origin + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
    maxRedirects: 0,
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
const tap = async (el) => {
  await el.tap()
  await settle()
}
async function open(page) {
  if (!(await menu(page).isVisible())) await tap(bell(page))
  await menu(page).waitFor()
  await settle()
}
async function close(page) {
  if (await menu(page).isVisible()) await tap(bell(page))
}
async function hidden(page, value) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: h })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: h ? 'hidden' : 'visible' })
    if (h) window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))
    if (!h) window.dispatchEvent(new Event('focus'))
  }, value)
  await settle()
}
async function pick(page, n) {
  await tap(page.getByRole('button', { name: '切换社区' }))
  await tap(page.locator('.communities').getByRole('button', { name: names[n - 1], exact: true }))
  await page.locator('.posts[aria-busy=false]').waitFor()
}
const join = async (n) => (await api(p, path(n) + '/invite')).code
let postId = 0
const comment = async (content) => api(peer, path(1) + '/posts/' + postId + '/comments', { content })
const latest = () => api(p, path(1) + '/notifications')
let fault = null
for (const [page, tag] of [
  [p, 'A'],
  [q, 'B'],
]) {
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (u.origin !== origin) return route.abort()
    const m = /^\/api\/communities\/(\d+)\/(notifications(?:\/read)?|posts\/\d+)$/.exec(u.pathname)
    if (m) {
      const mode =
        m[2] === 'notifications/read'
          ? 'write'
          : m[2].startsWith('posts/')
            ? 'detail'
            : u.searchParams.has('badge')
              ? 'badge'
              : 'list'
      rows.push(tag + m[1] + ':' + mode)
      if (fault?.key === tag + ':' + mode) {
        const handle = fault.handle
        fault = null
        return handle(route)
      }
    }
    return route.continue()
  })
}
function hold(key) {
  const started = Promise.withResolvers(),
    release = Promise.withResolvers()
  fault = {
    key,
    handle: async (route) => {
      const result = await route.fetch()
      started.resolve()
      await release.promise
      await route.fulfill({ response: result })
    },
  }
  return {
    started: started.promise,
    end: async () => {
      release.resolve()
      await settle()
    },
  }
}
try {
  await api(p, '/api/register', {
    username: '一棵树',
    password: creationCode(),
    avatar: 1,
    inviteCode: grant,
    communityName: names[0],
  })
  await api(p, '/api/communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  await api(peer, '/api/register', { ...peerAccount, avatar: 2, inviteCode: await join(1) })
  await api(peer, '/api/communities/join', { code: await join(2) })
  postId = (await api(p, path(1) + '/posts', { content: post, category: '日常' })).post.id
  // Only the founder receives join alerts. Give the reader an independent unread reply in community two.
  const otherPost = await api(p, path(2) + '/posts', { content: '海边见', category: '日常' })
  await api(peer, path(2) + '/posts/' + otherPost.post.id + '/comments', { content: '周末见' })
  await comment('第一条')
  await p.clock.install()
  await p.goto(origin)
  await q.goto(origin)
  for (const page of [p, q]) await badge(page).filter({ hasText: '2' }).waitFor()
  await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 1500)))
  await settle()
  report('one initial badge per tab', rows.length === 2, { calls: rows.slice() })
  await open(q)
  await hidden(q, true)
  await open(p)
  let start = rows.length
  await tap(mark(p))
  await badge(p).waitFor({ state: 'hidden' })
  await hidden(q, false)
  report(
    'returning to the other tab reflects read receipts',
    (await count(q)) === 0 && (await menu(q).locator('.unread').count()) === 0,
    { badge: await count(q), calls: since(start) },
  )
  if (await mark(q).isEnabled()) await tap(mark(q))
  report('mark-all once across the two lists', since(start).filter((x) => x.endsWith(':write')).length === 1, {
    calls: since(start),
  })
  await hidden(q, true)
  await close(p)
  await comment('第二条')
  await open(p)
  await item(p, '第二条').waitFor()
  start = rows.length
  await go(190)
  report('sleeping and hidden inboxes do not read', !since(start).length, { calls: since(start) })
  await tap(mark(p))
  report('waking on mark all sends only one write', since(start).join() === 'A1:write', { calls: since(start) })
  start = rows.length
  await go(190)
  await close(p)
  report('closing a sleeping list does not reload it', !since(start).length, { calls: since(start) })
  await comment('第三条')
  start = rows.length
  await go(190)
  await open(p)
  await item(p, '第三条').waitFor()
  report('opening from idle performs exactly one full read', since(start).join() === 'A1:list', {
    calls: since(start),
  })
  await go(190)
  start = rows.length
  await tap(item(p, '第三条'))
  await p.locator('.detail-dialog').getByText('第三条', { exact: true }).waitFor()
  report('unread jump needs only a read receipt and a detail', since(start).join() === 'A1:write,A1:detail', {
    calls: since(start),
  })
  await tap(p.locator('.detail-dialog').getByRole('button', { name: '关闭' }))
  await hidden(q, false)
  await close(q)
  await comment('第四条')
  await open(q)
  await item(q, '第四条').waitFor()
  await hidden(q, true)
  await open(p)
  await item(p, '第四条').waitFor()
  const stale = hold('A:write')
  await mark(p).tap()
  await stale.started
  await comment('新到的一条')
  await hidden(q, false)
  await close(q)
  await open(q)
  await item(q, '新到的一条').waitFor()
  await stale.end()
  report(
    'an older receipt preserves newer unread items',
    (await count(q)) === (await latest()).unread && (await count(q)) === 1,
    { badge: await count(q) },
  )
  await close(p)
  await open(p)
  await item(p, '新到的一条').waitFor()
  await hidden(q, true)
  start = rows.length
  await tap(item(p, '新到的一条'))
  await p.locator('.detail-dialog').getByText('新到的一条', { exact: true }).waitFor()
  await hidden(q, false)
  report(
    'a single receipt updates the matching item',
    (await count(q)) === 0 && !(await item(q, '新到的一条').evaluate((el) => el.classList.contains('unread'))),
    { calls: since(start), badge: await count(q) },
  )
  await tap(p.locator('.detail-dialog').getByRole('button', { name: '关闭' }))
  await close(q)
  await comment('晚到的列表')
  await open(p)
  await item(p, '晚到的列表').waitFor()
  const delayed = hold('B:list')
  await bell(q).tap()
  await delayed.started
  start = rows.length
  await tap(mark(p))
  await delayed.end()
  await item(q, '晚到的列表').waitFor()
  report(
    'late list cannot undo a newer receipt',
    (await count(q)) === 0 &&
      (await menu(q).locator('.unread').count()) === 0 &&
      since(start).join() === 'A1:write',
    { calls: since(start), badge: await count(q) },
  )
  await close(p)
  await close(q)
  await pick(q, 2)
  await open(q)
  await badge(q).waitFor()
  const other = await count(q)
  await comment('另一社区独立')
  await open(p)
  await item(p, '另一社区独立').waitFor()
  await tap(mark(p))
  report('a receipt cannot clear another community', other === 1 && (await count(q)) === other)
  await close(q)
  await hidden(q, true)
  await close(p)
  await comment('恢复后应该出现')
  fault = {
    key: 'A:list',
    handle: (r) =>
      r.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: '读取操作太快' } }),
  }
  start = rows.length
  await open(p)
  const retry = menu(p).locator('.notifications-error button')
  await retry.waitFor()
  await retry.evaluate((b) => b.click())
  await close(p)
  await open(p)
  await go(59)
  report('retry and reopen honor the list deadline', since(start).join() === 'A1:list', { calls: since(start) })
  await go(2)
  await item(p, '恢复后应该出现').waitFor()
  report(
    'manual failure is reconciled once at expiry',
    since(start).join() === 'A1:list,A1:list' && (await count(p)) === 1,
    { calls: since(start) },
  )
  await hidden(p, true)
  start = rows.length
  await go(190)
  await hidden(p, false)
  report('a long absence restores only the visible community', since(start).join() === 'A1:list', {
    calls: since(start),
  })
  await tap(mark(p))
  await close(p)
  await hidden(q, false)
  await pick(q, 1)
  await close(q)
  for (let i = 1; i <= 44; i++) await comment('书友的回复 ' + i)
  await open(p)
  await open(q)
  await tap(menu(q).locator('.inbox-filter'))
  await q.getByRole('button', { name: '返回最近通知' }).waitFor()
  assert.equal(await count(q), 44)
  assert.equal(await menu(q).locator('.notification-item.unread').count(), 40)
  const oldPage = hold('B:list')
  await go(21)
  await oldPage.started
  await hidden(q, true)
  start = rows.length
  await tap(mark(p))
  report(
    '44 unread: confirmed mark-all clears the matching filtered page',
    (await count(q)) === 0 && (await menu(q).locator('.notification-item').count()) === 0,
    { badge: await count(q), rows: await menu(q).locator('.notification-item').count() },
  )
  await oldPage.end()
  await hidden(q, false)
  report(
    '44 unread: delayed filtered response cannot restore a phantom badge',
    (await count(q)) === 0 && (await latest()).unread === 0 && since(start).join() === 'A1:write',
    { badge: await count(q), calls: since(start) },
  )
  // While this filter is active, its matching rows disappear on receipt.
  // A badge started after closing it can still arrive after the receipt.
  await comment('筛选后收到的新回复')
  await go(21)
  await item(q, '筛选后收到的新回复').waitFor()
  await q.getByRole('button', { name: '返回最近通知' }).waitFor()
  await close(q)
  const oldBadge = hold('B:badge')
  await go(21)
  await oldBadge.started
  await hidden(q, true)
  start = rows.length
  await tap(mark(p))
  assert.equal(await count(q), 0)
  await oldBadge.end()
  await hidden(q, false)
  report(
    'a closed filter cannot restore a stale badge',
    (await count(q)) === 0 && (await latest()).unread === 0 && since(start).join() === 'A1:write',
    { badge: await count(q), calls: since(start) },
  )
  await comment('未点开列表')
  await go(21)
  await badge(q).waitFor()
  await item(p, '未点开列表').waitFor()
  await hidden(q, true)
  start = rows.length
  await tap(mark(p))
  report(
    'badge-only tab makes no guess or extra API call',
    (await count(q)) === 1 && since(start).join() === 'A1:write',
    { badge: await count(q), calls: since(start) },
  )
  await go(24)
  start = rows.length
  await hidden(q, false)
  report(
    'after a longer absence the badge uses one authoritative read',
    (await count(q)) === 0 && since(start).join() === 'B1:badge',
    { badge: await count(q), calls: since(start) },
  )
  await hidden(q, true)
  const safe = await p.evaluate(
    () =>
      !savedReceipt &&
      receipts.length > 0 &&
      receipts.every(([key, data]) => {
        const ids = data?.allRead ?? data
        return (
          /^treehole-read-\d+$/.test(key) &&
          (Array.isArray(data) || Object.keys(data).join() === 'allRead') &&
          Array.isArray(ids) &&
          ids.length <= 40 &&
          ids.every(Number.isSafeInteger)
        )
      }),
  )
  report('only IDs are sent via the in-memory channel', safe)
  const prior = await p.evaluate(() => receipts[0])
  const nextPost = (await api(peer, path(1) + '/posts', { content: '他人的近况', category: '日常' })).post.id
  await api(p, path(1) + '/posts/' + nextPost + '/comments', { content: '给朋友的提醒' })
  await close(p)
  await tap(p.getByRole('button', { name: '个人菜单' }))
  await tap(p.getByRole('button', { name: '退出登录' }))
  await tap(p.getByRole('button', { name: '已有账号，去登录' }))
  await p.getByPlaceholder('输入用户名').fill(peerAccount.username)
  await p.getByPlaceholder('输入密码').fill(peerAccount.password)
  await tap(p.getByRole('button', { name: '登录', exact: true }))
  await p.locator('.feed').waitFor()
  if (!(await p.getByRole('button', { name: '切换社区' }).innerText()).includes(names[0])) await pick(p, 1)
  await open(p)
  await item(p, '给朋友的提醒').waitFor()
  start = rows.length
  if (prior)
    await p.evaluate(([key, ids]) => {
      const delayed = new BroadcastChannel(key)
      delayed.postMessage(ids)
      delayed.close()
    }, prior)
  await settle()
  report(
    'delayed prior-account signal cannot change a new login or trigger requests',
    (await count(p)) === 1 && (await menu(p).locator('.unread').count()) === 1 && since(start).length === 0,
    { calls: since(start), badge: await count(p) },
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
