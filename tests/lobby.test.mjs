import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { Lobby, roomPublisher } from '../server/lobby.js'
import { Room } from '../server/room.js'
import { GameSeats } from '../server/seats.js'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const party = (count) => ({ game: 'party', room: 9, count })
test('leases are per account across communities, renewable and safe against delayed cleanup', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const seats = new GameSeats()
  const key = '1-party-9'
  const first = seats.claim(1, key)
  const second = seats.claim(1, '2-party-1')
  const repeated = seats.claim(1, key)
  const full = seats.claim(1, '2-party-9')
  assert.equal(repeated.code, 4002)
  assert.equal(full.code, 4008)
  for (const { reason } of [repeated, full]) {
    assert.match(reason, /稍后重试/)
    assert.ok(Buffer.byteLength(reason) <= 123, 'WebSocket close reason exceeds 123 bytes')
  }
  assert.ok(seats.claim(2, key).ticket)
  t.mock.timers.tick(60_000)
  assert.deepEqual(seats.claim(1, key, first.ticket), first)
  t.mock.timers.tick(30_000)
  const replacement = seats.claim(1, '2-party-1')
  assert.ok(replacement.ticket)
  seats.release(second.ticket)
  assert.equal(seats.claim(1, '2-party-9').code, 4008)
  assert.equal(seats.users.size, 1)
  seats.release(replacement.ticket)
  seats.release(first.ticket)
  assert.equal(seats.users.size, 0)
  assert.equal(seats.tickets.size, 0)
  assert.deepEqual(new GameSeats().claim(1, key, first.ticket), first)
})
test('lobby expires abandoned rooms, renews only active rooms and removes stale communities', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const lobby = new Lobby()
  for (const [game, room, count] of [
    ['invalid', 1, 3],
    ['party', 0, 2],
    ['party', 13, 1],
    ['party', 3, 7],
    ['party', 1, 1.1],
    ['party', 3, -1],
  ])
    lobby.update(1, game, room, count)
  assert.deepEqual(lobby.list(1), [])
  lobby.update(1, 'party', 9, 6)
  lobby.update(1, 'party', 3, 4)
  lobby.update(1, 'party', 12, 1)
  lobby.update(2, 'party', 9, 1)
  const last = { game: 'party', room: 12, count: 1 }
  const first = { game: 'party', room: 3, count: 4 }
  assert.deepEqual(lobby.list(1), [first, party(6), last])
  assert.deepEqual(lobby.list(2), [party(1)])
  t.mock.timers.tick(30_000)
  lobby.update(1, 'party', 9, 3)
  t.mock.timers.tick(60_000)
  assert.deepEqual(lobby.list(1), [party(3)])
  assert.equal(lobby.communities.has(2), false)
  lobby.update(1, 'party', 9, 0)
  assert.deepEqual(lobby.list(1), [])
  assert.equal(lobby.communities.size, 0)
})

test('pending room RPCs keep the latest report across leave and reopen, then recover after rejection', async () => {
  const sent = []
  const first = Promise.withResolvers()
  const report = roomPublisher(async (...args) => {
    sent.push(args)
    if (sent.length === 1) await first.promise
  })
  const pending = report(3, 'party', 9, 2)
  await report(3, 'party', 9, 0)
  await report(3, 'party', 9, 1)
  first.reject(new Error('temporary outage'))
  await pending
  await report(3, 'party', 9, 0)
  assert.deepEqual(sent, [
    [3, 'party', 9, 2],
    [3, 'party', 9, 1],
    [3, 'party', 9, 0],
  ])
})

test('count updates happen on membership events and every 600 frames even on idle boards', async (t) => {
  const reports = []
  const room = await Room.open(
    async () => {},
    { game: 'party', community: 2, room: 9 },
    () => {},
    (...args) => {
      reports.push(args)
      if (reports.length === 1) throw new Error('directory offline')
    },
  )
  t.after(() => clearInterval(room.timer))
  const p = Object.assign(new EventTarget(), { readyState: 1, bufferedAmount: 0, send() {} })
  room.connect(p, { player: { avatar: 8, alias: 166666 }, best: 0 }, async () => null)
  for (let i = 0; i < 599; i++) room.step()
  assert.equal(reports.length, 1)
  room.step()
  p.dispatchEvent(new Event('close'))
  assert.deepEqual(reports, [
    [2, 'party', 9, 1],
    [2, 'party', 9, 1],
    [2, 'party', 9, 0],
  ])
  assert.equal(room.timer, null)
})

