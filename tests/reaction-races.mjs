// Two headless phones, loopback HTTP only. All posts, drafts and logins are fictional.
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

const device = {
  locale: 'zh-CN',
  viewport: { width: 360, height: 680 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
}
const p = await browser.newPage(device),
  q = await browser.newPage(device)
const first = '周末去看星星。',
  second = '海边散步。'
const base = '/api/communities/1/posts/'
const card = (name, page = p) => page.locator('.feed .post').filter({ hasText: name }).first()
const detail = p.locator('.detail-dialog')
const btn = (name, scope = p) => scope.getByRole('button', { name, exact: true }).first()
const wait = () => p.waitForTimeout(180)
async function tap(name, scope) {
  await btn(name, scope).tap()
  await wait()
}
const issues = [],
  errors = [],
  blocked = new Set(),
  calls = [],
  interceptions = new Map()
const count = (path, method = 'POST') => calls.filter((s) => s === method + ' ' + path).length
function report(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(page, path, data) {
  const r = await page.request.fetch(origin + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
async function status(root) {
  return root.locator('.post-actions').evaluate((el) => {
    const like = el.querySelector('[aria-label="点赞"], [aria-label="取消点赞"]')
    const save = el.querySelector('[aria-label="收藏"], [aria-label="取消收藏"]')
    return {
      liked: like.getAttribute('aria-pressed') === 'true',
      likes: Number(like.innerText),
      saved: save.getAttribute('aria-pressed') === 'true',
    }
  })
}
async function open(name) {
  await tap('查看评论', card(name))
  await detail.locator('.conversation[aria-busy=false]').waitFor()
  await wait()
}
async function home() {
  const loaded = p.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === base.slice(0, -1),
  )
  await tap('树洞广场')
  await loaded
  await card(first).waitFor()
}
function hold(path, when = 'after', method = 'POST') {
  const arrived = Promise.withResolvers(),
    release = Promise.withResolvers()
  interceptions.set(method + ' ' + path, async (route) => {
    let result
    if (when === 'after') result = await route.fetch()
    arrived.resolve()
    const lose = await release.promise
    if (lose) return route.abort('connectionreset')
    return result ? route.fulfill({ response: result }) : route.continue()
  })
  return {
    seen: arrived.promise,
    finish: async (lose = false) => {
      release.resolve(lose)
      await wait()
    },
  }
}
for (const page of [p, q]) {
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('request', (r) => {
    if (page === p) calls.push(r.method() + ' ' + new URL(r.url()).pathname)
  })
  await page.route('**/*', async (route) => {
    const r = route.request(),
      url = new URL(r.url())
    if (url.origin !== origin) return route.abort()
    const key = r.method() + ' ' + url.pathname
    if (page === p && interceptions.has(key)) {
      const next = interceptions.get(key)
      interceptions.delete(key)
      return next(route)
    }
    if (page === p && r.method() === 'POST' && blocked.has(url.pathname))
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '120' },
        json: { error: '操作太快了，请稍后再试' },
      })
    return route.continue()
  })
}
try {
  await api(q, '/api/register', {
    username: '清晨白鹭',
    password: creationCode(),
    avatar: 0,
    inviteCode: grant,
    communityName: '松林一角',
  })
  await api(p, '/api/register', {
    username: '黄昏山鸟',
    password: creationCode(),
    avatar: 3,
    inviteCode: (await api(q, '/api/communities/1/invite')).code,
  })
  const publish = async (content) => (await api(q, base.slice(0, -1), { category: '日常', content })).post.id
  const b = base + (await publish(second)),
    a = base + (await publish(first))
  await q.goto(origin)
  await card(first, q).waitFor()
  await p.clock.install()
  await p.goto(origin)
  await card(first).waitFor()
  await open(second)
  const editor = detail.getByLabel('评论', { exact: true })
  await editor.fill('正在整理路线。')
  await tap('点赞', card(second, q))
  await btn('取消点赞', card(second, q)).waitFor()
  const next = p.waitForResponse((r) => new URL(r.url()).pathname === b)
  await p.clock.fastForward(21000)
  const response = await (await next).json()
  await wait()
  const peer = await status(detail)
  report(
    'normal polling shows peer likes even with unchanged replies',
    response.unchanged &&
      response.post.likes === 1 &&
      peer.likes === 1 &&
      !peer.liked &&
      (await editor.inputValue()) === '正在整理路线。',
    { server: response.post.likes, display: peer.likes },
  )
  await tap('关闭', detail)
  await tap('放弃', detail)
  const save = b + '/save'
  const pending = hold(save, 'before')
  await tap('收藏', card(second))
  await pending.seen
  const earlier = hold(b, 'after', 'GET')
  await tap('查看评论', card(second))
  await earlier.seen
  await tap('收藏', detail)
  report('switching to detail does not duplicate a pending save', count(save) === 1, { writes: count(save) })
  await pending.finish()
  await btn('取消收藏', detail).waitFor()
  await earlier.finish()
  await detail.locator('.conversation[aria-busy=false]').waitFor()
  await wait()
  report(
    'an old detail snapshot cannot undo a save from the feed',
    (await status(detail)).saved && (await api(p, b)).post.saved,
    { detail: await status(detail) },
  )
  await tap('关闭', detail)
  await home()
  const unsave = hold(save)
  await tap('取消收藏', card(second))
  await unsave.seen
  await open(second)
  await tap('收藏', detail)
  await btn('取消收藏', detail).waitFor()
  await unsave.finish()
  report(
    'late unsave cannot replace a later save',
    (await status(detail)).saved && (await api(p, b)).post.saved,
    { detail: await status(detail) },
  )
  await tap('关闭', detail)
  await tap('我的收藏')
  await card(second).waitFor()
  await open(second)
  await tap('取消收藏', detail)
  await tap('收藏', detail)
  await btn('取消收藏', detail).waitFor()
  await tap('关闭', detail)
  report(
    'undoing unsave in detail keeps the bookmark in its original list',
    (await card(second).isVisible()) && (await api(p, b)).post.saved,
  )
  await tap('我的收藏')
  await card(second).waitFor()
  await open(second)
  await tap('取消收藏', detail)
  await btn('收藏', detail).waitFor()
  await tap('关闭', detail)
  report(
    'a final unsave really removes the row',
    !(await card(second).isVisible()) && !(await api(p, b)).post.saved,
  )
  await home()
  const like = a + '/like'
  const old = hold(like)
  await tap('点赞', card(first))
  await old.seen
  await open(first)
  await tap('取消点赞', detail)
  await btn('点赞', detail).waitFor()
  await old.finish()
  const newest = await status(detail)
  report(
    'late like response cannot revert a more recent cancellation',
    !newest.liked && newest.likes === 0 && !(await api(p, a)).post.liked,
    { detail: newest },
  )
  await tap('关闭', detail)
  await home()
  const missing = hold(a + '/save')
  await tap('收藏', card(first))
  await missing.seen
  await missing.finish(true)
  await p.locator('.toast').filter({ hasText: '网络连接失败' }).waitFor()
  await tap('收藏', card(first))
  await btn('取消收藏', card(first)).waitFor()
  report(
    'explicit retry after a lost response saves once',
    (await api(p, a)).post.saved && count(a + '/save') === 2,
  )
  const prior = count(like)
  blocked.add(like)
  await tap('点赞', card(first))
  await tap('点赞', card(first))
  await open(first)
  await tap('点赞', detail)
  await tap('点赞', detail)
  report('one 429 blocks further likes across list and detail', count(like) === prior + 1, {
    writes: count(like) - prior,
  })
  await tap('取消收藏', detail)
  report('separate bookmark action still works', !(await status(detail)).saved)
  const rejected = count(like)
  await p.clock.fastForward(125000)
  await wait()
  report('cooldown ends without replay', count(like) === rejected, { writes: count(like) - rejected })
  blocked.delete(like)
  await tap('点赞', detail)
  await btn('取消点赞', detail).waitFor()
  const priorSave = count(a + '/save')
  blocked.add(a + '/save')
  await tap('收藏', detail)
  await tap('关闭', detail)
  await tap('收藏', card(first))
  report(
    'a bookmark cooldown also protects the feed after closing detail',
    count(a + '/save') === priorSave + 1,
    { writes: count(a + '/save') - priorSave },
  )
  const offline = count(like)
  await p.context().setOffline(true)
  await wait()
  await tap('取消点赞', card(first))
  report('offline clicks do not start a write', count(like) === offline, { writes: count(like) - offline })
  const offlineWrites = count(like)
  await p.context().setOffline(false)
  await wait()
  report('reconnect never replays a blocked gesture', count(like) === offlineWrites)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
