// One headless phone, loopback HTTP only. All posts, drafts and logins are fictional.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const grant = creationCode(),
  unused = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, unused] })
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

const wall = Date.now
let elapsed = 0
Date.now = () => wall() + elapsed
const calls = [],
  issues = [],
  errors = []
const host = await browser.newContext()
const owner = { username: '云杉管理员', password: creationCode() }
const guest = { username: '林间读者', password: creationCode() }
const api = '/api/communities/1/invite'
const dialog = p.getByRole('dialog')
const code = p.getByLabel('当前邀请码', { exact: true })
const entry = p.getByLabel('邀请码', { exact: true })
const name = dialog.locator('[autocomplete=username]')
const pass = dialog.locator('.password input')
const replacement = dialog.getByLabel('新邀请码', { exact: true })
const avatar = dialog.locator('.avatar-choices button')
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const wait = () => p.waitForTimeout(190)
async function tap(name, root = p) {
  await button(name, root).tap()
  await wait()
}
async function request(ctx, path, data, status = 200) {
  const res = await ctx.request.fetch(origin + path, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { origin },
    maxRedirects: 0,
  })
  assert.equal(res.status(), status, path)
  return res.json()
}
const count = (path, method = 'POST') => calls.filter((k) => k === method + ' ' + path).length
function report(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}

const join = '/api/communities/join'
const sensitive = [grant, unused]
await p.addInitScript(() => {
  window.writes = []
  const post = BroadcastChannel.prototype.postMessage
  BroadcastChannel.prototype.postMessage = function (value) {
    writes.push(JSON.stringify(value))
    return post.call(this, value)
  }
  const store = Storage.prototype.setItem
  Storage.prototype.setItem = function (key, value) {
    writes.push(key, value)
    return store.call(this, key, value)
  }
})
p.on('pageerror', (e) => errors.push(e.name))
await p.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  if (sensitive.some((item) => url.href.includes(item))) errors.push('credential in URL')
  if (
    url.pathname === '/api/login' &&
    Object.keys(r.request().postDataJSON()).sort().join() !== 'password,username'
  )
    errors.push('unexpected login payload')
  if (url.pathname.startsWith('/api/')) calls.push(r.request().method() + ' ' + url.pathname)
  return r.continue()
})
async function logout() {
  await tap('个人菜单')
  await tap('退出登录')
  await entry.waitFor()
}
async function verify(invite) {
  sensitive.push(invite)
  await entry.fill(invite)
  await tap('验证邀请码')
  await name.waitFor()
}
const intact = async () =>
  (await name.inputValue()) === guest.username &&
  (await pass.inputValue()) === guest.password &&
  (await avatar.nth(4).getAttribute('aria-pressed')) === 'true'
