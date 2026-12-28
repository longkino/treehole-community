import { firstFlight, rejoined } from './party-actions.mjs'
// Only the disconnect code is simulated. Both pages use real server sessions.
import { chooseRoom, roomNumber, roomPicker } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { games } from '../src/games/catalog.js'
export async function exerciseReconnect(a, b, community) {
  const both = (fn) => Promise.all([a, b].map(fn))
  await both((page) =>
    page.evaluate(() => {
      window.roomSockets = []
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args)
          if (!this.url.includes('/play/')) return
          window.roomSockets.push(this)
          this.population = []
          this.addEventListener('close', (event) => {
            this.closeCode = event.code
          })
          this.addEventListener('message', ({ data }) => {
            const count = JSON.parse(data).players.length
            if (this.population.at(-1) !== count) this.population.push(count)
          })
        }
      }
    }),
  )
  const count = (page, n) =>
    page
      .locator('.room-info .online')
      .filter({ hasText: n + '/6' })
      .waitFor()
  const enter = (page, game, number) =>
    page.evaluate(
      (link) => {
        location.hash = link
      },
      '#play/' + community + '/' + game + '/' + number,
    )
  const drop = (page) => page.evaluate(() => window.roomSockets.at(-1).close(4006, '临时断线'))
  const close = (page) => page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  const opened = (page) => page.evaluate(() => window.roomSockets.length)
  async function verifyRoom(page, game, number, occupancy) {
    await count(page, occupancy)
    await page.locator('.game-dialog .party-game').waitFor()
    assert.equal(await roomNumber(page), String(number))
    const path = '/api/communities/' + community + '/play/' + game + '/' + number
    const active = await page.evaluate(() =>
      window.roomSockets.filter((s) => s.readyState === 1).map((s) => new URL(s.url).pathname),
    )
    assert.deepEqual(active, [path])
    assert.equal(new URL(page.url()).hash, '')
  }
  for (const { id } of games) {
    const [beforeA, beforeB] = await both(opened)
    await both((p) => enter(p, id, 4))
    await both((p) => verifyRoom(p, id, 4, 2))
    const seats = await firstFlight(a, b)
    await drop(a)
    // Keep the membership transition even if a slow renderer skips the 800ms reconnect UI.
    try {
      await a.waitForFunction((n) => window.roomSockets.length >= n + 2, beforeA)
      await b.waitForFunction(() => window.roomSockets.at(-1).population.slice(-3).join() === '2,1,2')
    } catch (err) {
      const counts = await both((p) =>
        p.evaluate(() =>
          window.roomSockets.slice(-2).map((s) => ({
            connection: s.readyState,
            code: s.closeCode,
            population: s.population,
          })),
        ),
      )
      console.error(id, 'reconnect observations', JSON.stringify(counts))
      throw err
    }
    await both((p) => verifyRoom(p, id, 4, 2))
    assert.deepEqual(await both(opened), [beforeA + 2, beforeB + 1])
    await rejoined(a, b, seats)
    await both(close)
    console.log('✓ ' + id + ' automatically rejoined room 4 while the second player stayed connected.')
  }

  // Go to the same share link twice, with a manual room change in between.
  await both((p) => enter(p, 'party', 1))
  await both((p) => verifyRoom(p, 'party', 1, 2))
  await chooseRoom(a, 12)
  await Promise.all([verifyRoom(a, 'party', 12, 1), verifyRoom(b, 'party', 1, 1)])
  await enter(a, 'party', 1)
  await both((p) => verifyRoom(p, 'party', 1, 2))
  // Change rooms while a retry is pending. No delayed connection should return us to room 1.
  // Two genuine picker clicks can outlast the 800 ms backoff on a busy runner.
  await a.clock.install()
  await a.clock.pauseAt(new Date((await a.evaluate(() => Date.now())) + 1200))
  await drop(a)
  await a.getByRole('status').filter({ hasText: '正在重连' }).waitFor()
  const before = await opened(a)
  await roomPicker(a).click()
  await a.getByRole('listbox').waitFor()
  await a.clock.runFor(1100)
  assert.equal(await opened(a), before, 'no handshake for the old room while choosing')
  await a.getByRole('option', { name: '7 号房间', exact: true }).click()
  await verifyRoom(a, 'party', 7, 1)
  await a.clock.runFor(1100)
  await a.clock.resume()
  assert.equal(await opened(a), before + 1)
  await both(close)
  console.log('✓ Manual room selection, repeated share link, and switch during retry kept one active socket.')
}
