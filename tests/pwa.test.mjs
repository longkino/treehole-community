import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const origin = 'https://treehole.test'
function worker(fetch) {
  const events = new Map()
  const self = { location: { origin }, addEventListener: (type, cb) => events.set(type, cb) }
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self,
    fetch,
    URL,
    Response,
  })
  return (path, method = 'GET', mode = 'navigate') => {
    let result
    events.get('fetch')({
      request: { url: new URL(path, origin).href, method, mode },
      respondWith: (value) => {
        result = value
      },
    })
    return result
  }
}
test('service worker leaves APIs, posts, ordinary fetches and other origins alone', () => {
  const visit = worker(() => assert.fail('Unexpected worker network request'))
  for (const args of [
    ['/api/me'],
    ['/api/password', 'POST'],
    ['/api/communities/1/posts'],
    ['/other'],
    ['/assets/app.js'],
    ['/', 'POST'],
    ['/', 'GET', 'cors'],
    ['https://other.test/'],
  ])
    assert.equal(visit(...args), undefined)
})

test('the worker returns HTTP failures unmodified and uses a static offline page only for network failures', async () => {
  let calls = 0
  const unavailable = new Response('busy', { status: 503 })
  const visit = worker(async (_, options) => {
    assert.equal(options.cache, 'no-store')
    if (calls++ === 0) return unavailable
    throw new TypeError('offline')
  })
  assert.equal(await visit('/'), unavailable)
  const offline = await visit('/index.html?private-marker')
  assert.equal(offline.headers.get('cache-control'), 'no-store')
  const body = await offline.text()
  assert.match(body, /暂时无法连接/)
  assert.doesNotMatch(body, /private-marker|<input|\/api\//)
  assert.equal(calls, 2)
})
