// Loopback only. A simulated 429 should keep a guest at the gate while
// preserving the intended room. Do not replay either a profile or an invite.
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { creationCode } from './invite-fixtures.mjs'
import { createLocalServer } from '../server/local.js'

const server = createLocalServer({ dbPath: ':memory:', creationCodes: [creationCode()] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  viewport: { width: 320, height: 640 },
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
})
const counts = { me: 0, verify: 0, other: 0 }
let limited = true
p.setDefaultTimeout(20000)
const gate = p.locator('.entry-login')
const retry = p.locator('.entry-content .text-action')
const submit = p.locator('.entry-content .button.primary')
const input = p.getByLabel('邀请码', { exact: true })
const hash = '#play/1/party/9'
const tick = async (ms) => {
  await p.clock.fastForward(ms)
  await p.waitForTimeout(180)
}
try {
  await p.clock.install()
  await p.clock.pauseAt(new Date(Date.now() + 35000))
  await p.route('**/*', (r) => {
    const { origin: host, pathname } = new URL(r.request().url())
    if (host !== origin) return r.abort()
    if (!pathname.startsWith('/api/')) return r.continue()
    const verify = pathname === '/api/invites/check'
    if (verify) counts.verify++
    else if (pathname === '/api/me') counts.me++
    else counts.other++
    if (!verify && !limited) return r.continue()
    return r.fulfill({
      status: 429,
      headers: { 'Retry-After': verify ? '45' : '20' },
      json: { error: '操作太快了，请稍后再试' },
    })
  })
  await p.goto(origin + '/' + hash)
  await gate.waitFor()
  assert.equal(await p.locator('.feed,.game-dialog').count(), 0)
  for (let i = 0; i < 3; i++) {
    await retry.evaluate((el) => el.click())
    await gate.waitFor()
    await tick(1000)
  }
  const extra = counts.me - 1
  console.log('Additional profile reads after a 429', extra)
  await input.fill(creationCode())
  await submit.tap()
  await p.locator('.entry .error').waitFor()
  await tick(18500)
  const before = counts.me
  limited = false
  await retry.tap()
  await gate.waitFor()
  assert.equal(new URL(p.url()).hash, hash)
  await input.fill(creationCode())
  await submit.evaluate((el) => el.click())
  await tick(1000)
  console.log('Additional invite checks after profile refresh', counts.verify - 1)
  assert.equal(extra, 0)
  assert.equal(before, 1)
  assert.deepEqual(counts, { me: 2, verify: 1, other: 0 })
  await tick(47000)
  assert.ok(await submit.isEnabled())
  assert.deepEqual(counts, { me: 2, verify: 1, other: 0 })
  console.log('PASS deadlines, room intent, independent manual retry and no automatic submission')
} finally {
  await browser.close()
  server.close()
}
