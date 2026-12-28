// Run after npm run build. Use a fresh in-memory community or a local Wrangler fixture.
// Use real Chromium WebSockets. Only the timing and close code of a transient drop are simulated.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { access } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { exerciseReconnect } from './reconnect-scenarios.mjs'
import { exerciseOffline } from './room-offline.mjs'
import { creationCode } from './invite-fixtures.mjs'

await access(new URL('../dist/index.html', import.meta.url))
const port = process.env.TEST_WORKER_PORT
let server
let code = creationCode()
if (port) {
  assert.match(port, /^[1-9]\d{0,4}$/)
  code = process.env.TEST_WORKER_INVITE?.trim()
  assert.match(code, /^[\w-]{43}$/)
} else {
  server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
}
const origin = 'http://127.0.0.1:' + (port || server.address().port)
let browser
const errors = []
async function member(index, inviteCode) {
  const page = await browser.newPage({
    viewport: index ? { width: 390, height: 850 } : { width: 1280, height: 920 },
    hasTouch: Boolean(index),
    locale: 'zh-CN',
  })
  const response = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'reconnect-' + index,
      password: creationCode(),
      avatar: index,
      inviteCode,
      ...(!index && { communityName: '临时联机测试' }),
    },
  })
  assert.equal(response.status(), 200)
  page.setDefaultTimeout(20000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin)
  await page.getByRole('button', { name: '个人菜单' }).waitFor()
  return page
}

try {
  browser = await chromium.launch({ args: ['--disable-webgl'] })
  const a = await member(0, code)
  const invite = await a.request.get(origin + '/api/communities/1/invite')
  assert.equal(invite.status(), 200)
  const b = await member(1, (await invite.json()).code)
  if (!process.argv.includes('--offline-only')) await exerciseReconnect(a, b, 1)
  if (!port) await exerciseOffline(a, b)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server?.close()
}
