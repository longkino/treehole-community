// Check text on flat sRGB backgrounds at real UI states. Artwork, gradients
// and compositing effects need separate visual review.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { roomPicker } from './room-picker.mjs'

function samples() {
  const rgba = (v) => v.match(/[\d.]+/g).map(Number)
  const blend = (a, b) => b.map((c, i) => c + (a[i] - c) * (a[3] ?? 1))
  const luminance = (rgb) =>
    rgb.reduce((s, c, i) => {
      const v = c / 255
      return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    }, 0)
  const hex = (rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
  const items = []
  for (const el of document.querySelectorAll('body *')) {
    if (
      !(el instanceof HTMLElement) ||
      !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
      el.closest('[inert], :disabled, [aria-disabled=true], .sr-only, .visually-hidden')
    )
      continue
    const field = el.matches('textarea,input')
    const hint = field && !el.value && el.placeholder
    if (
      !hint &&
      !(field && el.value) &&
      ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    )
      continue
    let layer = el
    const backgrounds = []
    while (layer) {
      const style = getComputedStyle(layer)
      if (style.backgroundImage !== 'none' || style.opacity !== '1' || !style.backgroundColor.startsWith('rgb'))
        break
      const color = rgba(style.backgroundColor)
      backgrounds.push(color)
      if ((color[3] ?? 1) === 1) break
      layer = layer.parentElement
    }
    if (!backgrounds.length || (backgrounds.at(-1)[3] ?? 1) !== 1) continue
    const style = getComputedStyle(el, hint ? '::placeholder' : null)
    if (!style.color.startsWith('rgb')) continue
    const bg = backgrounds.reduceRight((b, a) => blend(a, b), [255, 255, 255])
    const text = rgba(style.color)
    text[3] = (text[3] ?? 1) * Number(style.opacity)
    const fg = blend(text, bg)
    const [lo, hi] = [luminance(bg), luminance(fg)].sort((a, b) => a - b)
    const ratio = (hi + 0.05) / (lo + 0.05)
    const large = parseFloat(style.fontSize) >= (Number(style.fontWeight) >= 700 ? 56 / 3 : 24)
    items.push(
      ratio >= (large ? 3 : 4.5)
        ? ''
        : [
            el.parentElement.className,
            el.tagName,
            el.className,
            hint ? 'placeholder' : '',
            hex(fg),
            hex(bg),
            ratio.toFixed(2),
          ].join(' '),
    )
  }
  return items
}

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const desktop = process.argv.includes('--desktop')
const page = await browser.newPage({
  locale: 'zh-CN',
  hasTouch: true,
  isMobile: !desktop,
  viewport: desktop ? { width: 1376, height: 864 } : { width: 360, height: 740 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(30000)
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const failures = new Set()
async function inspect(name) {
  await page.waitForTimeout(260)
  const results = await page.evaluate(samples)
  assert.ok(results.length, name)
  for (const r of results)
    if (r && !failures.has(r)) {
      console.log(name, r)
      failures.add(r)
    }
  console.log(name, results.length, 'samples')
  if (name !== 'verify' && process.env.TEXT_PREVIEW)
    await page.screenshot({ path: process.env.TEXT_PREVIEW + '-' + name + '.png' })
}
async function api(p, path, data) {
  const response = await p.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { origin },
  })
  assert.equal(response.status(), 200, path)
  return response.json()
}
try {
  await page.goto(origin)
  const gate = page.locator('.entry-code input')
  await gate.waitFor()
  await inspect('guest')
  await gate.fill(grant)
  await inspect('verify')
  await gate.press('Enter')
  await page.locator('.verified-code').waitFor()
  await inspect('signup')
  await btn('登录已有账号').tap()
  await page.locator('input[autocomplete=current-password]').waitFor()
  await inspect('login')
  await api(page, 'register', {
    username: '手机阅读',
    password: creationCode(),
    avatar: 1,
    communityName: '林间花信',
    inviteCode: grant,
  })
  const path = 'communities/1/'
  const peer = await browser.newContext()
  const { code } = await api(page, path + 'invite')
  await api(peer, 'register', { username: '雨中散步', password: creationCode(), avatar: 5, inviteCode: code })
  for (const category of ['日常', '心事', '分享', '吐槽', '提问']) {
    const { post } = await api(page, path + 'posts', { category, content: '清晨的松林，有一只戴围巾的松鼠。' })
    if (category === '提问')
      await api(peer, path + 'posts/' + post.id + '/comments', { content: '我也看到了！' })
  }
  await page.goto(origin)
  await page.locator('.notifications-count').waitFor()
  await btn('点赞').tap()
  await btn('取消点赞').waitFor()
  await inspect('feed')
  await btn('写树洞').tap()
  await page.locator('.category-pick').waitFor()
  await inspect('compose')
  await page.keyboard.press('Escape')
  await page.locator('.notifications-toggle').tap()
  await page.locator('.notification-item').first().waitFor()
  await inspect('notifications')
  await page.locator('.notification-item').filter({ hasText: '我也看到了' }).first().tap()
  await page.locator('.reply').first().waitFor()
  await inspect('reply')
  await page.keyboard.press('Escape')
  await btn('个人菜单').tap()
  await btn('更换头像').waitFor()
  await inspect('account')
  await page.keyboard.press('Escape')
  await btn('摸鱼游戏').tap()
  await page.locator('.game-library .row-party').waitFor()
  await inspect('games')
  if (!desktop) {
    await page.setViewportSize({ width: 320, height: 568 })
    await inspect('compact')
    assert.equal(
      await page
        .locator('.game-row')
        .evaluateAll((rows) => rows.some((r) => r.scrollWidth > r.clientWidth + 1)),
      false,
    )
    await page.setViewportSize({ width: 360, height: 740 })
  }
  await page.locator('.game-library .row-party').tap()
  await page.locator('.party-game').waitFor()
  await roomPicker(page).tap()
  await page.getByRole('listbox').waitFor()
  await inspect('rooms')
  assert.equal(failures.size, 0, 'low contrast pairs')
} finally {
  await browser.close()
  server.close()
  server.closeAllConnections()
}