const advance = async () => {
  elapsed += 86401000
  await p.clock.fastForward(86401000)
  await wait()
}
try {
  await request(p, '/api/register', { ...owner, avatar: 0, inviteCode: grant, communityName: '云杉林' })
  await request(host, '/api/login', owner)
  await p.clock.install()
  await p.goto(origin)
  await logout()
  await verify(unused)
  await tap('登录已有账号')
  await name.fill(owner.username)
  await pass.fill(owner.password)
  await tap('登录', dialog)
  await button('个人菜单').waitFor()
  const stillValid = (await request(host, '/api/invites/check', { code: unused })).creating
  report(
    'switching to login never consumes a founder code',
    stillValid && count(join) === 0 && (await request(p, '/api/me')).communities.length === 1,
  )
  // Redeem the unused grant independently before advancing past its deadline.
  const readerHost = await browser.newContext()
  const reader = await request(readerHost, '/api/register', {
    username: '书友会发起人',
    password: creationCode(),
    avatar: 1,
    inviteCode: unused,
    communityName: '读书会',
  })
  const destinationPath = '/api/communities/' + reader.communities[0].id + '/invite'
  await request(host, destinationPath, undefined, 403)
  calls.length = 0
  await tap('切换社区')
  await tap('管理邀请码')
  await code.waitFor()
  for (const [width, height] of [
    [320, 540],
    [375, 740],
    [568, 280],
  ]) {
    await p.setViewportSize({ width, height })
    await wait()
    const rotate = button('立即更换邀请码')
    await rotate.scrollIntoViewIfNeeded()
    await wait()
    const rect = await rotate.boundingBox()
    const point = [Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2)]
    const before = count(api)
    await p.touchscreen.tap(...point)
    await button('确定更换').waitFor()
    const target = await p.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent === '确定更换',
      point,
    )
    await p.touchscreen.tap(...point)
    await wait()
    report('second touch never confirms rotation', !target && count(api) === before, {
      width,
      height,
      hit: target,
      posts: count(api) - before,
    })
    if (await button('取消', dialog).isVisible()) await tap('取消', dialog)
    await code.waitFor()
  }
  await p.setViewportSize({ width: 320, height: 540 })
  const rotate = button('立即更换邀请码')
  await rotate.focus()
  await rotate.press('Enter')
  await button('取消', dialog).waitFor()
  await wait()
  const confirmation = await button('确定更换', dialog).evaluate((el) => ({
    cancelFocused: document.activeElement?.textContent === '取消',
    inside: el.getBoundingClientRect().bottom <= visualViewport.height + visualViewport.offsetTop,
    focus: document.activeElement?.tagName,
  }))
  report(
    'rotation confirmation focuses the safe choice',
    confirmation.cancelFocused && confirmation.inside,
    confirmation,
  )
  await button('取消', dialog).press('Enter')
  await wait()
  report('cancel restores rotation trigger', await rotate.evaluate((el) => el === document.activeElement))
  const initial = await code.inputValue()
  const before = count(api, 'GET')
  await advance()
  await code.waitFor()
  const next = await code.inputValue()
  report('natural rollover exposes only one fresh code', next !== initial && count(api, 'GET') === before + 1, {
    reads: count(api, 'GET') - before,
  })
  await request(host, '/api/invites/check', { code: initial }, 400)
  await tap('立即更换邀请码')
  await tap('确定更换')
  await code.waitFor()
  const invite = await code.inputValue()
  report('manual rotation preserves community and invalidates the old code', invite !== next)
  await request(host, '/api/invites/check', { code: next }, 400)
  await tap('关闭', dialog)
  await logout()
  await verify(invite)
  await avatar.nth(4).tap()
  await name.fill(guest.username)
  await pass.fill(guest.password)
  await tap('显示密码', dialog)
  await advance()
  await tap('注册并加入社区')
  await replacement.waitFor()
  const expired = await replacement.evaluate((e) => ({
    focused: e === document.activeElement,
    inside: e.getBoundingClientRect().bottom <= visualViewport.height + visualViewport.offsetTop,
  }))
  report(
    'expiration keeps credentials and avatar, remasks password and focuses replacement',
    (await intact()) && (await pass.getAttribute('type')) === 'password' && expired.focused && expired.inside,
    expired,
  )
  const fresh = (await request(host, api)).code
  await replacement.fill(fresh)
  const current = (await request(host, api, {})).code
  await tap('注册并加入社区')
  await dialog.getByRole('alert').waitFor()
  report(
    'a second rotation keeps the same registration draft',
    (await intact()) && (await replacement.inputValue()) === '',
  )
  await replacement.fill(current)
  await tap('注册并加入社区')
  await button('个人菜单').waitFor()
  const actual = await request(p, '/api/me')
  report(
    'only the intended community and preset avatar were saved',
    actual.user.username === guest.username &&
      actual.user.avatar === 4 &&
      actual.communities.length === 1 &&
      actual.communities[0].id === 1,
  )
  await logout()
  await verify(current)
  await name.fill(guest.username)
  await pass.fill(guest.password)
  await tap('注册并加入社区')
  await dialog.getByRole('alert').filter({ hasText: '用户名' }).waitFor()
  const switchLogin = dialog.getByRole('button', { name: /已有账号|切换到登录/ }).first()
  report('existing account can choose login without discarding the form', await switchLogin.isVisible())
  if (await switchLogin.isVisible()) {
    await switchLogin.tap()
    await wait()
    report(
      'switching to login leaves password blank',
      (await pass.inputValue()) === '' && (await name.inputValue()) === guest.username,
    )
    await name.fill('输错一位')
    await pass.fill(creationCode())
    await tap('首次注册')
    report(
      'returning restores only the registration draft',
      (await name.inputValue()) === guest.username && (await pass.inputValue()) === guest.password,
    )

    await switchLogin.tap()
    await wait()
    report(
      'login choice waits for explicit submit and retains name',
      count('/api/login') === 0 &&
        (await name.inputValue()) === guest.username &&
        (await pass.getAttribute('type')) === 'password' &&
        (await pass.inputValue()) === '',
    )
    await name.fill('输错一位')
    await pass.fill(guest.password)
    await tap('登录', dialog)
    await dialog.getByRole('alert').waitFor()
    report(
      'a mistaken name never creates or joins an account',
      count(join) === 0 && (await name.inputValue()) === '输错一位',
    )
    await name.fill(guest.username)
    const btn = button('登录', dialog)
    await btn.scrollIntoViewIfNeeded()
    const rect = await btn.boundingBox()
    await tap('登录', dialog)
    await button('确认使用邀请码').waitFor()
    const same = await p.evaluate(
      (r) =>
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.textContent ===
        '确认使用邀请码',
      rect,
    )
    report('login is distinct from an intentional membership confirmation', !same && count(join) === 0, {
      overlap: same,
    })
    await tap('确认使用邀请码')
  } else {
    await tap('关闭', dialog)
    await tap('已有账号，去登录')
    await name.fill(guest.username)
    await pass.fill(guest.password)
    await tap('登录', dialog)
  }
  await button('个人菜单').waitFor()
  const latest = await request(host, api, {})
  const login = await request(p, '/api/me')
  report(
    'rotation does not disturb existing accounts or require reenrollment',
    login.user.username === guest.username && login.communities[0].id === 1 && current !== latest.code,
  )

  report(
    'confirming an existing community retains the same alias',
    login.communities.length === 1 && actual.communities[0].alias === login.communities[0].alias,
  )
  const extra = (await request(readerHost, destinationPath)).code
  const signIn = async (invite) => {
    elapsed += 62000
    await p.clock.fastForward(62000)
    await logout()
    await verify(invite)
    await tap('登录已有账号')
    await name.fill(guest.username)
    await pass.fill(guest.password)
    await tap('登录', dialog)
  }
  const start = count(join)
  await signIn(extra)
  await button('确认使用邀请码').waitFor()
  report(
    'offer never displays or leaks the current code',
    !(await p.evaluate(
      (value) =>
        [
          document.body.innerHTML,
          location.href,
          JSON.stringify(writes),
          JSON.stringify([sessionStorage, localStorage]),
        ].some((s) => s.includes(value)),
      extra,
    )),
  )
  await tap('暂不加入')
  await button('个人菜单').waitFor()
  report(
    'skipping an invitation sends no membership request',
    count(join) === start && (await request(p, '/api/me')).communities.length === 1,
  )
  await signIn(extra)
  await button('确认使用邀请码').waitFor()
  const renewed = (await request(readerHost, destinationPath, {})).code
  sensitive.push(renewed)
  await tap('确认使用邀请码')
  await replacement.waitFor()
  report(
    'expiration during login requests a new code but preserves login',
    (await replacement.inputValue()) === '' && (await request(p, '/api/me')).user.username === guest.username,
  )
  await replacement.fill(renewed)
  await tap('确认使用邀请码')
  await button('个人菜单').waitFor()
  const second = await request(p, '/api/me')
  report(
    'explicit replacement joins once and opens the intended community',
    count(join) === start + 2 &&
      second.communities.length === 2 &&
      (await button('切换社区').innerText()).includes('读书会'),
  )
  await tap('切换社区')
  await tap('邀请朋友', p.locator('.communities'))
  await code.waitFor()
  report(
    'a member can share only the current community code without rotation controls',
    (await code.inputValue()) === renewed && !(await button('立即更换邀请码').count()),
  )
  await request(p, destinationPath, {}, 403)
  await request(p, '/api/communities', { name: '禁止创建' }, 403)
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => (window.copiedInvite = text) },
    })
  })
  const rotated = (await request(readerHost, destinationPath, {})).code
  sensitive.push(rotated)
  await tap('复制邀请码', dialog)
  report(
    'a member copying after owner rotation receives only the fresh code',
    rotated !== renewed &&
      (await code.inputValue()) === rotated &&
      (await p.evaluate((value) => window.copiedInvite === value, rotated)),
  )
  const priorReads = count(destinationPath, 'GET')
  await advance()
  await code.waitFor()
  const shared = await code.inputValue()
  sensitive.push(shared)
  report(
    'an open member dialog follows automatic rotation once and agrees with the founder',
    shared !== rotated &&
      count(destinationPath, 'GET') === priorReads + 1 &&
      shared === (await request(readerHost, destinationPath)).code &&
      count(destinationPath) === 0,
  )
  await request(host, '/api/invites/check', { code: rotated }, 400)
  await tap('关闭', dialog)
  const leaked = await p.evaluate(
    (values) =>
      values.some((value) =>
        [location.href, JSON.stringify(writes), JSON.stringify([sessionStorage, localStorage])].some((s) =>
          s.includes(value),
        ),
      ),
    sensitive,
  )
  report('no invite sent into storage, router or tab signals', !leaked)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  Date.now = wall
  await browser.close()
  server.closeAllConnections()
  server.close()
}
