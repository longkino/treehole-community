// A single 429 per case, a simulated clock and only loopback HTTP. Any premature
// extra POST is counted and rejected by the route, never replayed to the store.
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
const page = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 350, height: 700 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(25000)
const owner = { username: 'Café原有成员', password: creationCode() }
const friend = { username: '同网好友', password: creationCode() }
const newcomer = { username: 'Café新成员', password: creationCode() }
const verify = '/api/invites/check',
  login = '/api/login',
  register = '/api/register'
const faults = new Map(),
  requests = [],
  errors = [],
  findings = []
const count = (path) => requests.filter((r) => r === path).length
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const entry = page.locator('.entry .primary')
const dialog = page.locator('.account-dialog')
const submit = dialog.locator('.primary')
const code = page.getByLabel('邀请码', { exact: true })
const user = dialog.locator('input[autocomplete=username]')
const pass = dialog.locator('input[autocomplete$="-password"]')
const gate = () => page.locator('.entry-login').waitFor()
const settle = () => page.waitForTimeout(160)
async function feed() {
  const root = page.locator('.feed')
  for (let i = 0; i < 40 && !(await root.isVisible()); i++) {
    await page.clock.fastForward(300)
    await page.waitForTimeout(160)
  }
  if (!(await root.isVisible()))
    console.log('Missing feed', {
      dialog: await dialog.count(),
      error: await dialog.locator('.error').count(),
      last: requests.at(-1),
    })
  await root.waitFor({ timeout: 10000 })
}
const step = async (ms) => {
  await page.clock.fastForward(ms)
  await settle()
}
function check(label, ok, extra = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(extra))
  if (!ok) findings.push(label)
}
async function api(ctx, path, data) {
  const resp = await ctx.request.fetch(origin + path, {
    headers: { origin },
    data,
    method: data ? 'POST' : 'GET',
  })
  assert.equal(resp.status(), 200, path)
  return resp.json()
}
page.on('pageerror', (err) => errors.push(err.name))
await page.route('**/*', async (route) => {
  const req = route.request(),
    url = new URL(req.url())
  if (url.origin !== origin) return route.abort()
  if (req.method() !== 'POST') return route.continue()
  const path = url.pathname
  requests.push(path)
  const fault = faults.get(path)
  if (!fault) return route.continue()
  if (fault.account && req.postDataJSON().username.normalize('NFC').trim() !== fault.account)
    return route.continue()
  if (fault.first) {
    fault.first = false
    if (fault.held) await fault.held.promise
    return route.fulfill({
      status: 429,
      headers: { 'Retry-After': '20' },
      json: { error: '操作太快了，请稍后再试' },
    })
  }
  return route.fulfill({ status: 400, json: { error: '本地测试已拦截额外提交' } })
})
async function start(path, target, account, hold = false) {
  const held = hold ? Promise.withResolvers() : undefined
  faults.set(path, { first: true, held, account: account?.username })
  const before = count(path)
  const sent = page.waitForRequest(origin + path)
  await target.tap()
  await sent
  if (held) {
    try {
      await target.evaluate((b) => {
        b.form.requestSubmit()
        b.form.requestSubmit()
      })
      await settle()
      check('in flight submit remains single', count(path) === before + 1, {
        path,
        calls: count(path) - before,
      })
    } finally {
      held.resolve()
    }
  }
  await page.getByText('操作太快了，请稍后再试', { exact: true }).last().waitFor()
  await settle()
  return count(path)
}
async function repeat(path, target, field, baseline) {
  await target.evaluate((b) => b.click())
  await settle()
  await field.press('Enter')
  await settle()
  await target.evaluate((b) => b.form.requestSubmit())
  await settle()
  check(
    'click Enter and form submit respect ' + path,
    (await target.isDisabled()) && count(path) === baseline,
    { extra: count(path) - baseline },
  )
}
async function manual(path, target, baseline) {
  const before = count(path)
  await step(19999)
  // The compact verification arrow announces the wait in its accessible name.
  const label = (await target.getAttribute('aria-label')) ?? (await target.innerText())
  const locked = (await target.isDisabled()) && /1 秒后重试/.test(label)
  await step(1)
  check('no automatic replay ' + path, locked && (await target.isEnabled()) && count(path) === before, {
    locked,
    noReplay: count(path) === before,
  })
  faults.delete(path)
  await target.tap()
  if (path === verify) await user.waitFor()
  else if (path === '/api/communities/join') await dialog.waitFor({ state: 'hidden' })
  else await feed()
  check('one manual retry ' + path, count(path) === baseline + 1, { afterInitial: count(path) - baseline })
}
async function logout() {
  await button('个人菜单').tap()
  await button('退出登录').tap()
  await gate()
}
async function credentials(account) {
  await user.fill(account.username)
  await pass.fill(account.password)
}
async function fields(account) {
  return (await user.inputValue()) === account.username && (await pass.inputValue()) === account.password
}
async function notStored(extra) {
  const needles = [...extra, grant, ...[owner, friend, newcomer].flatMap((x) => [x.username, x.password])]
  return page.evaluate((needles) => {
    const stored = JSON.stringify([localStorage, sessionStorage, location.href, history.state, window.name])
    return !needles.some((value) => stored.includes(value))
  }, needles)
}
async function memberActions(invite) {
  const join = '/api/communities/join'
  const create = '/api/communities'
  const field = dialog.locator('input')
  async function reopen() {
    await button('切换社区').tap()
    await button('加入社区').waitFor()
    assert.equal(await button('创建社区').count(), 0)
    await button('加入社区').tap()
    await field.fill(invite)
    assert.equal(await button('创建新社区').count(), 0)
  }
  await reopen()
  const j = await start(join, submit)
  await repeat(join, submit, field, j)
  await button('关闭').tap()
  await button('切换社区').tap()
  await button('邀请朋友').tap()
  const current = page.getByLabel('当前邀请码')
  await current.waitFor()
  check('join limit leaves member sharing available', (await current.inputValue()) === invite)
  assert.equal(await button('立即更换邀请码').count(), 0)
  await button('关闭').tap()
  await reopen()
  await repeat(join, submit, field, j)
  await manual(join, submit, j)
  check(
    'no direct creation or rotation during sharing or joining',
    count(create) === 0 && count('/api/communities/1/invite') === 0,
  )
  const avatar = '/api/avatar'
  await button('个人菜单').tap()
  await button('更换头像').tap()
  const icons = dialog.locator('.avatar-choices button')
  await icons.nth(3).tap()
  const a = await start(avatar, submit)
  await icons.nth(4).tap()
  await repeat(avatar, submit, icons.nth(4), a)
  await button('关闭').tap()
  await button('个人菜单').tap()
  await button('更换头像').tap()
  check('avatar edit waits even after reopen', await submit.isDisabled())
  await step(20001)
  check('avatar request only after manual confirmation', (await submit.isEnabled()) && count(avatar) === a)
  faults.delete(avatar)
  await icons.nth(4).tap()
  await submit.tap()
  await dialog.waitFor({ state: 'hidden' })
  check('one explicit avatar retry', count(avatar) === a + 1 && (await api(page, '/api/me')).user.avatar === 4)
  faults.clear()
}
try {
  const seed = await browser.newContext()
  await api(seed, register, { ...owner, inviteCode: grant, avatar: 0, communityName: '夜路' })
  const invite = (await api(seed, '/api/communities/1/invite')).code
  await api(seed, register, { ...friend, inviteCode: invite, avatar: 1 })
  await seed.close()
  await page.clock.install()
  await page.goto(origin)
  await gate()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 900))
  await code.fill(invite)
  const v = await start(verify, entry, null, true)
  await code.fill(creationCode())
  await code.fill(invite)
  await repeat(verify, entry, code, v)
  await button('已有账号，去登录').tap()
  check('invite throttle keeps login available', await submit.isEnabled())
  await button('返回邀请码入口').tap()
  check(
    'entry changes preserve the invite in memory',
    (await code.inputValue()) === invite && (await notStored([invite])),
  )
  await manual(verify, entry, v)
  await credentials(newcomer)
  await button('显示密码').tap()
  const r = await start(register, submit, newcomer, true)
  check(
    'signup credentials remain masked',
    (await fields(newcomer)) && (await pass.getAttribute('type')) === 'password',
  )
  await button('重新输入邀请码').tap()
  await dialog.getByLabel('新邀请码').fill(invite)
  await user.fill(' ' + newcomer.username.normalize('NFD') + ' ')
  await pass.fill(newcomer.password + 'x')
  await repeat(register, submit, pass, r)
  await credentials(newcomer)
  check('registration values remain in form only', (await fields(newcomer)) && (await notStored([invite])))
  await manual(register, submit, r)
  await logout()
  await button('已有账号，去登录').tap()
  await credentials(owner)
  await button('显示密码').tap()
  const l = await start(login, submit, owner, true)
  check(
    'login credentials remain masked',
    (await fields(owner)) && (await pass.getAttribute('type')) === 'password',
  )
  await user.fill(friend.username)
  check('unrelated username remains eligible', await submit.isEnabled())
  await user.fill(' ' + owner.username.normalize('NFD') + ' ')
  await repeat(login, submit, pass, l)
  await button('返回邀请码入口').tap()
  await button('已有账号，去登录').tap()
  check(
    'a reopened form never carries the old password',
    (await pass.inputValue()) === '' && (await user.inputValue()) === '',
  )
  await credentials(owner)
  await repeat(login, submit, pass, l)
  check('no account or secret persisted', await notStored([invite]))
  await manual(login, submit, l)
  await logout()
  await code.fill(invite)
  await entry.tap()
  await credentials(owner)
  await start(register, submit, owner)
  await button('关闭').tap()
  await code.fill(invite)
  await start(verify, entry, null)
  await button('已有账号，去登录').tap()
  await credentials(owner)
  const before = count(login)
  await submit.tap()
  await feed()
  check(
    'existing member can sign in during invite and registration limits',
    count(login) === before + 1 && (await api(page, '/api/me')).user.username === owner.username,
  )
  faults.clear()
  await logout()
  await button('已有账号，去登录').tap()
  await credentials(owner)
  await start(login, submit, owner)
  await credentials(friend)
  await submit.tap()
  await feed()
  check(
    'a second account can log in normally during the first account limit',
    (await api(page, '/api/me')).user.username === friend.username && (await notStored([invite])),
  )
  await memberActions(invite)
  assert.deepEqual(errors, [])
  assert.deepEqual(findings, [])
} finally {
  await browser.close()
  server.close()
}
