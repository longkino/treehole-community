import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { protect } from '../server/edge.js'
import { throttle } from '../server/accounts.js'
import { openDatabase } from '../server/sqlite.js'
import { creationCode } from './invite-fixtures.mjs'

const origin = 'https://treehole.test'
const secret = creationCode()
const headers = { cookie: 'treehole=' + secret, origin }
const post = { method: 'POST', body: '{}', headers: { ...headers, 'content-type': 'application/json' } }
const socket = { headers: { ...headers, upgrade: 'websocket' } }
const path = '/api/communities/3'
const room = path + '/play/party/9'
const call = (env, url, options) => protect(new Request(origin + url, options), env)
// The Worker deployment uses the quotas from the checked-in Wrangler file.
const cfg = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
function region() {
  const counters = new Map()
  return Object.fromEntries(
    cfg.ratelimits.map(({ name, namespace_id, simple }) => [
      name,
      {
        async limit({ key }) {
          assert.ok(!key.includes(secret), 'session secrets must not be limiter keys')
          const id = namespace_id + '/' + key
          const n = (counters.get(id) ?? 0) + 1
          counters.set(id, n)
          return { success: n <= simple.limit }
        },
      },
    ]),
  )
}
test('a new visitor, unknown routes and denied requests do not open any store or use a limiter', async () => {
  const r = await call({}, '/api/me')
  assert.deepEqual(await r.json(), { user: null, communities: [] })
  assert.match(r.headers.get('cache-control'), /no-store/)
  for (const [url, options, status] of [
    ['/robots.txt', {}, 404],
    ['/api/nope', {}, 404],
    ['/api/password', post, 403],
    ['/api/password', { ...post, headers: { origin, 'content-type': 'application/json' } }, 401],
    ['/api/password', { headers }, 404],
    ['/api/communities', post, 403],
    ['/api/communities', { ...post, headers: { origin, 'content-type': 'application/json' } }, 401],
    [path + '/invite', {}, 401],
    [path + '/notifications', {}, 401],
    [path + '/rooms', {}, 401],
    [path + '/posts/8/emoji', { headers }, 404],
    [path + '/posts/8/comments/0/emoji', post, 404],
    [path + '/posts', { headers: { cookie: 'treehole=short' } }, 401],
    [room, { headers: { upgrade: 'websocket', origin } }, 403],
    [room, { headers: { ...socket.headers, origin: 'https://other.test' } }, 403],
    [room + '0', socket, 403],
    [path + '/live', { headers }, 404],
    [path + '/live?x=1', socket, 403],
    [path + '/live', { headers: { ...socket.headers, origin: 'https://other.test' } }, 403],
    [room.replace('party', 'none'), socket, 403],
    [room.replace('party', 'memory'), socket, 403],
    ['/api/me', { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }, 403],
    ['/api/register', { method: 'POST', body: '123' }, 415],
    ['/api/login', { ...post, headers: { ...post.headers, 'content-length': '33000' } }, 413],
    [path + '/posts', { method: 'PUT' }, 405],
  ])
    assert.equal((await call({}, url, options)).status, status, url)
})
test('all supported endpoints reach the actual API or socket authorization', async () => {
  const env = region()
  for (const url of [
    '/api/me',
    ...['rooms', 'posts?q=a', 'invite', 'notifications', 'scores', 'posts/8'].map((p) => path + '/' + p),
  ])
    assert.equal(await call(env, url, { headers }), null, url)
  for (const url of [
    '/api/login',
    '/api/register',
    '/api/invites/check',
    '/api/communities/join',
    '/api/avatar',
    '/api/logout',
    path + '/posts/8/emoji',
    path + '/nickname',
    path + '/posts/8/comments/6/emoji',
    ...['posts', 'invite', 'posts/8/comments', 'posts/8/like', 'posts/8/save', 'notifications/read'].map(
      (p) => path + '/' + p,
    ),
  ])
    assert.equal(await call(env, url, post), null, url)
  for (const suffix of ['', '/comments/5'])
    assert.equal(await call(env, path + '/posts/8' + suffix, { ...post, method: 'DELETE' }), null)
  assert.equal(await call(env, room, socket), null)
})
test('account, invitation, WebSocket and member request budgets are independent and fail closed', async () => {
  const env = region()
  const run = async (url, params, binding) => {
    const quota = cfg.ratelimits.find((r) => r.name === binding).simple.limit
    for (let i = 0; i < quota; i++) assert.equal(await call(env, url, params), null, url)
    const r = await call(env, url, params)
    assert.equal(r.status, 429)
    assert.equal(r.headers.get('retry-after'), '60')
    assert.equal((await call({}, url, params)).status, 429)
  }
  // Password requests also consume the signed-in browser's general API quota.
  const change = {
    ...post,
    headers: {
      ...post.headers,
      cookie: 'treehole=' + creationCode(),
      'X-Treehole-Context': creationCode().slice(0, 22),
    },
  }
  await run('/api/password', change, 'ACCESS_RATE')
  await run('/api/login', post, 'ACCESS_RATE')
  assert.equal((await call(env, '/api/register', post)).status, 429)
  await run('/api/invites/check', post, 'ACCESS_RATE')
  await run(path + '/live', socket, 'ACCESS_RATE')
  await run(room, socket, 'ACCESS_RATE')
  await run(path + '/posts', { headers }, 'SESSION_RATE')
  assert.equal(await call(env, path + '/rooms', { headers: { cookie: 'treehole=' + creationCode() } }), null)
})
test('expensive feeds share a budget across pages and communities, without blocking ordinary reads or games', async () => {
  const env = region()
  const costly = ['?q=雨', '?sort=hot&filter=saved', '?offset=1001', '?sort=hot&category=日常', '?%71=test']
  const people = Array.from({ length: 7 }, () => ({ ...headers, cookie: 'treehole=' + creationCode() }))
  for (const h of people.slice(0, 6)) {
    for (let i = 0; i < 20; i++) {
      const url = '/api/communities/' + (1 + i) + '/posts' + costly[i % costly.length]
      assert.equal(await call(env, url, { headers: h }), null)
    }
    const limited = await call(env, path + '/posts?q=x', { headers: h })
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get('retry-after'), '60')
    for (const route of [
      '/posts?q=++',
      '/posts?sort=hot',
      '/posts?offset=1000',
      '/posts?filter=mine',
      '/posts?category=日常',
      '/notifications',
    ]) {
      assert.equal(await call(env, path + route, { headers: h }), null)
    }
    assert.equal(await call(env, room, { headers: { ...h, upgrade: 'websocket' } }), null)
  }
  const seventh = people[6]
  assert.equal((await call(env, path + '/posts?q=x', { headers: seventh })).status, 429)
  assert.equal(
    await call(env, path + '/posts?q=x', { headers: { ...seventh, 'cf-connecting-ip': '192.0.2.2' } }),
    null,
  )
})
test('once a persistent bucket is full, rejected calls never increment or write its row', async (t) => {
  const db = openDatabase(':memory:')
  t.after(() => db.close())
  const changes = () => db.prepare('SELECT total_changes() AS n').first().n
  await throttle(db, 'local', 1)
  const before = changes()
  await Promise.all(Array.from({ length: 12 }, () => assert.rejects(throttle(db, 'local', 1), { status: 429 })))
  assert.equal(changes(), before)
  db.prepare('UPDATE rate_limits SET expires_at=0').run()
  await throttle(db, 'local', 1)
  assert.equal(db.prepare('SELECT attempts FROM rate_limits').first().attempts, 1)
})

test('stale enrollments cannot consume the login reserve on one network or across sources', async () => {
  const signup = (env, n) =>
    call(env, '/api/register', { ...post, headers: { ...post.headers, 'cf-connecting-ip': '192.0.2.' + n } })
  const signIn = (env, n) =>
    call(env, '/api/login', { ...post, headers: { ...post.headers, 'cf-connecting-ip': '192.0.2.' + n } })
  const local = region()
  for (let i = 0; i < 15; i++) assert.equal(await signup(local, 1), null)
  assert.equal((await signup(local, 1)).status, 429)
  for (let i = 0; i < 5; i++) assert.equal(await signIn(local, 1), null)
  assert.equal((await signIn(local, 1)).status, 429)
  const distributed = region()
  for (let i = 0; i < 48; i++) assert.equal(await signup(distributed, i + 1), null)
  assert.equal((await signup(distributed, 99)).status, 429)
  for (let i = 0; i < 12; i++) assert.equal(await signIn(distributed, 99), null)
  assert.equal((await signIn(distributed, 99)).status, 429)
})