test('room list only exposes live human seat counts to members of that community', async (t) => {
  const codes = [creationCode(), creationCode()]
  const server = createLocalServer({ dbPath: ':memory:', creationCodes: codes })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const sockets = []
  t.after(async () => {
    for (const ws of sockets) ws.terminate()
    await new Promise((resolve) => server.close(resolve))
  })
  const rooms = '/communities/1/rooms'
  async function request(href, cookie = '', body, status = 200) {
    const res = await fetch(origin + '/api' + href, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    assert.equal(res.status, status)
    assert.match(res.headers.get('Cache-Control'), /no-store/)
    const data = await res.json()
    if (href === '/register' || href === '/login') return res.headers.get('Set-Cookie').split(';')[0]
    return data
  }
  const register = (username, inviteCode, communityName) =>
    request('/register', '', { username, password: creationCode(), avatar: 4, inviteCode, communityName })
  const credentials = { username: 'host', password: creationCode() }
  const a = await request('/register', '', {
    ...credentials,
    avatar: 4,
    inviteCode: codes[0],
    communityName: 'A',
  })
  const device = await request('/login', '', credentials)
  assert.notEqual(a, device)
  const b = await register('member', (await request('/communities/1/invite', a)).code)
  const c = await register('different', codes[1], 'B')
  const socket = (cookie, game = 'party', id = 9) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/communities/1/play/' + game + '/' + id, {
      headers: { cookie, origin },
    })
    sockets.push(ws)
    return ws
  }
  const enter = async (...args) => {
    const ws = socket(...args)
    await once(ws, 'message', { signal: AbortSignal.timeout(6000) })
    return ws
  }
  const leave = async (ws) => {
    const goodbye = once(ws, 'close')
    ws.close()
    await goodbye
  }
  const check = async (...expected) => {
    const end = Date.now() + 3000
    let data
    do {
      data = await request(rooms, b)
      if (JSON.stringify(data.rooms) === JSON.stringify(expected)) break
      await wait(25)
    } while (Date.now() < end)
    assert.deepEqual(data, { rooms: expected })
  }
  await check()
  const first = await enter(a)
  await check(party(1))
  await request(rooms, '', null, 401)
  await request(rooms, c, null, 403)
  assert.deepEqual(await request('/communities/2/rooms', c), { rooms: [] })
  await assert.rejects(once(socket(a, 'party', 13), 'open'), /403/)
  assert.equal((await once(socket(a), 'close'))[0], 4002)
  const second = await enter(b)
  await check(party(2))
  const { code } = await request('/communities/1/invite', a)
  const extra = await Promise.all([3, 4, 5, 6, 7].map((i) => register('player' + i, code)))
  const seats = await Promise.all(extra.slice(0, 4).map((cookie) => enter(cookie)))
  await check(party(6))
  assert.equal((await once(socket(extra[4]), 'close'))[0], 4001)
  await check(party(6))
  await leave(seats.pop())
  await check(party(5))
  seats.push(await enter(extra[4]))
  await check(party(6))
  await Promise.all(seats.map(leave))
  await check(party(2))
  const other = await enter(device, 'party', 12)
  assert.equal((await once(socket(device), 'close'))[0], 4002)
  assert.equal((await once(socket(a, 'party', 3), 'close'))[0], 4008)
  await check(party(2), { game: 'party', room: 12, count: 1 })
  await leave(first)
  await check(party(1), { game: 'party', room: 12, count: 1 })
  const third = await enter(a, 'party', 3)
  await check({ game: 'party', room: 3, count: 1 }, party(1), { game: 'party', room: 12, count: 1 })
  await leave(third)
  await leave(other)
  await leave(second)
  await check()
})
