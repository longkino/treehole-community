// Run against a local Wrangler instance serving the current build. Do not
// intercept browser requests here: Playwright routing disables the cache.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { checkCustom } from './custom-controls.mjs'

const port = Number(process.env.ASSET_TEST_PORT || 18673)
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const entry = readFileSync('dist/index.html', 'utf8').match(/\/assets\/index-[\w-]+\.js/)[0]
for (const path of ['/', entry, '/api/me', '/assets/missing-bA4856jR.js', '/assets/absent', '/tree.webp']) {
  const response = await fetch(origin + path, { redirect: 'error' })
  const policy = response.headers.get('cache-control') ?? ''
  if (path === '/api/me') {
    assert.match(policy, /private/)
    assert.match(policy, /no-store/)
    assert.equal((await response.json()).user, null)
    continue
  }
  if (path === entry) {
    assert.match(response.headers.get('content-type'), /javascript/)
    assert.equal(policy, 'public, max-age=31536000, immutable')
  } else {
    assert.doesNotMatch(policy, /immutable|max-age=[1-9]/)
  }
  if (response.ok) {
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
  }
  await response.arrayBuffer()
}
console.log('PASS no persistent cache for profile, HTML or missing scripts')
const browser = await chromium.launch({ args: ['--disable-webgl'] })
try {
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 360, height: 680 },
    isMobile: true,
    hasTouch: true,
  })
  const client = await page.context().newCDPSession(page)
  await client.send('Network.enable')
  const responses = []
  const hits = new Set()
  client.on('Network.requestServedFromCache', ({ requestId }) => hits.add(requestId))
  client.on('Network.responseReceived', ({ response, requestId }) => {
    if (!response.url.startsWith(origin + '/')) return
    if (response.fromDiskCache) hits.add(requestId)
    responses.push({ path: new URL(response.url).pathname, requestId })
  })
  for (const returning of [false, true]) {
    responses.length = 0
    await page.goto(origin)
    await page.locator('.entry-login').waitFor()
    await checkCustom(page)
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.locator('.feed,.game-dialog,.game-library').count(), 0)
    const network = (r) => !hits.has(r.requestId)
    const apis = responses.filter((r) => r.path.startsWith('/api/'))
    const assets = responses.filter((r) => r.path.startsWith('/assets/'))
    assert.deepEqual(
      apis.map((r) => r.path),
      ['/api/me'],
    )
    assert.ok(network(apis[0]))
    assert.ok(assets.some((r) => r.path === entry))
    assert.equal(assets.filter(network).length, returning ? 0 : assets.length)
    console.log(
      'PASS entry assets',
      assets.length,
      'network',
      assets.filter(network).length,
      'API',
      apis.length,
    )
    await page.goto('about:blank')
  }
  responses.length = 0
  const missing = await page.goto(origin + '/unrelated/missing')
  assert.equal(missing.status(), 404)
  const back = page.getByRole('link', { name: '回到树洞' })
  await back.waitFor()
  await checkCustom(page)
  assert.equal(await page.locator('script,input,button,select').count(), 0)
  assert.equal(
    responses.some((r) => r.path.startsWith('/api/')),
    false,
  )
  await back.tap()
  await page.locator('.entry-login').waitFor()
  assert.deepEqual(
    responses.filter((r) => r.path.startsWith('/api/')).map((r) => r.path),
    ['/api/me'],
  )
  console.log('PASS phone follows the static 404 link back to the invite gate, no early API calls')
} finally {
  await browser.close()
}
