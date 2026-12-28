// Force one browser timer tick between server-side invalidation and the logout response.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
const deleted = Promise.withResolvers(),
  release = Promise.withResolvers(),
  rejectFirst = Promise.withResolvers()
const faults = [],
  observed = []
server.prependListener('request', (req, res) => {
  const path = req.url.split('?')[0]
  if (path === '/api/logout') {
    const finish = res.end.bind(res)
    res.end = (...args) => {
      console.log('server session invalidated; pausing delivery of the response')
      deleted.resolve()
      release.promise.then(() => finish(...args))
      return res
    }
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
page.on('pageerror', (e) => faults.push(e.name))
page.on('response', (r) => {
  if (!r.url().startsWith(origin + '/api/')) return
  const summary = r.status() + ' ' + r.request().method() + ' ' + new URL(r.url()).pathname
  observed.push(summary)
  if (r.status() >= 400) faults.push(summary)
})
await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
try {
  const account = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'overlap-qa',
      password: creationCode(),
      avatar: 1,
      communityName: '本机测试',
      inviteCode: grant,
    },
  })
  assert.equal(account.status(), 200)
  await page.clock.install()
  const read = (name) => page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/' + name))
  const inbox = read('notifications')
  await page.goto(origin)
  await page.locator('.feed .card.empty').waitFor()
  await inbox
  const click = (name) => page.getByRole('button', { name, exact: true }).first().tap()

  // If a failed request never reached the server, the inbox timer and manual feed refresh must resume.
  const logout = origin + '/api/logout'
  await page.route(
    logout,
    async (route) => {
      await rejectFirst.promise
      await route.abort('failed')
    },
    { times: 1 },
  )
  // Put a notification check and a focus event inside the response delay without
  // crossing the client's 25 s timeout on the logout request itself.
  await page.clock.fastForward(12_000)
  await click('个人菜单')
  const started = page.waitForRequest(logout)
  observed.length = 0
  await click('退出登录')
  await started
  await page.clock.fastForward(19_000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(350)
  assert.deepEqual(observed, [])
  rejectFirst.resolve()
  await page.getByText('网络连接失败，请稍后重试', { exact: true }).waitFor()
  const resumed = read('notifications')
  await page.clock.fastForward(31_000)
  await resumed
  assert.deepEqual(observed, ['200 GET /api/communities/1/notifications'])
  const feed = read('posts')
  await click('刷新树洞')
  await feed
  assert.deepEqual(observed.sort(), [
    '200 GET /api/communities/1/notifications',
    '200 GET /api/communities/1/posts',
  ])
  console.log(
    'PASS no automatic reads while signing out, notification timer and manual refresh resume after failure',
  )

  // The real logout deletes the session before its response reaches this tab.
  await page.clock.fastForward(12_000)
  await click('个人菜单')
  await click('退出登录')
  await deleted.promise
  observed.length = 0
  await page.clock.fastForward(19_000)
  await page.waitForTimeout(650)
  release.resolve()
  await page.locator('.entry-login').waitFor()
  await page.waitForTimeout(500)
  console.log('after logout', observed)
  assert.deepEqual(faults, [])
  assert.deepEqual(observed, ['200 POST /api/logout'])
} finally {
  rejectFirst.resolve()
  release.resolve()
  await browser.close()
  server.close()
}
