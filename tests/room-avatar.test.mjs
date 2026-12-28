import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { Room, authorize } from '../server/room.js'
import { GameSeats } from '../server/seats.js'
import { games } from '../src/games/catalog.js'
import api from '../server/api.js'
import { openDatabase } from '../server/sqlite.js'
import { creationCode, inviteSpec } from './invite-fixtures.mjs'

const seat = (alias, avatar, best = 0) => ({ player: { alias, avatar }, best })
const find = (rows, alias) => rows.find((p) => p.alias === alias)
function connect(room, info, check = () => info, release) {
  const socket = Object.assign(new EventTarget(), {
    readyState: 1,
    bufferedAmount: 0,
    count: 0,
    send(raw) {
      this.packet = JSON.parse(raw)
      this.count++
    },
    act(a) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(a) }))
    },
    end() {
      this.readyState = 3
      this.dispatchEvent(new Event('close'))
    },
    close(code) {
      this.code = code
      this.end()
    },
  })
  room.connect(socket, info, check, release)
  clearInterval(room.timer)
  return socket
}
async function open(t, game, save = async () => {}) {
  const room = await Room.open(save, { game, community: 1, room: 1 }, () => {})
  t.after(() => {
    for (const client of room.members.values()) client.socket.end()
  })
  return room
}
async function renew(room, check) {
  room.frame = 599
  room.step()
  if (check) await check.mock.calls.at(-1).result
  await turn()
  room.step()
}
function withAvatar(packet, alias, avatar) {
  const next = structuredClone(packet)
  for (const list of [next.players, next.state.players]) {
    if (list?.length) find(list, alias).avatar = avatar
  }
  return next
}

for (const { id } of games)
  test(id + ' updates the correct seat in an idle room without waking it', async (t) => {
    const save = t.mock.fn(async () => {})
    const room = await open(t, id, save)
    const changed = { ...seat(0, 11), player: { alias: 0, avatar: 11, username: 'never broadcast' } }
    const check = t.mock.fn(() => changed)
    const me = connect(room, seat(0, 2), check)
    const other = connect(room, seat(1, 2))
    const original = me.packet
    const before = [me.count, other.count]
    me.act({ type: 'avatar', alias: 1, avatar: 7 })
    room.step()
    assert.equal(me.count, before[0])
    assert.equal(check.mock.callCount(), 0)
    await renew(room)
    assert.deepEqual(me.packet, withAvatar(original, 0, 11))
    assert.deepEqual(other.packet, withAvatar(original, 0, 11))
    assert.ok(!room.started)
    await renew(room)
    assert.deepEqual(
      [me.count, other.count],
      before.map((n) => n + 1),
    )
    assert.equal(check.mock.callCount(), 2)
    assert.equal(save.mock.callCount(), 0)
  })

