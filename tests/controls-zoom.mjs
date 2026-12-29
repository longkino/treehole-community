// One loopback Chromium page. Exercise both desktop reflow and actual touch zoom.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  viewport: { width: 1280, height: 800 },
  hasTouch: true,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const cdp = await p.context().newCDPSession(p)
p.setDefaultTimeout(20000)
await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
const wires = []
p.on('websocket', (w) => {
  if (w.url().includes('/play/')) wires.push(new URL(w.url()).pathname.split('/').at(-1))
})
const key = (k) => p.keyboard.press(k)
async function frame(width, height, z, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Math.round(width / z),
    height: Math.round(height / z),
    mobile,
    deviceScaleFactor: z,
  })
}
const pinch = (pageScaleFactor) => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor })
const dialog = p.getByRole('dialog'),
  picker = p.getByRole('combobox'),
  list = p.getByRole('listbox')
const focused = (el) => el.evaluate((node) => node === document.activeElement)
// The desktop rail adds keyboard targets before the invitation form.
// Traverse them with actual Tab presses and fail on a focus loop.
async function tabTo(selector) {
  const destination = p.locator(selector)
  const count = await p.locator('button:enabled, input:enabled, a[href]').count()
  for (let step = 0; step < count; step++) {
    await key('Tab')
    if (await focused(destination)) return
  }
  assert.fail('Cannot reach ' + selector + ' by keyboard')
}
async function visible(selector, count = 1) {
  await p.waitForFunction(
    ({ selector, count }) => {
      const vv = visualViewport,
        els = [...document.querySelectorAll(selector)]
      return (
        els.length === count &&
        els.every((el) => {
          const b = el.getBoundingClientRect()
          return (
            b.left >= vv.offsetLeft - 1 &&
            b.right <= vv.offsetLeft + vv.width + 1 &&
            b.top >= vv.offsetTop - 1 &&
            b.bottom <= vv.offsetTop + vv.height + 1 &&
            el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))
          )
        })
      )
    },
    { selector, count },
  )
}
try {
  await p.emulateMedia({ forcedColors: 'active' })
  await frame(1280, 800, 1.5)
  await p.goto(origin)
  await p.locator('.entry-login').waitFor()
  await tabTo('.entry-code input')
  assert.ok(
    await p
      .locator('.entry-code input')
      .evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'),
  )
  await tabTo('.entry-login')
  await frame(1280, 800, 2)
  await key('Enter')
  await dialog.waitFor()
  await visible('.account-dialog .button.primary')
  assert.equal(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight), 0)
  assert.ok(
    await dialog.locator('.button.primary').evaluate((el) => getComputedStyle(el).borderStyle === 'solid'),
  )
  for (const k of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
    await key(k)
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)))
  }
  await key('Escape')
  assert.ok(await focused(p.locator('.entry-login')))
  console.log('PASS forced colors, login at 200% desktop-equivalent reflow, keyboard focus and restoration')
  const registered = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: { username: '青竹', password: creationCode(), avatar: 2, inviteCode: code, communityName: '雨天' },
  })
  assert.equal(registered.status(), 200)
  await p.goto('about:blank')
  await p.goto(origin + '/#play/1/party/3')
  await p.locator('.party-game').waitFor()
  await picker.focus()
  await key('Space')
  await key('End')
  await visible('.room-picker-pop [role=option]', 12)
  assert.ok(
    await list
      .locator('[data-active]')
      .evaluate((el) => el.dataset.room === '12' && getComputedStyle(el).outlineStyle === 'solid'),
  )
  await key('Escape')
  await p.emulateMedia({ forcedColors: 'none' })
  for (const [width, height, scale] of [
    [375, 667, 1.5],
    [375, 667, 2],
    [320, 568, 2],
    [568, 320, 2],
  ]) {
    await frame(width, height, 1, true)
    await pinch(1)
    await picker.tap()
    await list.waitFor()
    await pinch(scale)
    await key('End')
    await visible('.room-picker-pop [role=option]', 12)
    assert.equal(await list.locator('[data-active]').getAttribute('data-room'), '12')
    assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-room'), '3')
    assert.equal(await p.evaluate(() => visualViewport.scale), scale)
    await key('Escape')
    await visible('.room-trigger')
    assert.ok(await focused(picker))
    console.log('PASS', width, height, scale, 'all twelve options visible, Escape restores picker')
  }
  assert.deepEqual(wires, ['3'])
  await pinch(1)
  await frame(375, 667, 1, true)
  await pinch(2)
  await picker.tap()
  await visible('.room-picker-pop [role=option]', 12)
  await list.locator('[data-room="12"]').tap()
  await p.locator('.room-trigger[data-room="12"]').waitFor()
  await p.locator('.party-game').waitFor()
  assert.ok(await focused(p.getByRole('region', { name: '游戏操作区' })))
  assert.deepEqual(wires, ['3', '12'])
  console.log('PASS opening while already magnified, one room change and one new WebSocket')
} finally {
  await browser.close()
  server.close()
}
