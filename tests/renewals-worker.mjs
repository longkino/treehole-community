// Real, local-only workerd RPC. Use a temporary copy so the count probe and
// test accounts never enter the deployed bundle or the developer's database.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { creationCode, inviteSpec } from './invite-fixtures.mjs'

const temp = mkdtempDisposableSync(join(tmpdir(), 'th-renew-'))
const grant = creationCode()
const loopback = '127.0.0.1'
const listener = createServer().listen(0, loopback)
await once(listener, 'listening')
const port = listener.address().port
const origin = 'http://' + loopback + ':' + port
await new Promise((resolve) => listener.close(resolve))
const sockets = []
let child,
  exited,
  heartbeat,
  log = ''
async function waitFor(check, message, timeout = 15000) {
  const until = Date.now() + timeout
  while (!check()) {
    assert.equal(child.exitCode, null, 'Local Worker exited')
    assert.ok(Date.now() < until, message)
    await delay(50)
  }
}
async function call(path, player, body) {
  const response = await fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      origin,
      ...(player && { cookie: player.cookie, 'X-Treehole-Context': player.context }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200, path + ' responded ' + response.status)
  const data = await response.json()
  if (!['register', 'login', 'password'].includes(path)) return data
  const member = data.communities?.[0] ?? player
  const context = response.headers.get('X-Treehole-Context')
  assert.ok(context)
  return { ...member, context, cookie: response.headers.get('set-cookie').split(';')[0] }
}
const memberPassword = creationCode()
const register = (avatar, inviteCode) =>
  call('register', null, {
    avatar,
    inviteCode,
    username: 'renew-' + avatar,
    password: avatar === 2 ? memberPassword : creationCode(),
    ...(avatar === 0 && { communityName: '临时房间' }),
  })
