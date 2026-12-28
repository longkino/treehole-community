// Mobile and desktop sessions of one disposable account, plus another tab
// sharing the mobile cookie. Never log Playwright inputs or session values.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { checkCustom } from './custom-controls.mjs'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const username = 'local-' + creationCode().slice(0, 12)
const original = creationCode()
const secret = creationCode()
// Exactly 128 code points but more than 128 UTF-16 units. Preserve spaces.
const replacement = ' ' + '🦊'.repeat(126 - secret.length) + secret + ' '
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const endpoint = origin + '/api/password'
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const errors = []
let submissions = 0
let phase = 'setup'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (page) => page.getByRole('dialog', { name: '修改密码' })
const field = (page, name) => dialog(page).getByLabel(name, { exact: true })
const save = (page) => button(dialog(page), '保存密码')
const post = (page) => page.locator('.feed .post').filter({ hasText: '保留这篇树洞' })

async function context(phone) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: phone ? { width: 320, height: 640 } : { width: 1200, height: 820 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
  })
  ctx.setDefaultTimeout(12000)
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.name)))
  ctx.on('request', (req) => {
    if (req.url() !== endpoint) return
    submissions++
    if (
      req.method() !== 'POST' ||
      !req.headers()['x-treehole-context'] ||
      Object.keys(req.postDataJSON()).sort().join(',') !== 'currentPassword,newPassword'
    )
      errors.push('password request shape')
  })
  await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  return ctx
}
async function api(ctx, path, data) {
  const r = await ctx.request.fetch(origin + '/api/' + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
    maxRedirects: 0,
  })
  assert.equal(r.status(), 200)
  return r.json()
}
async function open(page) {
  const action = page.viewportSize().width < 600 ? 'tap' : 'click'
  await button(page, '个人菜单')[action]()
  await button(page, '修改密码')[action]()
  await dialog(page).waitFor()
  await checkCustom(page)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  for (const label of ['当前密码', '新密码', '确认新密码']) {
    const input = field(page, label)
    assert.ok(!(await input.inputValue()))
    assert.equal(await input.getAttribute('type'), 'password')
    assert.equal(
      await input.getAttribute('autocomplete'),
      label === '当前密码' ? 'current-password' : 'new-password',
    )
  }
}
async function fill(page, old, next, confirm = next) {
  await field(page, '当前密码').fill(old)
  await field(page, '新密码').fill(next)
  await field(page, '确认新密码').fill(confirm)
}
async function privateFields(page) {
  assert.ok(
    await page.evaluate(
      (values) => {
        const stored = JSON.stringify([localStorage, sessionStorage, location.href, history.state, window.name])
        return !values.some((v) => stored.includes(v))
      },
      [grant, original, secret],
    ),
  )
}

