// Local only. Set ENROLLMENT_TIMEOUT=1 to also wait for the real 25-second timeout.
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const check = '登录已有账号'
const retry = '继续注册'
const errors = []
async function register(name, invite, owner, committed) {
  const width = owner ? 375 : committed ? 320 : 390
  const timeout = owner && process.env.ENROLLMENT_TIMEOUT === '1'
  const initial = ['/api/invites/check', '/api/register']
  const beforeLogin = timeout ? [...initial, '/api/register'] : initial
  const p = await browser.newPage({
    viewport: { width, height: owner ? 812 : 700 },
    isMobile: true,
    hasTouch: true,
  })
  p.setDefaultTimeout(45000)
  p.on('pageerror', (e) => errors.push(e.name))
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const secret = creationCode()
  const sends = []
  p.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.method() === 'POST') sends.push(path)
    if ([secret, invite, name].some((value) => r.url().includes(value))) errors.push('credential in URL')
    if (path === '/api/login') assert.deepEqual(Object.keys(r.postDataJSON()).sort(), ['password', 'username'])
  })
  await p.goto(origin)
  await p.locator('.entry').getByLabel('邀请码', { exact: true }).fill(invite)
  await button(p, '验证邀请码').tap()
  if (owner) await p.getByPlaceholder('给你的社区起个名字', { exact: false }).fill('晚风')
  await button(p, '青蛙').tap()
  const user = p.locator('[autocomplete="username"]'),
    pass = p.locator('.password input')
  await user.fill(name)
  await pass.fill(secret)
  if (width === 320) await p.setViewportSize({ width, height: 400 })
  const submit = button(p, owner ? '注册并创建社区' : '注册并加入社区')
  await p.route(
    '**/api/register',
    async (route) => {
      if (committed) {
        const res = await route.fetch()
        assert.equal(res.status(), 200)
        await p.context().clearCookies()
      }
      if (timeout) await new Promise((resolve) => setTimeout(resolve, 27500))
      await route.abort('connectionreset').catch(() => {})
    },
    { times: 1 },
  )
  await submit.scrollIntoViewIfNeeded()
  const rect = await submit.boundingBox()
  const tapOriginal = () => p.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2)
  const started = Date.now()
  await tapOriginal()
  await p.locator('.modal [role=alert]').waitFor()
  if (timeout) {
    const elapsed = Date.now() - started
    assert.ok(elapsed >= 24000)
    console.log('Registration timeout after', elapsed, 'ms')
  }
  assert.equal(await p.locator('.feed').count(), 0)
  assert.ok((await user.inputValue()) === name && (await pass.inputValue()) === secret)
  assert.deepEqual(sends, initial)
  for (const option of [check, retry]) {
    const r = await button(p, option).boundingBox()
    assert.ok(
      r && r.x >= 0 && r.x + r.width <= width + 1 && r.y >= 0 && r.y + r.height <= p.viewportSize().height,
      'Recovery option not visible at ' + width,
    )
  }
  await tapOriginal()
  await tapOriginal()
  await p.keyboard.press('Enter')
  assert.deepEqual(sends, initial)
  assert.equal(await pass.getAttribute('type'), 'password')
  assert.equal(await p.locator('.account-dialog .primary').isDisabled(), true)
  await user.fill(name + 'x')
  await user.fill(name)
  await pass.fill(secret + 'x')
  await pass.fill(secret)
  assert.equal(await button(p, check).count(), 1)
  if (owner) {
    await button(p, retry).tap()
    if (timeout) {
      await submit.tap()
      await button(p, '切换到登录').waitFor()
      assert.equal(await button(p, check).count(), 1)
    } else await button(p, '重新输入邀请码').tap()
    await p.getByLabel('新创建码').fill(creationCode())
    await p.getByPlaceholder('给你的社区起个名字', { exact: false }).fill('另一间小屋')
    await button(p, '黑猫').tap()
  }
  await button(p, check).tap()
  assert.equal(await p.locator('.avatar-choices').count(), 0)
  assert.equal(await p.getByLabel('新创建码').count(), 0)
  assert.ok((await user.inputValue()) === name && (await pass.inputValue()) === secret)
  assert.deepEqual(sends, beforeLogin)
  assert.equal(
    await p.evaluate(
      (values) =>
        values.some((v) =>
          JSON.stringify([
            localStorage,
            sessionStorage,
            location.href,
            document.cookie,
            document.body.innerText,
          ]).includes(v),
        ),
      [secret, invite, name],
    ),
    false,
  )
  if (owner) {
    const gate = Promise.withResolvers()
    await p.route(
      '**/api/login',
      async (route) => {
        await gate.promise
        await route.continue()
      },
      { times: 1 },
    )
    const sent = p.waitForRequest('**/api/login')
    await button(p, '登录').tap()
    await sent
    try {
      assert.equal(await button(p, retry).isEnabled(), false)
      assert.equal(await user.isEditable(), false)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Enter')
      await p.locator('.account-dialog form').evaluate((form) => form.requestSubmit())
      assert.deepEqual(sends, [...beforeLogin, '/api/login'])
      assert.equal(await p.locator('.account-dialog').count(), 1)
    } finally {
      gate.resolve()
    }
  } else await button(p, '登录').tap()
  if (!committed) {
    await p
      .locator('.modal [role=alert]')
      .filter({ hasText: /没有|正确|未完成/ })
      .waitFor()
    assert.ok((await user.inputValue()) === name && (await pass.inputValue()) === secret)
    await button(p, retry).tap()
    assert.equal(await button(p, '青蛙').getAttribute('aria-pressed'), 'true')
    await submit.tap()
  }
  await p.locator('.feed').waitFor()
  const me = await (await p.request.get(origin + '/api/me')).json()
  assert.ok(me.user.username === name && me.user.avatar === 4 && me.communities[0].name === '晚风')
  assert.deepEqual(sends, [...beforeLogin, '/api/login', ...(!committed ? ['/api/register'] : [])])
  console.log('PASS', width, 'px, same-position taps, edits, explicit login and retry. Committed:', committed)
  return p
}
try {
  const a = await register('local-founder', code, true, true)
  const invite = await a.getByLabel('当前邀请码').inputValue()
  await button(a, '关闭').tap()
  await a.close()
  const b = await register('local-active', invite, false, true)
  const c = await register('local-retry', invite, false, false)
  for (const p of [b, c]) {
    const me = await (await p.request.get(origin + '/api/me')).json()
    assert.equal(me.communities.length, 1)
    assert.equal(me.communities[0].memberCount, 3)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.close()
}