function connect(player) {
  const ws = new WebSocket(
    origin.replace('http:', 'ws:') + '/api/communities/' + player.id + '/play/party/7',
    'treehole.' + player.context,
    { headers: { origin, cookie: player.cookie } },
  )
  sockets.push(ws)
  ws.on('message', (data) => {
    ws.frame = JSON.parse(data)
  })
  ws.on('close', (code) => {
    ws.code = code
  })
  return ws
}
try {
  for (const name of ['wrangler.jsonc', 'src', 'server', 'migrations', 'package.json', 'dist'])
    cpSync(new URL('../' + name, import.meta.url), join(temp.path, name), { recursive: true })
  const entry = join(temp.path, 'server', 'worker.js')
  const source = readFileSync(entry, 'utf8')
  const method = 'renewSeats(entries, refreshUntil = 0) {'
  assert.ok(source.includes(method))
  const save = 'saveScores(entries) {'
  assert.ok(source.includes(save))
  writeFileSync(
    entry,
    source
      .replace(
        /releaseSeat\(ticket[^)]*\) \{/,
        (match) => match + " console.log('rpc-release=' + Number(!!arguments[1]))\n",
      )
      .replace('updateRoom(community, game, room, count) {', "$& console.log('rpc-count=' + count)\n")
      .replace(
        method,
        method +
          " console.log('renew-count=' + entries.length + ' directory=' + (refreshUntil > Date.now()))\n",
      )
      .replace(
        save,
        save + " console.log('score-count=' + entries.length + ' points=' + entries[0][3] + ';')\n",
      ),
  )
  child = spawn(
    'wrangler',
    [
      'dev',
      '--local',
      '--ip',
      loopback,
      '--port',
      String(port),
      '--var',
      'CREATION_INVITES:' + inviteSpec(grant, Date.now() + 600000),
    ],
    {
      cwd: temp.path,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  exited = once(child, 'exit')
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      log += chunk
    })
  await waitFor(() => log.includes('Ready on ' + origin), 'Worker not ready', 45000)
  const owner = await register(0, grant)
  const { code } = await call('communities/' + owner.id + '/invite', owner)
  const team = [owner, ...(await Promise.all([1, 2, 3, 4, 5].map((i) => register(i, code))))]
  if (process.argv.includes('--departures')) {
    const path = 'communities/' + owner.id + '/rooms'
    const counts = []
    const count = async (expected) => {
      const end = Date.now() + 7000
      do {
        const { rooms } = await call(path, owner)
        const live = rooms.find((x) => x.game === 'party' && x.room === 7)?.count ?? 0
        if (live === expected) {
          counts.push(live)
          return
        }
        await delay(150)
      } while (Date.now() < end)
      assert.fail('directory did not converge to ' + expected)
    }
    const host = connect(owner)
    await waitFor(() => host.frame?.players.length === 1, 'room created')
    await count(1)
    for (let i = 0; i < 3; i++) {
      const peer = connect(team[1])
      await waitFor(() => host.frame?.players.length === 2 && peer.frame?.players.length === 2, 'rejoin')
      await count(2)
      peer.close()
      await waitFor(() => host.frame?.players.length === 1, 'departure')
      await count(1)
    }
    host.close()
    await count(0)
    await waitFor(() => (log.match(/rpc-release=/g) ?? []).length >= 4, 'four seats released')
    const removals = [...log.matchAll(/rpc-release=(\d+)/g)].map((m) => +m[1])
    const reports = [...log.matchAll(/rpc-count=(\d+)/g)].map((m) => +m[1])
    console.log(
      'Observed room sizes',
      JSON.stringify(counts),
      'Seat releases',
      removals.length,
      'combined',
      removals.filter(Boolean).length,
      'separate reports',
      JSON.stringify(reports),
    )
    assert.deepEqual(removals, [1, 1, 1, 1])
    assert.deepEqual(reports, [1, 2, 2, 2])
    console.log('PASS four departures, one internal call each, no stale seats')
    sockets.length = 0
    log = ''
  }
  team.forEach(connect)
  heartbeat = setInterval(() => {
    for (const ws of sockets) if (ws.readyState === 1) ws.send('ping')
  }, 20000)
  await waitFor(() => sockets.every((ws) => ws.frame?.players.length === 6), 'six seats')
  // Leave the table at rest for two store renewals. No party timer should
  // advance until a remaining player starts the match.
  if (process.argv.includes('--password')) {
    // Rotate on a second device without closing the original game socket.
    const username = 'renew-2'
    const other = await call('login', null, { username, password: memberPassword })
    const next = creationCode()
    const updated = await call('password', other, { currentPassword: memberPassword, newPassword: next })
    assert.ok(updated.cookie !== other.cookie && updated.context !== other.context)
    assert.equal((await call('me', team[2])).user, null)
    assert.equal((await call('me', other)).user, null)
    assert.equal((await call('me', updated)).user.username, username)
    const fresh = await call('login', null, { username, password: next })
    assert.equal(fresh.alias, team[2].alias)
    console.log('PASS password change in a second browser revokes previous sessions and preserves membership')
  } else await call('logout', team[2], {})
  const remaining = sockets.filter((_, i) => i !== 2)
  const aliases = team
    .filter((_, i) => i !== 2)
    .map((p) => p.alias)
    .sort()
  for (const avatar of [8, 9]) {
    await call('avatar', team[3], { avatar })
    await waitFor(
      () =>
        sockets[2].code &&
        remaining.every(
          (ws) =>
            ws.frame.players.length === 5 &&
            ws.frame.players.find((p) => p.alias === team[3].alias)?.avatar === avatar,
        ),
      'renewed seats and new avatar',
      55000,
    )
    assert.equal(sockets[2].code, 4005)
    for (const ws of remaining) {
      assert.equal(ws.readyState, 1)
      assert.deepEqual(ws.frame.players.map((p) => p.alias).sort(), aliases)
      assert.equal(ws.frame.state.phase, 'ready')
    }
    console.log('PASS 5/5 retain seats and see avatar', avatar, 'revoked seat closed 4005')
  }
  const counts = [...log.matchAll(/renew-count=(\d+)/g)].map((m) => +m[1])
  assert.deepEqual(counts, [6, 5])
  assert.equal([...log.matchAll(/renew-count=\d+ directory=true/g)].length, 2)
  const lobby = await call('communities/' + owner.id + '/rooms', owner)
  assert.deepEqual(lobby.rooms, [{ game: 'party', room: 7, count: 5 }])
  console.log('PASS two internal renewals for 6 + 5 members')
  const current = () => remaining[0].frame.state
  const waitPhase = (phase) => waitFor(() => remaining.every((ws) => ws.frame.state.phase === phase), phase)
  const ownerSocket = remaining[0]
  const send = (type, extra = {}) => ownerSocket.send(JSON.stringify({ type, step: current().step, ...extra }))
  send('start')
  await waitPhase('roll')
  send('roll')
  await waitPhase('pick')
  send('pick', { plane: current().moves[0].plane })
  await waitPhase('fly')
  const high = ownerSocket.frame.best
  assert.ok(high > 0)
  await waitFor(() => log.includes('score-count=1 points=' + high + ';'), 'pilot best saved')
  await waitPhase('roll')
  const scores = await Promise.all(
    team.filter((_, i) => i !== 2).map((p) => call('communities/' + p.id + '/scores', p)),
  )
  assert.deepEqual(
    scores.map((s) => s.party),
    [high, 0, 0, 0, 0],
  )
  console.log('PASS five pilots share one flight, only the active pilot received a personal high')
} finally {
  clearInterval(heartbeat)
  for (const ws of sockets) ws.terminate()
  if (child && child.exitCode === null) {
    child.kill('SIGINT')
    const fallback = setTimeout(() => child.kill('SIGTERM'), 5000)
    await exited
    clearTimeout(fallback)
  }
  temp.remove()
}