try {
  const mobile = await context(true)
  const desktop = await context(false)
  const account = { username, password: original }
  const first = await api(mobile, 'register', {
    ...account,
    inviteCode: grant,
    avatar: 3,
    communityName: '本地书房',
  })
  const path = 'communities/' + first.communities[0].id + '/posts'
  await api(mobile, path, { category: '日常', content: '保留这篇树洞' })
  await api(desktop, 'login', account)
  const phone = await mobile.newPage()
  const other = await mobile.newPage()
  const laptop = await desktop.newPage()
  const pages = [phone, other, laptop]
  await Promise.all(
    pages.map(async (p) => {
      await p.goto(origin)
      await post(p).waitFor()
    }),
  )
  await phone.bringToFront()

  phase = 'narrow mobile form, cancellation and local validation'
  await open(phone)
  await fill(phone, original, replacement)
  await button(dialog(phone), '显示新密码').tap()
  assert.equal(await field(phone, '新密码').getAttribute('type'), 'text')
  assert.equal(await field(phone, '当前密码').getAttribute('type'), 'password')
  await button(dialog(phone), '关闭').tap()
  await dialog(phone).waitFor({ state: 'hidden' })
  await open(phone)
  for (const [message, value, repeat = value] of [
    ['密码需为 8 至 128 个字符', '🍀'.repeat(7)],
    ['密码需为 8 至 128 个字符', '🍀'.repeat(129)],
    ['新密码不能与当前密码相同', original],
    ['两次输入的新密码不一致', replacement, replacement.trim()],
  ]) {
    await fill(phone, original, value, repeat)
    await save(phone).tap()
    await dialog(phone).getByRole('alert').filter({ hasText: message }).waitFor()
  }
  await privateFields(phone)
  assert.equal(submissions, 0)
  console.log('PASS masked mobile fields, cancel, length, reuse and confirmation without network writes')

  phase = 'wrong current password'
  await fill(phone, creationCode(), replacement)
  const [wrong] = await Promise.all([phone.waitForResponse(endpoint), save(phone).tap()])
  assert.equal(wrong.status(), 403)
  await dialog(phone).getByText('当前密码不正确').waitFor()
  assert.ok((await api(mobile, 'me')).user && (await api(desktop, 'me')).user)
  assert.equal(submissions, 1)

  phase = 'mobile update and matching-tab renewal'
  await phone.setViewportSize({ width: 320, height: 385 })
  await fill(phone, original, replacement)
  const [updated, renewed] = await Promise.all([
    phone.waitForResponse(endpoint),
    other.waitForResponse(origin + '/api/me'),
    save(phone).tap(),
    phone.getByText('密码已修改', { exact: true }).waitFor(),
  ])
  assert.equal(updated.status(), 200)
  assert.equal(renewed.status(), 200)
  assert.equal(submissions, 2)
  await dialog(phone).waitFor({ state: 'hidden' })
  await phone.setViewportSize({ width: 320, height: 640 })
  for (const p of [phone, other]) {
    await post(p).waitFor()
    const [res] = await Promise.all([
      p.waitForResponse((r) => new URL(r.url()).pathname === '/api/' + path && r.request().method() === 'GET'),
      button(p, '刷新树洞').tap(),
    ])
    assert.equal(res.status(), 200)
    await privateFields(p)
  }
  assert.deepEqual(await api(mobile, 'me'), first)
  assert.equal((await api(desktop, 'me')).user, null)
  console.log('PASS wrong password keeps both sessions, successful update keeps both mobile tabs only')

  phase = 'desktop revocation and reauthentication'
  await button(laptop, '刷新树洞').click()
  await laptop.getByText('登录已失效，请重新登录。').waitFor()
  assert.equal(await post(laptop).count(), 0)
  await button(laptop, '已有账号，去登录').click()
  await laptop.getByPlaceholder('输入用户名').fill(username)
  for (const [value, status] of [
    [original, 401],
    [replacement, 200],
  ]) {
    await laptop.getByPlaceholder('输入密码').fill(value)
    const [r] = await Promise.all([
      laptop.waitForResponse(origin + '/api/login'),
      button(laptop, '登录').click(),
    ])
    assert.equal(r.status(), status)
  }
  await post(laptop).waitFor()
  assert.deepEqual(await api(desktop, 'me'), first)
  await privateFields(laptop)
  console.log(
    'PASS desktop lost access, old password denied, new password preserves spaces, identity and posts',
  )

  phase = 'desktop throttling and modal reentry'
  await laptop.route(endpoint, (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: '操作太快了，请稍后再试' } }),
  )
  await open(laptop)
  await fill(laptop, replacement, creationCode())
  await field(laptop, '确认新密码').press('Enter')
  const locked = dialog(laptop).getByRole('button', { name: /秒后重试/ })
  await locked.waitFor()
  await button(dialog(laptop), '关闭').click()
  await open(laptop)
  assert.ok(await locked.isDisabled())
  await fill(laptop, replacement, creationCode())
  await field(laptop, '确认新密码').press('Enter')
  await locked.evaluate((b) => b.form.requestSubmit())
  await button(dialog(laptop), '关闭').click()
  await privateFields(laptop)
  assert.equal(submissions, 3)
  assert.deepEqual(errors, [])
  console.log('PASS desktop keyboard and repeated submit respect cooldown after closing the form')
} catch (error) {
  // Playwright call logs can contain unmasked credentials.
  const line = error.stack?.match(/password-browser\.mjs:(\d+):\d+/)?.[1]
  throw new Error('Password test failed during ' + phase + ' (' + error.name + ', line ' + line + ')')
} finally {
  await browser.close()
  server.close()
}
