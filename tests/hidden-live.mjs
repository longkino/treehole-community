import { press } from './party-actions.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { creationCode } from './invite-fixtures.mjs'
import { Room } from '../server/room.js'
import { createLocalServer } from '../server/local.js'
const grant = creationCode(),
  server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
const native = Room.prototype.connect
const rows = [],
  errors = []
Room.prototype.connect = function (socket, seat, ...rest) {
  const id = seat.player.alias,
    game = this.game
  const row = { id, game, rx: [], tx: [], closed: false, room: this }
  rows.push(row)
  socket.addEventListener('message', ({ data }) => {
    row.rx.push({ type: data === 'ping' ? 'ping' : JSON.parse(data).type, at: Date.now() })
  })
  socket.addEventListener('close', () => {
    row.closed = true
  })
  const send = socket.send.bind(socket)
  socket.send = (data) => {
    row.tx.push({ at: Date.now(), ...JSON.parse(data) })
    return send(data)
  }
  return native.call(this, socket, seat, ...rest)
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const visibility = (page, value) =>
  page.evaluate((value) => {
    if (value) Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    else delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  }, value)
const wait = async (fn, msg, ms = 12000) => {
  let t = Date.now()
  while (!fn()) {
    if (Date.now() - t > ms) throw Error(msg)
    await delay(10)
  }
}
const close = (page) => button(page.getByRole('dialog'), '关闭').click()
const active = (id, game) => rows.find((r) => r.id === id && r.game === game && !r.closed)
const quiet = async (page, row) => {
  const hints = row.rx.filter((x) => x.type === 'hidden').length
  await visibility(page, true)
  await visibility(page, true)
  await wait(() => row.room.members.get(row.id)?.hidden, 'background missing')
  assert.equal(row.rx.filter((x) => x.type === 'hidden').length, hints + 1)
  return row.tx.length
}
const resume = async (page, row) => {
  const n = row.rx.filter((x) => x.type === 'ping').length
  await visibility(page, false)
  await wait(() => !row.room.members.get(row.id)?.hidden, 'restore missing')
  assert.equal(row.rx.filter((x) => x.type === 'ping').length, n + 1)
}
let browser
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
try {
  browser = await chromium.launch({ args: ['--disable-webgl'] })
  const user = async (i, inviteCode) => {
    const p = await browser.newPage({
      viewport: i ? { width: 390, height: 840 } : { width: 1100, height: 840 },
      hasTouch: !!i,
    })
    await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    p.on('pageerror', (e) => errors.push(e.message))
    const r = await p.request.post(origin + '/api/register', {
      headers: { origin },
      data: {
        username: 'local_hidden_' + i,
        password: creationCode(),
        avatar: 2,
        inviteCode,
        ...(!i && { communityName: '本机回归' }),
      },
    })
    assert.equal(r.status(), 200)
    const { alias } = (await r.json()).communities[0]
    await p.goto(origin + '/#play/1/party/4')
    await p.locator('.party-game').waitFor()
    return [p, alias]
  }
  const [a, aid] = await user(0, grant)
  const invite = await a.request.get(origin + '/api/communities/1/invite')
  const [b, bid] = await user(1, (await invite.json()).code)
  const x = active(aid, 'party'),
    y = active(bid, 'party')
  await press(a, 'start')
  await b.locator('.party-game[data-phase=roll]').waitFor()
  for (const [driver, watcher, source, remote] of [
    [a, b, x, y],
    [b, a, y, x],
  ]) {
    const n = await quiet(watcher, remote)
    await press(driver, 'roll')
    await press(driver, 'pick0')
    await wait(() => source.tx.at(-1).state.phase === 'fly', 'no flight')
    const step = source.tx.at(-1).state.step
    await delay(150)
    assert.equal(remote.tx.length, n)
    await resume(watcher, remote)
    await wait(() => remote.tx.at(-1).state.step >= step, 'no update after returning')
    assert.deepEqual(
      source.tx.at(-1).state.players.map((p) => p.planes),
      remote.tx.at(-1).state.players.map((p) => p.planes),
    )
  }
  await b.locator('.party-game[data-phase=mini]').waitFor()
  // Stay hidden across the countdown. A returning phone must receive the
  // current obstacle course and a fresh clock without reconnecting.
  const hidden = await quiet(b, y)
  await wait(() => x.tx.at(-1).state.time <= 8.5, 'arcade game did not start')
  const live = x.tx.at(-1).state
  assert.equal(y.tx.length, hidden)
  await resume(b, y)
  await wait(() => y.tx.length > hidden, 'no arcade catch-up frame')
  const current = y.tx[hidden].state
  assert.equal(current.step, live.step)
  assert.equal(current.kind, live.kind)
  assert.deepEqual(current.events, live.events)
  assert.ok(current.time <= live.time)
  assert.equal(rows.length, 2)
  console.log('PASS same-avatar players resumed in turn and during live arcade play')
  await Promise.all([close(a), close(b)])
  await wait(() => x.closed && y.closed, 'seats not released')
  await b.close()
  await a.evaluate(() => (location.hash = '#play/1/party/3'))
  await press(a, 'start')
  await a.locator('.party-game[data-phase=roll]').waitFor()
  const z = active(aid, 'party')
  // Unchanged frames are deduplicated. Hide across a real timer change,
  // then require a catch-up frame even inside the five-second ping cooldown.
  for (let i = 0; i < 3; i++) {
    const n = await quiet(a, z)
    const previous = Math.ceil(z.tx.at(-1).state.time)
    await wait(() => z.room.members.get(z.id)?.skipped, 'no timer change while hidden', 3000)
    assert.equal(z.tx.length, n)
    await resume(a, z)
    await wait(() => z.tx.length > n, 'no frame after quick return ' + i, 850)
    assert.ok(Math.ceil(z.tx[n].state.time) < previous)
  }
  const hints = z.rx.filter((e) => e.type === 'hidden'),
    pings = z.rx.filter((e) => e.type === 'ping')
  assert.equal(hints.length, 3)
  assert.equal(pings.length, 3)
  assert.ok(pings[2].at - hints[0].at < 5000)
  assert.equal(rows.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS party three rapid returns',
    pings[2].at - hints[0].at + 'ms, 3 hide signals, 3 pings, original seat',
  )
  await close(a)
  await wait(() => z.closed, 'party did not close')
} finally {
  Room.prototype.connect = native
  await browser?.close()
  server.close()
}
