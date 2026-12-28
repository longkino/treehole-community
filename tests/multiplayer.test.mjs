import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const creationCodes = [creationCode(), creationCode()]
const server = createLocalServer({ dbPath: ':memory:', creationCodes })
const base = '/communities/1'
let origin, a, b, c, inviteCode

async function register(username, avatar, entry) {
  let cookie
  async function request(path, body) {
    const response = await fetch(origin + '/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: cookie || '', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    assert.equal(response.status, 200)
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
    return response.json()
  }
  const me = await request('/register', { username, avatar, password: 'test-secret', ...entry })
  return { cookie, request, alias: me.communities[0].alias, nickname: me.communities[0].nickname }
}

before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  a = await register('player-one', 0, { communityName: 'A', inviteCode: creationCodes[0] })
  inviteCode = (await a.request(base + '/invite')).code
  b = await register('player-two', 1, { inviteCode })
  c = await register('other-community', 2, { communityName: 'B', inviteCode: creationCodes[1] })
})

after(async () => {
  if (!server.listening) return
  await new Promise((resolve) => server.close(resolve))
})

function connect(t, player, path, site = origin) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api' + path, {
    headers: { origin: site, cookie: player?.cookie ?? '' },
    handshakeTimeout: 3000,
  })
  ws.on('message', (text) => {
    ws.latest = JSON.parse(text.toString())
  })
  t.after(() => {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
  })
  ws.action = (action) => ws.send(JSON.stringify(action))
  ws.until = async (predicate) => {
    const signal = AbortSignal.timeout(5000)
    while (!ws.latest || !predicate(ws.latest)) await once(ws, 'message', { signal })
    return ws.latest
  }
  return ws
}

async function pair(t, game) {
  const path = base + '/play/' + game + '/1'
  const first = connect(t, a, path)
  await first.until((frame) => frame.players.length === 1)
  const second = connect(t, b, path)
  const shared = await Promise.all([first, second].map((ws) => ws.until((frame) => frame.players.length === 2)))
  for (const frame of shared) {
    assert.deepEqual(frame.players, [
      { alias: a.alias, avatar: 0, nickname: a.nickname },
      { alias: b.alias, avatar: 1, nickname: b.nickname },
    ])
    assert.ok(!JSON.stringify(frame).includes('player-'))
  }
  return [first, second]
}

test('only same-origin, authenticated community members can open a game socket', async (t) => {
  const path = base + '/play/party/1'
  await Promise.all(
    [
      connect(t, null, path),
      connect(t, { cookie: 'treehole=' + inviteCode }, path),
      connect(t, c, path),
      connect(t, b, path, 'https://elsewhere.test'),
      connect(t, a, base + '/play/party/0'),
      connect(t, a, base + '/play/unknown/1'),
      connect(t, a, base + '/play/memory/1'),
    ].map((socket) => assert.rejects(once(socket, 'open'), /Unexpected server response: 403/)),
  )
})

