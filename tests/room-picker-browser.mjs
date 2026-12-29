import { press } from './party-actions.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { chooseRoom, roomNumber, roomPicker } from './room-picker.mjs'
import { checkCustom } from './custom-controls.mjs'
const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({ locale: 'zh-CN', hasTouch: true, viewport: { width: 1200, height: 840 } })
const errors = [],
  wires = []
p.on('pageerror', (e) => errors.push(e.name))
p.on('websocket', (w) => {
  if (w.url().includes('/play/')) wires.push(new URL(w.url()).pathname.split('/').at(-1))
})
await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
try {
  const response = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-picker',
      password: creationCode(),
      inviteCode: grant,
      avatar: 1,
      communityName: '本机房间',
    },
  })
  assert.equal(response.status(), 200)
  await p.goto(origin + '/#play/1/party/3')
  if (process.env.PICKER_SHOTS) await p.evaluate(() => document.fonts.ready)
  const dialog = p.getByRole('dialog'),
    list = p.getByRole('listbox')
  const picker = roomPicker(p)
  await p.locator('.party-game').waitFor()
  assert.equal(await p.locator('dialog,select').count(), 0)
  for (const [width, height, number] of [
    [1200, 840, 7],
    [320, 640, 12],
    [640, 320, 1],
    [360, 740, 10],
  ]) {
    await p.setViewportSize({ width, height })
    const previous = await roomNumber(p)
    await picker.tap()
    await list.waitFor()
    const info = await list.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const opts = [...el.querySelectorAll('[role=option]')]
      return {
        x: r.left,
        y: r.top,
        right: r.right,
        bottom: r.bottom,
        innerWidth,
        innerHeight,
        width: r.width,
        height: r.height,
        item: opts[0]?.getBoundingClientRect().height,
        scroll: el.scrollHeight - el.clientHeight,
        optionCount: opts.length,
      }
    })
    console.log(width, height, JSON.stringify(info))
    if (process.env.PICKER_SHOTS) await p.screenshot({ path: '/tmp/room-ui-' + width + '.png' })
    assert.equal(info.optionCount, 12)
    await p.keyboard.press('Home')
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('ArrowRight')
    assert.equal(await list.locator('[data-active]').getAttribute('data-room'), '6')
    assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-room'), previous)
    assert.ok(
      info.x >= -1 && info.y >= -1 && info.right <= info.innerWidth + 1 && info.bottom <= info.innerHeight + 1,
    )
    await p.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })
    assert.equal(await roomNumber(p), previous)
    assert.ok(await dialog.isVisible())
    await chooseRoom(p, number)
    await p.locator('.room-info .online').waitFor()
    assert.equal(await roomNumber(p), String(number))
    console.log('PASS', width, height, previous, 'to', number)
  }
  assert.deepEqual(wires, ['3', '7', '12', '1', '10'])
  await picker.focus()
  assert.match(await picker.getAttribute('aria-description'), /当前为 10 号房间/)
  for (const n of [10, 11, 12, 9]) {
    await p.keyboard.type(String(n))
    await list.waitFor()
    await checkCustom(p)
    const target = list.locator('[data-active]')
    assert.equal(await target.getAttribute('data-room'), String(n))
    assert.equal(await picker.getAttribute('aria-activedescendant'), await target.getAttribute('id'))
    assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-room'), '10')
    await p.keyboard.press('Escape')
    assert.ok(await picker.evaluate((el) => el === document.activeElement))
  }
  await p.keyboard.press('1')
  await p.keyboard.press('Escape')
  await p.keyboard.press('2')
  assert.equal(await list.locator('[data-active]').getAttribute('data-room'), '2')
  await p.keyboard.press('Escape')
  assert.deepEqual(wires, ['3', '7', '12', '1', '10'])
  console.log('PASS numeric preview and cancel, same selected room and socket')
  await press(p, 'start')
  await p.locator('.party-game[data-phase=roll]').waitFor()
  await chooseRoom(p, 10)
  await picker.focus()
  await p.keyboard.press('Space')
  await p.keyboard.press('End')
  await p.keyboard.press('Tab')
  assert.equal(await roomNumber(p), '10')
  assert.equal(await list.count(), 0)
  assert.equal(await p.locator('.party-game:not([data-phase=ready])').count(), 1)
  await picker.focus()
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await roomPicker(p, 12).waitFor()
  await p.locator('.room-info .online').waitFor()
  assert.deepEqual(wires, ['3', '7', '12', '1', '10', '12'])
  await p.locator('.party-game[data-phase=ready]').waitFor()
  assert.ok(await p.getByRole('region', { name: '游戏操作区' }).evaluate((el) => el === document.activeElement))
  // The compact layout uses the room roster instead of the desktop avatar strip.
  await p.setViewportSize({ width: 1200, height: 840 })
  await p.locator('.team .self').hover()
  await p.getByRole('tooltip').waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('tooltip').waitFor({ state: 'hidden' })
  assert.ok(await dialog.isVisible(), 'Escape dismisses the avatar hint before leaving the game')
  assert.deepEqual(errors, [])
  console.log(
    'PASS roving highlight, cancel, repeated room keeps game and socket, single keyboard confirmation',
  )
} finally {
  await browser.close()
  server.close()
}
