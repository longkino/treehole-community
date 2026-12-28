// One headless phone, loopback HTTP only. All text and clipboard input are synthetic fixtures.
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
const cdp = await p.context().newCDPSession(p)
const zoom = (n) => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: n })
const names = ['观鸟木屋', '海风书社']

const body = '鸟儿清晨在枝头唱歌。'
const second = '周末一起散步。'
const foreign = '赶海可以带一本书。'
const issues = [],
  errors = [],
  blocked = []
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const tap = async (name, root) => {
  await button(name, root).tap()
  await wait()
}
const wait = () => p.waitForTimeout(170)
const card = (text) => p.locator('.feed .post').filter({ hasText: text }).first()
const notices = () => p.locator('.toast').allInnerTexts()
const detail = p.locator('.detail-dialog')
const key = async (name, root) => {
  const el = button(name, root)
  await el.evaluate((b) => b.scrollIntoView({ block: 'center', inline: 'nearest' }))
  await el.press('Enter')
  await wait()
}
function record(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(path, data) {
  const res = await p.request.fetch(origin + '/api/' + path, { headers: { origin }, method: 'POST', data })
  assert.equal(res.status(), 200, path)
  return res.json()
}
let intercept
p.on('pageerror', (e) => errors.push(e.name))
await p.context().grantPermissions(['clipboard-write'], { origin })
await p.route('**/*', (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== origin) {
    blocked.push('external')
    return r.abort()
  }
  if (intercept && /\/posts\/\d+\/(save|like)$/.test(u.pathname)) {
    const use = intercept
    intercept = null
    return use(r)
  }
  return r.continue()
})
async function switchTo(n) {
  await tap('切换社区')
  await tap(names[n], p.locator('.communities'))
  await card(n ? foreign : body).waitFor()
}
async function hold(name, root) {
  const { promise, resolve } = Promise.withResolvers()
  const release = Promise.withResolvers()
  intercept = async (route) => {
    const result = await route.fetch()
    resolve()
    const abort = await release.promise
    return abort ? route.abort() : route.fulfill({ response: result })
  }
  await tap(name, root)
  await promise
  return async (abort = false) => {
    release.resolve(abort)
    await wait()
  }
}
async function visible(label, message) {
  const result = await p
    .locator('.toast')
    .first()
    .evaluate((e) => {
      const r = e.getBoundingClientRect(),
        v = visualViewport
      const inside =
        r.left >= v.offsetLeft - 1 &&
        r.right <= v.offsetLeft + v.width + 1 &&
        r.top >= v.offsetTop - 1 &&
        r.bottom <= v.offsetTop + v.height + 1 &&
        e.scrollWidth <= e.clientWidth + 1
      const selectors = [
        'nav',
        '.modal-heading button',
        '.comment-form textarea',
        '.comment-form button',
        '.confirm button',
        '.reply-length',
      ]
      const overlap = selectors.filter((s) =>
        Array.from(document.querySelectorAll(s)).some((el) => {
          if (el.closest('[inert]')) return false
          const c = el.getBoundingClientRect()
          return (
            Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top) > 1 &&
            Math.min(c.right, r.right) - Math.max(c.left, r.left) > 1
          )
        }),
      )
      return {
        inside,
        overlap,
        viewport: [v.offsetLeft, v.offsetTop, v.width, v.height].map(Math.round),
        box: [r.left, r.top, r.width, r.height].map(Math.round),
        overflow: e.scrollWidth - e.clientWidth,
      }
    })
  record(label, (await notices()).includes(message) && result.inside && !result.overlap.length, result)
}
async function empty(label) {
  const messages = await notices()
  record(label, messages.length === 0, { messages })
}
const timeout = '等待超时，请确认是否已保存后再试。'
const failure = '网络连接失败，请稍后重试'
const simulateTimeout = () => {
  intercept = (r) => r.fulfill({ status: 503, json: { error: timeout } })
}
try {
  await api('register', {
    username: '云树笔记',
    password: creationCode(),
    inviteCode: grant,
    avatar: 0,
    communityName: names[0],
  })
  await api('communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  for (const [id, content] of [
    [1, second],
    [1, body],
    [2, foreign],
  ])
    await api('communities/' + id + '/posts', { category: '日常', content })
  await p.goto(origin)
  const row = card(body)
  await row.waitFor()
  await tap('点赞', row)
  assert.equal(await button('取消点赞', row).getAttribute('aria-pressed'), 'true')
  await tap('取消点赞', row)
  assert.equal(await button('点赞', row).getAttribute('aria-pressed'), 'false')
  await tap('收藏', row)
  await visible('save feedback', '已加入我的收藏')
  await tap('取消收藏', row)
  await visible('unsave feedback', '已取消收藏')
  await switchTo(1)
  await empty('no previous feedback after switching communities')
  await switchTo(0)
  const show = await hold('收藏', row)
  await switchTo(1)
  await show()
  await empty('late save success does not cross communities')
  await switchTo(0)
  const fail = await hold('取消收藏', row)
  await switchTo(1)
  await fail(true)
  await empty('late error does not cross communities')
  await switchTo(0)
  await row.waitFor()
  const old = await hold('点赞', row)
  await switchTo(1)
  await switchTo(0)
  await tap('更多操作', row)
  await tap('复制文字', row)
  await old(true)
  await visible('old response cannot replace current status after a round trip', '已复制文字')
  await tap('更多操作', row)
  await tap('复制文字', row)
  await visible('ordinary copy remains visible', '已复制文字')
  await tap('查看评论', card(second))
  await empty('list feedback stays out of an unrelated editor')
  await tap('关闭', detail)
  const other = await hold('取消点赞', row)
  await tap('查看评论', card(second))
  await other(true)
  await empty('late network error stays out of an unrelated editor')
  await tap('关闭', detail)
  await tap('查看评论', row)
  await tap('收藏', detail)
  await visible('detail save leaves editor visible', '已加入我的收藏')
  await detail.locator('textarea').fill('草稿')
  await tap('关闭', detail)
  if ((await notices()).length) await visible('discard controls remain visible', '已加入我的收藏')
  else record('discard controls remain visible', true)
  await tap('放弃', detail)
  simulateTimeout()
  await tap('取消收藏', row)
  await visible('full timeout text fits on narrow phone', timeout)
  await zoom(2)
  await wait()
  await visible('feedback follows pinch zoom', timeout)
  intercept = (r) => r.abort()
  await key('取消收藏', row)
  await visible('network failure visible at 200 percent', failure)
  await key('查看评论', row)
  simulateTimeout()
  await key('取消收藏', detail)
  await visible('detail error visible at 200 percent', timeout)
  await zoom(1)
  await wait()
  await p.setViewportSize({ width: 320, height: 270 })
  await wait()
  simulateTimeout()
  await key('取消收藏', detail)
  await visible('detail error on short screen', timeout)
  await p.setViewportSize({ width: 568, height: 260 })
  await wait()
  await visible('landscape after rotation', timeout)
  await p.setViewportSize({ width: 320, height: 540 })
  await tap('关闭', detail)
  await tap('查看评论', card(second))
  await tap('更多操作', detail)
  await tap('删除树洞', detail)
  await tap('确认删除', detail)
  await detail.waitFor({ state: 'hidden' })
  await visible('confirmed deletion announces on the list', '已删除树洞')
  const code = (await (await p.request.get(origin + '/api/communities/2/invite')).json()).code
  assert.ok(code)
  await tap('切换社区')
  await tap('加入社区')
  const dialog = p.getByRole('dialog')
  await dialog.locator('input').fill(code)
  await tap('加入社区', dialog)
  await card(foreign).waitFor()
  await visible('explicit invite confirmation reaches its destination', '已进入社区')
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