test('flight controls are authoritative, scoped and rejoinable on a shared connection', async (t) => {
  const [first, second] = await pair(t, 'party')
  const differentRoom = connect(t, b, base + '/play/party/2')
  const differentCommunity = connect(t, c, '/communities/2/play/party/1')
  const isolated = [differentRoom, differentCommunity]
  await Promise.all(isolated.map((ws) => ws.until((frame) => frame.players.length === 1)))
  const both = (phase) =>
    Promise.all([first, second].map((ws) => ws.until(({ state }) => state.phase === phase)))
  const send = (ws, type, extra = {}) => ws.action({ type, step: ws.latest.state.step, ...extra })
  const pilot = (frame, user) => frame.state.players.find((p) => p.alias === user.alias)
  send(first, 'start')
  const [start] = await both('roll')
  assert.equal(start.state.turn, pilot(start, a).seat)
  send(second, 'roll', { alias: a.alias, score: 999999 })
  second.send('ping')
  const [synchronized] = await once(second, 'message', { signal: AbortSignal.timeout(4000) })
  assert.equal(JSON.parse(String(synchronized)).state.phase, 'roll')
  send(first, 'roll')
  const [choice, shown] = await both('pick')
  assert.deepEqual(choice.state.moves, shown.state.moves)
  assert.ok(choice.state.moves.length)
  send(first, 'pick', { plane: choice.state.moves[0].plane })
  const [flight] = await both('fly')
  assert.ok(flight.best > 0 && flight.best < 999999)
  assert.equal(second.latest.best, 0)
  const [next] = await both('roll')
  assert.equal(next.state.turn, pilot(next, b).seat)
  for (const ws of isolated) {
    assert.equal(ws.latest.players.length, 1)
    assert.equal(ws.latest.state.phase, 'ready')
  }
  first.close()
  const remaining = await second.until((frame) => frame.players.length === 1)
  assert.equal(remaining.players[0].alias, b.alias)
  const returned = connect(t, a, base + '/play/party/1')
  const back = await returned.until((frame) => frame.players.length === 2)
  assert.equal(back.state.step, next.state.step)
  assert.equal(pilot(back, a).seat, pilot(next, a).seat)
  assert.equal(back.best, flight.best)
  assert.equal((await a.request(base + '/scores')).party, flight.best)
  send(second, 'roll')
  await second.until(({ state }) => state.phase === 'pick')
  send(second, 'pick', { plane: second.latest.state.moves[0].plane })
  const peers = [second, returned]
  const shared = await Promise.all(peers.map((ws) => ws.until(({ state }) => state.phase === 'mini')))
  assert.deepEqual(shared[0].state.events, shared[1].state.events)
  assert.equal(shared[0].state.kind, shared[1].state.kind)
  await Promise.all(peers.map((ws) => ws.until(({ state }) => state.time <= 8.75)))
  const { kind, events, step } = returned.latest.state
  const cmd = kind === 'rings' ? 'move' : kind === 'charge' ? 'down' : 'tap'
  const { x, y } = events[0]
  const play = (ws, seq) =>
    send(ws, 'play', { cmd, x, y, t: 9 - ws.latest.state.time, seq, score: 999999, alias: b.alias })
  play(returned, 1)
  const own = await returned.until(({ state }) => state.run?.seq === 1)
  const other = await second.until(({ state }) => state.time <= own.state.time)
  assert.equal(other.state.run.seq, 0)
  assert.equal(other.state.runs, undefined)
  assert.equal(other.state.bag, undefined)
  assert.equal(pilot(other, a).run, undefined)
  assert.equal(own.state.step, step)
  assert.equal(pilot(own, a).score, pilot(shared[1], a).score)
  play(second, 2)
  const ack = await second.until(({ state }) => state.run?.seq === 2)
  assert.equal(ack.state.step, step)
  assert.equal(returned.latest.state.run.seq, 1)
  returned.close()
  await second.until((frame) => frame.players.length === 1)
  const resumed = connect(t, a, base + '/play/party/1')
  const rejoined = await resumed.until((frame) => frame.players.length === 2)
  assert.equal(rejoined.state.step, step)
  assert.equal(rejoined.state.run.seq, 1)
  assert.equal(rejoined.state.run.at, own.state.run.at)
  assert.equal(rejoined.state.kind, kind)
  assert.ok(rejoined.state.time <= own.state.time)
})

test('duplicate seats and a seventh client are refused without affecting occupants', async (t) => {
  const path = base + '/play/party/3'
  const host = connect(t, a, path)
  await host.until((frame) => frame.players.length === 1)
  const duplicate = connect(t, a, path)
  assert.equal((await once(duplicate, 'close'))[0], 4002)
  const others = await Promise.all(
    Array.from({ length: 5 }, (_, i) => register('guest-' + i, i + 2, { inviteCode })),
  )
  const clients = [host, ...others.map((player) => connect(t, player, path))]
  const all = (condition) => Promise.all(clients.map((ws) => ws.until(condition)))
  await all((frame) => frame.players.length === 6)
  const seventh = connect(t, b, path)
  assert.equal((await once(seventh, 'close'))[0], 4001)
  const style = new Map([a, ...others].map(({ alias }, i) => [alias, 1 + (i % 2)]))
  clients.forEach((ws, i) => ws.action({ type: 'style', step: ws.latest.state.step, style: 1 + (i % 2) }))
  await all(({ state }) => state.players.every((p) => p.style === style.get(p.alias)))
  host.action({ type: 'start', mode: 'classic', theme: 2, step: host.latest.state.step })
  await all(({ state }) => state.phase === 'roll')
  host.action({ type: 'use', item: 'choose', value: 6, step: host.latest.state.step })
  const choices = await all(({ state }) => state.phase === 'pick')
  for (const { state } of choices) {
    assert.equal(state.mode, 'classic')
    assert.equal(state.theme, 2)
    assert.ok(state.players.every((p) => p.planes.length === 4 && p.style === style.get(p.alias)))
    assert.equal(state.players[0].coins, 0)
    assert.equal(state.moves.length, 4)
    assert.deepEqual(state.moves, choices[0].state.moves)
    assert.deepEqual(state.moves[3].route, [0, 1, 2, 3, 4, 5, 6])
  }
  host.action({ type: 'pick', plane: 3, step: host.latest.state.step })
  await all(({ state }) => state.phase === 'fly')
  for (const { state } of await all(({ state }) => state.phase === 'roll' && state.sixes === 1)) {
    assert.equal(state.players.length, 6)
    assert.deepEqual(state.players[0].planes, [-1, -1, -1, 6])
    assert.equal(state.turn, 0)
    assert.equal(state.used, 'choose')
    assert.equal(state.again, undefined)
  }
})
