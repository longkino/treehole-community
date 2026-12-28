// One headless phone, loopback HTTP only. All posts, drafts and logins are fictional.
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
  viewport: { width: 320, height: 540 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(25000)

const names = ['观鸟木屋', '海风书社']
const body = '放晴后去山里走走。'
const second = '周末一起看星星。'
const foreign = '海边读书正好。'
const peer = { username: '白露读者', password: creationCode() }
const post = '/api/communities/1/posts'
const comment = (id) => post + '/' + id + '/comments'
const blocked = new Map(),
  writes = [],
  issues = [],
  errors = []
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const writer = p.getByLabel('树洞正文')
const reply = p.getByLabel('评论', { exact: true })
const detail = p.locator('.detail-dialog')
const write = p.locator('.write-dialog')
const publish = write.locator('button.primary')
const send = detail.locator('.comment-form button')
const card = (text) => p.locator('.feed .post').filter({ hasText: text }).first()
const wait = () => p.waitForTimeout(160)
const go = async (seconds) => {
  await p.clock.fastForward(seconds * 1000)
  await wait()
}
async function click(name, root) {
  await button(name, root).evaluate((el) => el.click())
  await wait()
}
async function discard(root) {
  await click('关闭', root)
  await click('放弃', root)
  await root.waitFor({ state: 'hidden' })
}
async function gate(root) {
  await root.locator('[role=alert]').first().waitFor()
  await wait()
}
function report(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(path, data, c = p) {
  const r = await c.request.fetch(origin + '/api/' + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
async function switchTo(n) {
  await click('切换社区')
  await click(names[n], p.locator('.communities'))
  await card(n ? foreign : body).waitFor()
}
async function burst(el) {
  for (let n = 0; n < 2; n++) {
    await el.evaluate((b) => b.click())
    await wait()
  }
  await el.evaluate((b) => b.form.requestSubmit())
  await wait()
}
const count = (path) => writes.filter((w) => w.path === path).length
async function paused(el) {
  return el.evaluate(
    (b) =>
      (b.disabled || b.getAttribute('aria-disabled') === 'true') &&
      /\d+\s*秒/.test(b.textContent) &&
      b.scrollWidth <= b.clientWidth + 1,
  )
}
let hold
p.on('pageerror', (e) => errors.push(e.name))
await p.route('**/*', async (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== origin) return r.abort()
  if (
    r.request().method() === 'POST' &&
    /^\/api\/communities\/\d+\/posts(?:\/\d+\/comments)?$/.test(u.pathname)
  ) {
    const path = u.pathname
    writes.push({ path, ...r.request().postDataJSON() })
    if (blocked.has(path)) {
      const hdr = blocked.get(path)
      if (hold) {
        const start = hold
        hold = null
        start.arrived.resolve()
        await start.release.promise
      }
      return r.fulfill({
        status: 429,
        headers: hdr ? { 'Retry-After': hdr } : {},
        json: { error: '操作太快了，请稍后再试' },
      })
    }
  }
  return r.continue()
})
try {
  await api('register', {
    username: '云树笔记',
    password: creationCode(),
    inviteCode: grant,
    avatar: 0,
    communityName: names[0],
  })
  const other = await browser.newContext()
  await api('register', { ...peer, inviteCode: (await api('communities/1/invite')).code, avatar: 2 }, other)
  await other.close()
  await api('communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  const add = async (id, content) =>
    (await api('communities/' + id + '/posts', { category: '日常', content })).post.id
  const b = await add(1, second)
  const a = await add(1, body)
  await add(2, foreign)
  const path = comment(a)
  await p.clock.install()
  await p.goto(origin)
  await card(body).waitFor()
  await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 1500)))
  await click('写树洞')
  await writer.fill('山里早晨下雨。')
  blocked.set(post, '30')
  await click('匿名发布', write)
  await gate(write)
  await burst(publish)
  report(
    'publish ignores repeated clicks and requestSubmit after one 429',
    count(post) === 1 && (await paused(publish)),
    { writes: count(post) },
  )
  await click('# 分享', write)
  await writer.fill('改变正文和分类。')
  await go(12)
  await burst(publish)
  await click('关闭', write)
  await click('继续写', write)
  report(
    'post category edits and keeping draft preserve cooldown',
    count(post) === 1 && (await paused(publish)) && (await writer.inputValue()) === '改变正文和分类。',
    { writes: count(post) },
  )
  await discard(write)
  await click('写树洞')
  await writer.fill('新的发帖草稿。')
  await burst(publish)
  report('reopening same publisher restores only the deadline', count(post) === 1 && (await paused(publish)), {
    writes: count(post),
  })
  await discard(write)
  await switchTo(1)
  await click('写树洞')
  await writer.fill('另一社区的读书计划。')
  await click('匿名发布', write)
  await card('另一社区的读书计划。').waitFor()
  report('post cooldown leaves other community usable', count('/api/communities/2/posts') === 1)
  await switchTo(0)
  await click('查看评论', card(body))
  await reply.fill('第一条回复。')
  blocked.set(path, '60')
  const late = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
  hold = late
  await click('发送', detail)
  await late.arrived.promise
  await reply.fill('等待回执时继续写。')
  late.release.resolve()
  await gate(detail)
  await burst(send)
  report(
    'late reply 429 protects the newly edited draft',
    count(path) === 1 && (await paused(send)) && (await reply.inputValue()) === '等待回执时继续写。',
    { writes: count(path) },
  )
  await click('关闭', detail)
  await click('继续写', detail)
  await discard(detail)
  await click('查看评论', card(second))
  await reply.fill('另一篇的回复。')
  await click('发送', detail)
  await detail.locator('.reply').filter({ hasText: '另一篇的回复。' }).waitFor()
  report('other discussions do not inherit the reply cooldown', count(comment(b)) === 1)
  await click('关闭', detail)
  await click('查看评论', card(body))
  await reply.fill('新回复草稿。')
  await burst(send)
  report('reopening same discussion preserves write limit', count(path) === 1 && (await paused(send)), {
    writes: count(path),
  })
  await p.context().setOffline(true)
  await go(20)
  await p.context().setOffline(false)
  await wait()
  await burst(send)
  report('reconnect does not clear the write deadline', count(path) === 1 && (await paused(send)), {
    writes: count(path),
  })
  await discard(detail)
  blocked.delete(post)
  await click('写树洞')
  await writer.fill('到期后主动发布。')
  await wait()
  report(
    'post unlocks without replay, even while comments remain limited',
    count(post) === 1 && !(await paused(publish)),
    { writes: count(post) },
  )
  await click('匿名发布', write)
  await card('到期后主动发布。').waitFor()
  await click('查看评论', card(body))
  await reply.fill('倒计时结束再发。')
  await go(39)
  await burst(send)
  report('one second before reply deadline still blocked', count(path) === 1 && (await paused(send)), {
    writes: count(path),
  })
  blocked.delete(path)
  await go(2)
  report(
    'expiry keeps reply editable without replay',
    count(path) === 1 && (await reply.inputValue()) === '倒计时结束再发。' && !(await paused(send)),
    { writes: count(path) },
  )
  await click('发送', detail)
  await detail.locator('.reply').filter({ hasText: '倒计时结束再发。' }).waitFor()
  report(
    'only an explicit retry sends one final draft',
    count(post) === 2 && count(path) === 2 && (await reply.inputValue()) === '',
    { posts: count(post), replies: count(path) },
  )
  await click('关闭', detail)
  await click('写树洞')
  await writer.fill('没有倒计时请求头。')
  blocked.set(post, '')
  await click('匿名发布', write)
  await gate(write)
  await go(59)
  report('missing Retry-After uses 60 seconds', await paused(publish))
  await go(2)
  report('fallback deadline releases without automatic posting', !(await paused(publish)))
  blocked.set(post, '120')
  await click('匿名发布', write)
  await gate(write)
  await discard(write)
  blocked.delete(post)
  await click('个人菜单')
  await click('退出登录')
  await click('已有账号，去登录')
  await p.getByPlaceholder('输入用户名').fill(peer.username)
  await p.getByPlaceholder('输入密码').fill(peer.password)
  await click('登录')
  await card(body).waitFor()
  await click('写树洞')
  assert.equal(await writer.inputValue(), '')
  await writer.fill('新账号从空白开始。')
  await click('匿名发布', write)
  await card('新账号从空白开始。').waitFor()
  report('new login inherits neither draft nor previous account limit', true)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
