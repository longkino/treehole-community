// Local-only stress regression. Keep registration under the per-origin quota by using
// two separate fixtures, each hosting four independent six-person communities.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const game = 'party'
const servers = []
const sockets = []
let frames = 0
async function fixture() {
  const codes = Array.from({ length: 4 }, () => creationCode())
  const server = createLocalServer({ dbPath: ':memory:', creationCodes: codes })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: 'http://127.0.0.1:' + server.address().port, codes }
}
async function team({ origin, codes }, index) {
  async function register(avatar, inviteCode) {
    const response = await fetch(origin + '/api/register', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar,
        username: game + '-' + index + '-' + avatar,
        password: creationCode(),
        inviteCode,
        ...(avatar ? {} : { communityName: game }),
      }),
    })
    assert.equal(response.status, 200)
    const [member] = (await response.json()).communities
    const cookie = response.headers.get('set-cookie').split(';')[0]
    return { alias: member.alias, id: member.id, cookie }
  }
  const owner = await register(0, codes[index % 4])
  const path = '/api/communities/' + owner.id
  const { code } = await fetch(origin + path + '/invite', { headers: { cookie: owner.cookie } }).then((r) =>
    r.json(),
  )
  const players = [owner, ...(await Promise.all([1, 2, 3, 4, 5].map((i) => register(i, code))))]
  const expected = players.map((p) => p.alias).sort()
  function connect({ cookie }) {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + path + '/play/' + game + '/9', {
      headers: { origin, cookie },
    })
    sockets.push(ws)
    ws.on('message', (raw) => {
      frames++
      ws.frame = JSON.parse(raw)
    })
    ws.wait = async (predicate) => {
      const signal = AbortSignal.timeout(12000)
      while (!ws.frame || !predicate(ws.frame)) await once(ws, 'message', { signal })
      return ws.frame
    }
    return ws
  }
  const seats = players.map(connect)
  const sync = async (predicate = () => true) => {
    const observed = await Promise.all(
      seats.map((ws) => ws.wait((f) => f.players.length === 6 && predicate(f.state))),
    )
    for (const f of observed) assert.deepEqual(f.players.map((p) => p.alias).sort(), expected)
    return observed
  }
  await sync()
  return {
    async play() {
      function send(type, extra = {}) {
        seats[0].send(JSON.stringify({ type, step: seats[0].frame.state.step, ...extra }))
      }
      send('start')
      await sync((s) => s.phase === 'roll')
      send('roll')
      const seen = await sync((s) => s.phase === 'pick')
      for (const { state } of seen) assert.deepEqual(state.moves, seen[0].state.moves)
      send('pick', { plane: seen[0].state.moves[0].plane })
      await sync((s) => s.phase === 'fly')
      console.log('party', index, '6/6 shared start, roll, and flight')
    },
    async reconnect() {
      const gone = seats.pop()
      gone.close()
      await Promise.all(seats.map((ws) => ws.wait((f) => f.players.length === 5)))
      seats.push(connect(players[5]))
      const seen = await sync((s) => s.phase !== 'ready')
      for (const f of seen) assert.equal(f.state.players.filter((p) => p.online && !p.bot).length, 6)
    },
  }
}
try {
  const fixtures = await Promise.all([fixture(), fixture()])
  const teams = await Promise.all(Array.from({ length: 8 }, (_, i) => team(fixtures[Math.floor(i / 4)], i)))
  assert.equal(sockets.filter((w) => w.readyState === 1).length, 48)
  await Promise.all(teams.map((t) => t.play()))
  await Promise.all(teams.map((t) => t.reconnect()))
  assert.equal(sockets.filter((w) => w.readyState === 1).length, 48)
  console.log(
    'PASS 48/48 distinct accounts online concurrently, 8/8 replacement seats synchronized;',
    frames,
    'frames',
  )
} finally {
  for (const w of sockets) w.terminate()
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
}
