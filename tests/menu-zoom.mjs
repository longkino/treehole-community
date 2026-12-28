// A phone-sized page with several memberships. Pinch zoom uses the visual viewport.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'

const prefix = '周末湖边散步和阅读交流小组第'
const names = ['一', '二', '三', '四', '五', '六'].map((n) => prefix + n + '站').concat('周末书屋', '周末书屋')
const creationCodes = names.map(() => creationCode())
const server = createLocalServer({ dbPath: ':memory:', creationCodes })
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
const cdp = await p.context().newCDPSession(p)
const user = '林中日记'
const issues = [],
  errors = [],
  writes = []
const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
const communities = button(p, '切换社区')
const profile = button(p, '个人菜单')
const places = p.locator('.communities .popover')
const options = places.locator('button')
const menu = p.locator('.profile .popover')
const dialog = p.locator('.account-dialog')
const avatars = dialog.locator('.avatar-choices button')
const keyboard = (k) => p.keyboard.press(k)
const move = async (n, k = 'Tab') => {
  for (let i = 0; i < n; i++) await keyboard(k)
}
const settle = () => p.waitForTimeout(220)
const focused = (target) => target.evaluate((el) => document.activeElement === el)
const hit = (target) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      v = visualViewport
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    return {
      hit: el.contains(document.elementFromPoint(x, y)),
      visible:
        x >= v.offsetLeft && x < v.offsetLeft + v.width && y >= v.offsetTop && y < v.offsetTop + v.height,
      x: Math.round(x),
      y: Math.round(y),
      zoom: v.scale,
    }
  })
