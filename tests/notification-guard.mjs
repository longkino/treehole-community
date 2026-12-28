// One local account and synthetic notification responses. No real notifications are modified.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  viewport: { width: 375, height: 740 },
  hasTouch: true,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(20000)
const calls = []
const busy = Promise.withResolvers()
let holding = true,
  limited = true
const item = {
  id: 15,
  alias: 17,
  avatar: 3,
  kind: 'join',
  postId: null,
  commentId: null,
  preview: '',
  createdAt: Date.now(),
  read: false,
}
await p.route('**/*', async (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  if (url.pathname.endsWith('/notifications/read')) {
    calls.push('POST')
    if (limited)
      return r.fulfill({
        status: 429,
        headers: { 'Retry-After': '60' },
        json: { error: '操作太快了，请稍后再试' },
      })
    return r.fulfill({ json: { unread: 0, items: [{ ...item, read: true }] } })
  }
  if (url.pathname.endsWith('/notifications')) {
    const mode = url.searchParams.has('badge') ? 'badge' : url.searchParams.has('unread') ? 'filter' : 'list'
    calls.push(mode)
    if (mode === 'filter' && holding) await busy.promise
    return r.fulfill({ json: mode === 'badge' ? { unread: 3 } : { unread: 3, items: [item] } })
  }
  return r.continue()
})
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const count = (mode) => calls.filter((c) => c === mode).length
const wait = () => p.waitForTimeout(180)
try {
  const registered = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: { username: '青竹', password: creationCode(), avatar: 2, inviteCode: code, communityName: '雨天' },
  })
  assert.equal(registered.status(), 200)
  await p.clock.install()
  await p.goto(origin)
  await p.locator('.notifications-count').waitFor()
  await p.clock.pauseAt(new Date((await p.evaluate(() => Date.now())) + 1200))
  await button('通知').tap()
  const filter = p.locator('.inbox-filter')
  await filter.waitFor()
  for (let i = 0; i < 3; i++) await filter.tap()
  await wait()
  const filters = count('filter')
  holding = false
  busy.resolve()
  await button('返回最近通知').waitFor()
  console.log('Three taps while the filter response was pending', filters, 'GET requests')
  await button('全部已读').tap()
  await p.locator('.toast').first().waitFor()
  await p.clock.fastForward(500)
  await button('全部已读').tap()
  await wait()
  const early = count('POST')
  console.log('Two taps 500 ms apart after Retry-After 60', early, 'POST requests')
  await button('通知').tap()
  await button('通知').tap()
  await p.locator('.notification-item.unread').first().waitFor()
  await p.locator('.notification-item.unread').first().tap()
  await wait()
  const reopened = count('POST')
  console.log('After reopening and tapping one unread item', reopened, 'POST requests')
  await p.clock.fastForward(59500)
  await wait()
  const auto = count('POST')
  limited = false
  await button('全部已读').tap()
  await p.locator('.notifications-count').waitFor({ state: 'hidden' })
  console.log('Until manual retry', auto, 'POST requests, total after manual retry', count('POST'))
  assert.deepEqual([filters, early, reopened, auto, count('POST')], [1, 1, 1, 1, 2])
} finally {
  busy.resolve()
  await browser.close()
  server.close()
}