test('one account, two real leases, one preset change and no extra authorization or score writes', async (t) => {
  const DB = openDatabase(':memory:')
  t.after(() => DB.close())
  const code = creationCode()
  const origin = 'http://localhost'
  let cookie = ''
  const post = async (path, body) => {
    const response = await api.fetch(
      new Request(origin + '/api/' + path, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { DB, CREATION_INVITES: inviteSpec(code) },
    )
    assert.equal(response.status, 200)
    if (!cookie) cookie = response.headers.get('set-cookie').split(';')[0]
    return response.json()
  }
  const user = await post('register', {
    username: '本机头像',
    password: creationCode(),
    avatar: 8,
    inviteCode: code,
    communityName: '小岛',
  })
  const { alias, id } = user.communities[0]
  const seats = new GameSeats()
  const save = t.mock.fn(async () => {})
  const rooms = []
  for (const number of [1, 2]) {
    const game = 'party'
    const room = await open(t, game, save)
    const req = new Request(origin + '/api/communities/' + id + '/play/' + game + '/' + number, {
      headers: { cookie, origin },
    })
    const grant = await authorize(req, DB, seats)
    const check = t.mock.fn(() => authorize(req, DB, seats, grant.ticket))
    const me = connect(room, grant, check, () => seats.release(grant.ticket))
    const other = connect(room, seat(alias + 1, 8))
    rooms.push({ game, room, me, other, check })
  }
  assert.equal(seats.tickets.size, 2)
  await post('avatar', { avatar: 0 })
  for (const { me, other, room, check } of rooms) {
    assert.equal(find(other.packet.players, alias).avatar, 8)
    assert.equal(check.mock.callCount(), 0)
    await renew(room, check)
    assert.equal(check.mock.callCount(), 1)
    for (const socket of [me, other]) {
      assert.equal(find(socket.packet.players, alias).avatar, 0)
      assert.equal(find(socket.packet.state.players, alias).avatar, 0)
    }
  }
  assert.equal(seats.tickets.size, 2)
  assert.equal(save.mock.callCount(), 0)
})

test('a winner can change avatars during landing and return before a rematch without losing their best', async (t) => {
  const save = t.mock.fn(async () => {})
  const room = await open(t, 'party', save)
  const first = connect(room, seat(1, 2), () => seat(1, 8))
  const other = connect(room, seat(2, 4))
  first.act({ type: 'start', step: room.state.step })
  find(room.state.players, 1).planes = [56, 55, 56, 56]
  first.act({ type: 'roll', step: room.state.step })
  first.act({ type: 'pick', plane: 1, step: room.state.step })
  await renew(room)
  for (let i = 0; i < 50; i++) room.step()
  const { champion } = other.packet.state
  assert.equal(champion.alias, 1)
  assert.equal(champion.avatar, 8)
  assert.equal(first.packet.best, champion.score)
  assert.ok(champion.score > 0)
  assert.ok(!room.started)
  first.end()
  const back = connect(room, seat(1, 11, champion.score))
  assert.deepEqual(other.packet.state.champion, { ...champion, avatar: 11 })
  assert.equal(save.mock.callCount(), 1)
  back.act({ type: 'restart', step: room.state.step })
  room.step()
  assert.equal(back.packet.state.phase, 'roll')
  assert.equal(back.packet.best, champion.score)
  assert.equal(other.packet.best, 0)
})

test('late responses cannot change a new seat, accept a different alias or publish invalid avatars', async (t) => {
  const room = await open(t, 'party')
  const deferred = Promise.withResolvers()
  const old = connect(room, seat(1, 3), () => deferred.promise)
  const other = connect(room, seat(2, 3))
  room.renew(room.members.get(1))
  old.end()
  let next = seat(1, -1)
  const replacement = connect(room, seat(1, 7, 12), () => next)
  const before = other.packet
  deferred.resolve(seat(1, 11, 999))
  await turn()
  await renew(room)
  assert.deepEqual(other.packet, before)
  assert.equal(replacement.packet.best, 12)
  next = seat(2, 10, 789)
  await renew(room)
  assert.equal(replacement.code, 4005)
  assert.deepEqual(other.packet.players, [{ alias: 2, avatar: 3 }])
  assert.equal(other.packet.best, 0)
})

test('a roll survives an avatar and best update while a viewer is under backpressure', async (t) => {
  const room = await open(t, 'party')
  const me = connect(room, seat(1, 2), () => seat(1, 7, 333))
  const friend = connect(room, seat(2, 2))
  connect(room, seat(3, 2))
  me.act({ type: 'start', step: room.state.step })
  room.step()
  me.act({ type: 'roll', step: room.state.step })
  room.step()
  const before = friend.packet
  assert.equal(before.state.phase, 'pick')
  friend.bufferedAmount = 70_000
  await renew(room)
  assert.deepEqual(friend.packet, before)
  assert.equal(me.packet.best, 333)
  friend.bufferedAmount = 0
  room.step()
  assert.equal(friend.packet.state.step, before.state.step)
  assert.equal(find(friend.packet.state.players, 1).avatar, 7)
  assert.equal(friend.packet.best, 0)
})
