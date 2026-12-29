// Exercise the bundled Worker's routing table locally without account data.
// Only malformed content types and cookieless reads are used on API routes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { games } from '../src/games/catalog.js'

const port = Number(process.env.TEST_WORKER_PORT || 18673)
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const prefix = '/api/communities/12/'
const reads = [
  'posts?category=日常',
  'posts/200?targetComment=7',
  'notifications?badge=1',
  'notifications?unread=1',
  'scores',
  'invite',
  'rooms',
]
const writes = [
  '/api/login',
  '/api/register',
  '/api/invites/check',
  '/api/avatar',
  '/api/password',
  '/api/logout',
  '/api/communities',
  '/api/communities/join',
  prefix + 'posts/43/emoji',
  prefix + 'nickname',
  prefix + 'posts/43/comments/2/emoji',
  ...['posts', 'posts/43/like', 'posts/43/save', 'posts/43/comments', 'notifications/read', 'invite'].map(
    (p) => prefix + p,
  ),
]
const actions = [
  ['GET', '/api/me', 200],
  ['GET', prefix + 'live', 404],
  ...reads.map((path) => ['GET', prefix + path, 401]),
  ...writes.map((path) => ['POST', path, 415]),
  ['DELETE', prefix + 'posts/12', 415],
  ['DELETE', prefix + 'posts/12/comments/26', 415],
  // Only a real WebSocket upgrade can join a game. This check verifies that
  // every handshake URL reaches the handler, even before authentication.
  ...games.map(({ id }) => ['GET', prefix + 'play/' + id + '/12', 404]),
]
for (const [method, path, status] of actions) {
  const response = await fetch(origin + path, { method, redirect: 'error' })
  assert.equal(response.status, status, method + ' ' + path)
  assert.match(response.headers.get('content-type') ?? '', /application\/json/, path)
  assert.match(response.headers.get('cache-control') ?? '', /no-store/, path)
  await response.arrayBuffer()
}
console.log('PASS API routing, including party handshakes', actions.length)
const missing = readFileSync('dist/404.html', 'utf8')
assert.doesNotMatch(missing, /<script|\/api\//i)
const misses = ['/api/unused', '/api/unused/section', prefix + 'unused', '/assets/missing.js', '/missing-page']
for (const path of misses) {
  const response = await fetch(origin + path, { redirect: 'error' })
  assert.equal(response.status, 404, path)
  assert.equal(await response.text(), missing, path)
  assert.doesNotMatch(response.headers.get('cache-control') ?? '', /immutable/)
}
for (const method of ['POST', 'DELETE']) {
  const response = await fetch(origin + '/api/unused', { method, redirect: 'error' })
  assert.equal(response.status, 405, method)
  assert.doesNotMatch(response.headers.get('content-type') ?? '', /application\/json/)
  await response.arrayBuffer()
}
console.log('PASS unmatched routes return static 404 or 405, no application script')
