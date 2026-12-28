import { firstFlight, rejoined } from './party-actions.mjs'
import assert from 'node:assert/strict'
import { roomPicker, chooseRoom } from './room-picker.mjs'

// Use real sockets. Chromium may keep an existing loopback socket alive even
// while it reports offline, so drop just that socket to model losing the link.
export async function exerciseOffline(desk, phone) {
  const count = (p, n) =>
    p
      .locator('.room-info .online')
      .filter({ hasText: n + '/6' })
      .waitFor()
  const close = (p) => p.getByRole('button', { name: '关闭', exact: true }).first().click()
  const status = phone.locator('.game-dialog [role=status]').filter({ hasText: '网络已断开' })
  await phone.evaluate(() => {
    window.mobileConnections = []
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        window.mobileConnections.push(this)
      }
    }
  })
  const paths = () =>
    phone.evaluate(() => window.mobileConnections.map((ws) => new URL(ws.url).pathname.split('/').pop()))
  const drop = async () => {
    await phone.context().setOffline(true)
    await phone.evaluate(() => {
      if (navigator.onLine) throw Error('Browser did not go offline')
      const socket = window.mobileConnections.at(-1)
      if (socket.readyState === 1) socket.close(4006, '临时断线')
    })
    await count(desk, 1)
  }
  for (const p of [desk, phone]) {
    await p.evaluate(() => (location.hash = '#play/1/party/6'))
    await p.locator('.party-game').waitFor()
  }
  await count(phone, 2)
  const seats = await firstFlight(desk, phone)
  await drop()
  await phone.waitForTimeout(8200)
  console.log('Phone socket attempts during 8.2s offline', (await paths()).length - 1)
  assert.deepEqual(await paths(), ['6'])
  await status.waitFor()
  await phone.context().setOffline(false)
  await count(phone, 2)
  await rejoined(desk, phone, seats)
  assert.deepEqual(await paths(), ['6', '6'])
  console.log('PASS once online, retained the first flight and restored both seats')
  await drop()
  await status.waitFor()
  await roomPicker(phone).tap()
  await phone.waitForTimeout(1100)
  await phone.context().setOffline(false)
  await phone.waitForTimeout(200)
  assert.deepEqual(await paths(), ['6', '6'])
  await phone.getByRole('option', { name: '9 号房间', exact: true }).tap()
  await count(phone, 1)
  assert.deepEqual(await paths(), ['6', '6', '9'])
  await phone.context().setOffline(true)
  await chooseRoom(phone, 7)
  await status.waitFor()
  await close(phone)
  await phone.context().setOffline(false)
  await phone.waitForTimeout(1100)
  assert.deepEqual(await paths(), ['6', '6', '9'])
  await close(desk)
  console.log('PASS deferred room choice and no delayed socket after closing offline')
}
