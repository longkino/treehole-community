// One local Chromium page. Clock, responses and login changes stay in this process.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
const grant = creationCode()
const extraGrant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  viewport: { width: 375, height: 740 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(20000)
const calls = []
let limited = true,
  interrupt = false,
  testRead = false,
  writes = 0
const release = Promise.withResolvers()
const throttle = (r) =>
  r.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: '请稍后再试' } })
await p.route('**/*', async (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== origin) return r.abort()
  if (url.pathname.endsWith('/notifications/read')) {
    writes++
    return throttle(r)
  }
  const match = url.pathname.match(/^\/api\/communities\/(\d+)\/(notifications|scores|rooms)$/)
  if (!match) return r.continue()
  const [, id, kind] = match
  calls.push(id + '/' + kind)
  if (id === '1' && limited) return throttle(r)
  if (testRead && id === '1' && kind === 'notifications' && !url.searchParams.has('badge')) {
    const item = {
      id: 2,
      alias: 3,
      avatar: 0,
      kind: 'join',
      postId: null,
      commentId: null,
      preview: '',
      createdAt: Date.now(),
      read: false,
    }
    return r.fulfill({ json: { unread: 1, items: [item] } })
  }
  if (interrupt) {
    await release.promise
    return r.abort('internetdisconnected')
  }
  return r.continue()
})
const wait = () => p.waitForTimeout(220)
const click = async (name) => {
  await p.getByRole('button', { name, exact: true }).first().click()
  await wait()
}
const step = async (ms) => {
  await p.clock.fastForward(ms)
  await wait()
}
const visible = async (value) => {
  await p.evaluate((show) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: !show })
    document.dispatchEvent(new Event('visibilitychange'))
    if (show) window.dispatchEvent(new Event('focus'))
  }, value)
  await wait()
}
async function group(name) {
  await click('切换社区')
  await click(name)
  await p.locator('.feed').waitFor()
  await click('摸鱼游戏')
  await p.locator('.game-library').waitFor()
}
async function api(path, data) {
  const res = await p.request.fetch(origin + '/api/' + path, {
    headers: { origin },
    method: data ? 'POST' : 'GET',
    data,
  })
  assert.equal(res.status(), 200)
  return res.json()
}
function check(label, ...expected) {
  const log = calls.splice(0).sort()
  assert.deepEqual(log, expected.sort(), label)
  console.log('PASS', label, log.join(', ') || 'zero')
}
const lobby = (id) => ['notifications', 'scores', 'rooms'].map((name) => id + '/' + name)
const updates = ['1/rooms', '1/notifications']
try {
  await api('register', {
    username: '林风',
    password: creationCode(),
    avatar: 1,
    inviteCode: grant,
    communityName: '松林',
  })
  const invite = await api('communities/1/invite')
  await api('communities/join', { code: await createInvitation(browser, origin, extraGrant, '小溪') })
  await p.clock.install()
  await p.goto(origin + '/#play/1/party/3')
  await p.locator('.party-game').waitFor()
  await p.clock.pauseAt(new Date((await p.evaluate(() => Date.now())) + 1200))
  await click('关闭')
  await p.locator('.game-library').waitFor()
  check('first 429', ...lobby(1))
  await group('小溪')
  check('independent second membership', ...lobby(2))
  await group('松林')
  await click('通知')
  const retry = p.locator('.notifications-error button')
  assert.ok(await retry.isDisabled())
  assert.equal(await retry.innerText(), '60 秒后重试')
  await click('通知')
  check('first membership still cooling down')
  await p.context().setOffline(true)
  await step(59000)
  await p.context().setOffline(false)
  await wait()
  check('online before server deadline')
  limited = false
  // Poll deadlines start after the response. Finish these three real
  // requests before advancing the browser clock by another 3.15 seconds.
  const resumed = ['rooms', 'scores', 'notifications'].map((endpoint) =>
    p.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/communities/1/' + endpoint && response.ok(),
    ),
  )
  await step(1000)
  for (const response of await Promise.all(resumed)) assert.equal(await response.finished(), null)
  await wait()
  check('deadline reached once', ...lobby(1))
  for (let i = 0; i < 3; i++) {
    await step(3150)
    await visible(false)
    await step(50)
    await visible(true)
  }
  check('three 50ms switches with recent data')
  await visible(false)
  await step(500)
  await visible(true)
  check('brief switch across the ten-second deadline', '1/rooms')
  await visible(false)
  await step(4500)
  await visible(true)
  check('longer absence refreshes on return', ...updates)
  await visible(false)
  await step(12000)
  interrupt = true
  await visible(true)
  check('two reads in flight', ...updates)
  await p.context().setOffline(true)
  await wait()
  interrupt = false
  release.resolve()
  await wait()
  await step(1000)
  await p.context().setOffline(false)
  await wait()
  check('online immediately after an interrupted request', ...updates)

  testRead = true
  async function mark() {
    await click('通知')
    await p.locator('.notification-item.unread').waitFor()
    await click('全部已读')
    await click('通知')
  }
  await mark()
  assert.equal(writes, 1)
  await group('小溪')
  await group('松林')
  await mark()
  assert.equal(writes, 1)
  console.log('PASS read cooldown survives a community round trip, GET still available')
  calls.length = 0
  limited = true
  await visible(false)
  await step(5000)
  await visible(true)
  check('old login receives another limit', ...updates)
  limited = false
  await p.context().clearCookies()
  await api('register', { username: '清泉', avatar: 2, password: creationCode(), inviteCode: invite.code })
  await p.evaluate(() =>
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'treehole-session', newValue: 'in:' + Date.now() }),
    ),
  )
  await p.locator('.feed').waitFor()
  await click('摸鱼游戏')
  check('new account in same community inherits no limit', ...lobby(1))
  await mark()
  assert.equal(writes, 2)
  console.log('PASS new login can mark read in the same community')
} finally {
  release.resolve()
  await browser.close()
  server.close()
}