const activeAvatar = () => avatars.evaluateAll((els) => els.indexOf(document.activeElement))
const native = () => p.locator('select,datalist,option,dialog').count()
function check(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(path, data) {
  const res = await p.request.fetch(origin + '/api/' + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
  })
  assert.equal(res.status(), 200, path)
  return res.json()
}
p.on('pageerror', (e) => errors.push(e.name))
p.on('dialog', async (d) => {
  errors.push(d.type())
  await d.dismiss()
})
await p.route('**/*', (route) => {
  const req = route.request(),
    url = new URL(req.url())
  if (url.origin !== origin) return route.abort()
  if (req.method() === 'POST') writes.push(url.pathname)
  return route.continue()
})
async function size(width, height) {
  await p.setViewportSize({ width, height })
  await p.evaluate(() => scrollTo(0, 0))
  await settle()
}
async function openEditor() {
  await profile.press('Enter')
  await move(3)
  assert.ok(await focused(button(menu, '更换头像')))
  await keyboard('Enter')
  await dialog.waitFor()
  await settle()
}
try {
  const first = await api('register', {
    username: user,
    password: creationCode(),
    inviteCode: creationCodes[0],
    avatar: 10,
    communityName: names[0],
  })
  const memberships = [first.communities[0]]
  for (let i = 1; i < names.length; i++) {
    const code = await createInvitation(browser, origin, creationCodes[i], names[i])
    memberships.push((await api('communities/join', { code })).community)
  }
  const ids = memberships.map((c) => c.alias)
  await p.goto(origin)
  await communities.waitFor()
  await p.evaluate(() => document.fonts.ready)
  await communities.press('Enter')
  await places.waitFor()
  await settle()
  const geometry = await places.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const left = el.querySelector('button span')
    return {
      width: innerWidth,
      right: Math.ceil(r.right),
      client: document.documentElement.clientWidth,
      total: document.documentElement.scrollWidth,
      clipped: left.scrollWidth > left.clientWidth + 1,
    }
  })
  check(
    '320px community menu stays inside the viewport',
    geometry.right <= 321 && geometry.total <= 321,
    geometry,
  )
  check('long names differing at the end remain readable', !geometry.clipped, geometry)
  const duplicates = await options.filter({ hasText: '周末书屋' }).allInnerTexts()
  check(
    'two memberships sharing a name are distinguishable',
    duplicates.length === 2 &&
      new Set(duplicates).size === 2 &&
      duplicates.every((x) => !x.includes(user)) &&
      ids.slice(-2).every((id) => duplicates.some((x) => x.includes('#' + id))),
  )
  const current = places.locator('[aria-current=true]')
  check(
    'current membership is exposed to assistive technology',
    (await current.count()) === 1 &&
      (await current.innerText().then((x) => x.includes(names[0]))) &&
      (await communities.getAttribute('aria-description'))?.includes(names[0]),
  )
  assert.equal(await native(), 0)
  await keyboard('Tab')
  assert.ok(await focused(options.first()))
  await keyboard('Tab')
  await keyboard('Enter')
  await places.waitFor({ state: 'detached' })
  await settle()
  check(
    'keyboard switch returns to the trigger',
    (await focused(communities)) && (await communities.innerText()).includes(names[1]),
  )
  await communities.tap()
  await places.waitFor()
  await options.nth(0).tap()
  await places.waitFor({ state: 'detached' })
  check('touch returns to the right membership', (await communities.innerText()).includes(names[0]))
  for (const [width, height] of [
    [568, 215],
    [320, 220],
    [640, 360],
  ]) {
    await size(width, height)
    await communities.press('Enter')
    await places.waitFor()
    await move(await options.count())
    await settle()
    const last = button(places, '加入社区'),
      end = await hit(last)
    check(
      'community list final action reachable ' + width + 'x' + height,
      (await focused(last)) && end.hit && end.visible,
      end,
    )
    await keyboard('Escape')
    assert.ok(await focused(communities))
    await profile.press('Enter')
    await move(await menu.locator('button').count())
    await settle()
    const out = button(menu, '退出登录'),
      lastProfile = await hit(out)
    check(
      'profile last action reachable ' + width + 'x' + height,
      (await focused(out)) && lastProfile.hit && lastProfile.visible,
      lastProfile,
    )
    assert.ok(!(await menu.innerText()).includes(user))
    await keyboard('Escape')
    assert.ok(await focused(profile))
  }
  await size(320, 568)
  await openEditor()
  assert.equal(await native(), 0)
  assert.equal(await avatars.count(), 12)
  const selected = avatars.nth(10)
  assert.equal(await selected.getAttribute('aria-pressed'), 'true')
  let steps = 0
  while (steps < 16 && !(await focused(selected))) {
    await keyboard('Tab')
    steps++
  }
  check('keyboard enters at the selected avatar', steps <= 2 && (await focused(selected)), { steps })
  await keyboard('ArrowUp')
  const up = await activeAvatar()
  await keyboard('ArrowDown')
  check('vertical navigation follows the six-column layout', up === 4 && (await activeAvatar()) === 10)
  await keyboard('ArrowLeft')
  const toLeft = await activeAvatar()
  await keyboard('Space')
  await settle()
  check(
    'keyboard can choose a neighbor without submitting',
    toLeft === 9 && (await avatars.nth(9).getAttribute('aria-pressed')) === 'true' && !writes.length,
    { toLeft, writes: writes.length },
  )
  await keyboard('Home')
  const home = await activeAvatar()
  await keyboard('End')
  const end = await activeAvatar()
  await keyboard('ArrowRight')
  check(
    'Home End and wrap preserve the active avatar',
    home === 0 &&
      end === 11 &&
      (await activeAvatar()) === 0 &&
      (await avatars.nth(0).getAttribute('aria-pressed')) === 'true',
  )
  await keyboard('Tab')
  check('one Tab after an avatar reaches save', await focused(button(dialog, '保存头像')))
  await keyboard('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await focused(profile))
  await profile.tap()
  await button(menu, '更换头像').tap()
  await avatars.first().waitFor()
  check(
    'cancellation does not save an avatar',
    (await selected.getAttribute('aria-pressed')) === 'true' && !writes.length,
  )
  const target = await avatars.nth(3).boundingBox()
  check('small phone avatar targets have at least 44 pixels', Math.min(target.width, target.height) >= 44, {
    width: target.width,
    height: target.height,
  })
  await avatars.nth(3).tap()
  await button(dialog, '保存头像').tap()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(writes, ['/api/avatar'])
  assert.equal((await api('me')).user.avatar, 3)
  await size(375, 640)
  for (const zoom of [1.5, 2]) {
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: zoom })
    await openEditor()
    const chosen = avatars.nth(3)
    await chosen.focus()
    await settle()
    const selectedView = await hit(chosen)
    await keyboard('Escape')
    await dialog.waitFor({ state: 'detached' })
    await settle()
    const restored = await hit(profile)
    check(
      'avatar and return focus stay visible under zoom ' + zoom,
      selectedView.visible && restored.visible && (await focused(profile)),
      { selectedView, restored },
    )
  }
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await button(p, '写树洞').tap()
  const text = p.locator('textarea:visible').first()
  await text.fill('我的阅读清单')
  const prompt = p.locator('.room-link-dialog')
  for (const member of memberships.slice(-2)) {
    await p.goto(origin + '/#play/' + member.id + '/party/9')
    await prompt.waitFor()
    const description = await prompt.locator('.room-destination').innerText()
    check(
      'draft prompt identifies the intended same-name community',
      description.includes(member.name) && description.includes('我的编号 #' + member.alias),
    )
    await button(prompt, '保留草稿，继续写').tap()
    await prompt.waitFor({ state: 'detached' })
    assert.equal(await text.inputValue(), '我的阅读清单')
  }
  await text.fill('')
  assert.equal(await native(), 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.close()
}
