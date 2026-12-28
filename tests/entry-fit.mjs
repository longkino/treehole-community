// Check initial visibility and pointer hit testing without Playwright's automatic scrolling.
// Loopback HTTP and generated accounts only. Simulate a keyboard that shrinks only visualViewport.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
const grant = creationCode()
const extraGrant = creationCode()
const service = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
service.listen(0, '127.0.0.1')
await once(service, 'listening')
const origin = 'http://127.0.0.1:' + service.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const seed = await browser.newContext()
async function api(path, data) {
  const r = await seed.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
    maxRedirects: 0,
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
const user = { username: '小松鼠', password: creationCode() }
const errors = [],
  issues = []
function check(label, ok, extra) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(extra ?? {}))
  if (!ok) issues.push(label)
}
async function use(mobile, code) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: mobile ? 320 : 1280, height: mobile ? 568 : 720 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
  })
  const p = await ctx.newPage()
  const cdp = await ctx.newCDPSession(p)
  const action = mobile ? 'touch' : 'mouse'
  const settle = () => p.waitForTimeout(140)
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => errors.push(e.name))
  await p.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  const locate = (s) => p.locator(s)
  const login = locate('.entry-login'),
    verify = locate('.entry-content .primary'),
    invite = locate('.entry-code input')
  const modal = locate('.account-dialog'),
    submit = modal.locator('.button.primary')
  const userField = modal.locator('input[autocomplete="username"]'),
    passField = modal.locator('.password input')
  const community = p.getByRole('button', { name: '切换社区' })
  async function resize(w, h) {
    await p.setViewportSize({ width: w, height: h })
    await p.evaluate(() => window.scrollTo(0, 0))
    await settle()
  }
  async function keyboard(height) {
    await p.evaluate((h) => {
      const v = visualViewport
      if (h) Object.defineProperty(v, 'height', { value: h, configurable: true })
      else delete v.height
      v.dispatchEvent(new Event('resize'))
    }, height)
    await settle()
  }
  async function point(el) {
    return el.evaluate((e) => {
      const r = e.getBoundingClientRect(),
        x = r.x + r.width / 2,
        y = r.y + r.height / 2
      const v = visualViewport,
        L = v.offsetLeft,
        T = v.offsetTop
      const clip = e.closest('.modal')?.getBoundingClientRect()
      const visible =
        r.top >= Math.max(T, clip?.top ?? 0) - 1 &&
        r.left >= Math.max(L, clip?.left ?? 0) - 1 &&
        r.right <= Math.min(L + v.width, clip?.right ?? Infinity) + 1 &&
        r.bottom <= Math.min(T + v.height, clip?.bottom ?? Infinity) + 1
      return {
        fit: visible && e.contains(document.elementFromPoint(x, y)),
        x,
        y,
        top: Math.round(r.top - T),
        bottom: Math.round(r.bottom - T),
        height: Math.round(r.height),
      }
    })
  }
  async function hit(el) {
    const box = await point(el)
    assert.ok(box.fit, 'off-screen click attempt ' + JSON.stringify(box))
    if (mobile) await p.touchscreen.tap(box.x, box.y)
    else await p.mouse.click(box.x, box.y)
    await settle()
  }
  async function scroll(el) {
    await el.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await settle()
  }
  async function close() {
    await keyboard(0)
    await p.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    await settle()
  }
  await p.goto(origin)
  await login.waitFor()
  await p.evaluate(() => document.fonts.ready)
  async function description(selector) {
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })
    return nodes[0]?.description?.value || ''
  }
  const help = await description('.entry-code input')
  check(action + ' invitation field explains its source', help.includes('朋友') && help.includes('邀请码'), {
    length: help.length,
  })
  await hit(login)
  await modal.waitFor()
  const cue = await description('.account-dialog .password input')
  check(action + ' password warns about irrecoverability', cue.includes('无法找回或重置'), {
    length: cue.length,
  })
  await close()
  for (const [w, h] of mobile
    ? [
        [320, 480],
        [320, 568],
        [375, 667],
        [390, 844],
        [667, 320],
        [740, 360],
      ]
    : [
        [1366, 768],
        [1280, 720],
        [1024, 576],
        [768, 480],
        [640, 360],
      ]) {
    await resize(w, h)
    const a = await point(verify),
      b = await point(login),
      c = await point(invite),
      d = await point(locate('.entry-content p'))
    check(action + ' first screen ' + w + 'x' + h, a.fit && b.fit && c.fit && d.fit, {
      invite: c.top,
      verify: a.bottom,
      login: b.bottom,
      loginHeight: b.height,
    })
    if (!b.fit) await scroll(login)
    await hit(login)
    await modal.waitFor()
    const notice = await point(modal.locator('.notice span'))
    const go = await point(submit)
    check(action + ' login ' + w + 'x' + h, notice.fit && go.fit && go.height >= 40, {
      notice: notice.bottom,
      submit: go.bottom,
      height: go.height,
    })
    await close()
  }
  await resize(mobile ? 320 : 1280, mobile ? 568 : 720)
  if (mobile) {
    for (const zoom of [1.5, 2]) {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: zoom })
      await login.focus()
      await login.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }))
      await settle()
      await p.keyboard.press('Enter')
      await modal.waitFor()
      await settle()
      const textCenter = (el) =>
        el.evaluate((e) => {
          const v = visualViewport,
            r = e.getBoundingClientRect()
          const x = r.x + r.width / 2 - v.offsetLeft,
            y = r.y + r.height / 2 - v.offsetTop
          return {
            center: x >= 0 && x <= v.width && y >= 0 && y <= v.height,
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(v.width),
            height: Math.round(v.height),
          }
        })
      const focused = await textCenter(userField)
      check('username after entering magnified ' + zoom, focused.center, focused)
      await p.keyboard.press('Tab')
      await p.keyboard.press('Tab')
      await p.keyboard.press('Tab')
      await settle()
      const confirm = await textCenter(submit)
      check(
        'focused login text at magnification ' + zoom,
        confirm.center &&
          confirm.x >= 18 &&
          confirm.x <= confirm.width - 18 &&
          (await submit.evaluate((e) => e === document.activeElement)),
        confirm,
      )
      await close()
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
    }
    await resize(320, 568)
  }
  await invite.fill(code)
  if (mobile) {
    await keyboard(300)
    const field = await point(invite),
      confirm = await point(verify)
    check('entry when keyboard leaves 300px without layout resize', field.fit && confirm.fit, {
      invite: field.bottom,
      verify: confirm.bottom,
    })
    await keyboard(0)
    await p.setViewportSize({ width: 320, height: 300 })
    await settle()
    const a = await point(invite),
      b = await point(verify)
    check('entry after keyboard resizes the window to 300px', a.fit && b.fit, {
      invite: a.bottom,
      verify: b.bottom,
    })
    await resize(320, 568)
  }
  await scroll(verify)
  await hit(verify)
  await modal.waitFor()
  const existing = modal.getByRole('button', { name: '登录已有账号' })
  const welcome = modal.locator('.verified-code')
  if (mobile) await keyboard(300)
  const ex = await point(existing),
    msg = await point(welcome)
  check(action + ' invitation success offers both paths immediately', ex.fit && msg.fit, {
    login: ex.top,
    verified: msg.top,
    offset: await modal.evaluate((e) => Math.round(e.scrollTop)),
  })
  await keyboard(0)
  await userField.fill('临时用户' + action)
  await passField.fill(creationCode())
  if (mobile) await keyboard(300)
  const register = await point(submit)
  const warning = await point(modal.locator('.notice span'))
  check(action + ' register when editing the password', register.fit && warning.fit, {
    warning: warning.bottom,
    submit: register.bottom,
  })
  if (!register.fit) await scroll(submit)
  await hit(submit)
  await keyboard(0)
  await community.waitFor()
  check(action + ' registered with actual pointer', await community.isVisible())
  await hit(p.getByRole('button', { name: '个人菜单' }))
  await hit(p.getByRole('button', { name: '退出登录' }))
  await login.waitFor()
  await resize(mobile ? 320 : 1280, mobile ? 568 : 720)
  if (!(await point(login)).fit) await scroll(login)
  await hit(login)
  if (mobile) await keyboard(300)
  await userField.fill(user.username)
  await p.keyboard.press('Tab')
  assert.equal(await passField.evaluate((e) => e === document.activeElement), true)
  await passField.fill(user.password)
  await settle()
  const w = await point(modal.locator('.notice span')),
    s = await point(submit)
  check(action + ' login when editing the password', s.fit && w.fit, { warning: w.bottom, submit: s.bottom })
  if (!s.fit) await scroll(submit)
  await hit(submit)
  await keyboard(0)
  await community.waitFor()
  const current = await community.innerText()
  if (mobile) {
    await hit(community)
    const target = p
      .locator('.communities .popover button:not([aria-current])')
      .filter({ hasText: /溪边|树林/ })
      .first()
    await hit(target)
    check('community switch by touch', (await community.innerText()) !== current)
    await hit(community)
    await hit(p.locator('.communities').getByRole('button', { name: '加入社区' }))
  } else {
    await community.focus()
    await p.keyboard.press('Enter')
    await p.keyboard.press('Tab')
    if ((await p.locator(':focus').getAttribute('aria-current')) === 'true') await p.keyboard.press('Tab')
    await p.keyboard.press('Enter')
    await settle()
    check('community switch by keyboard', (await community.innerText()) !== current)
    await community.press('Enter')
    await p.locator('.communities').getByRole('button', { name: '加入社区' }).press('Enter')
  }
  await modal.waitFor()
  await modal.locator('input').fill(code)
  if (mobile) await keyboard(260)
  const join = await point(submit)
  check(action + ' join from community picker', join.fit, { confirm: join.bottom, height: join.height })
  if (!join.fit) await scroll(submit)
  await hit(submit)
  await keyboard(0)
  await modal.waitFor({ state: 'hidden' })
  check(action + ' confirm joined with actual pointer', await community.isVisible())
  await ctx.close()
}
try {
  await api('register', { ...user, avatar: 4, inviteCode: grant, communityName: '树林' })
  await api('communities/join', { code: await createInvitation(browser, origin, extraGrant, '溪边') })
  const code = (await api('communities/1/invite')).code
  await use(false, code)
  await use(true, code)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  service.closeAllConnections()
  service.close()
}
