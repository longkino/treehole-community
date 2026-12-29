// Real local requests, real sessions and sockets. Only the browser clock is accelerated.
import { chooseRoom, roomNumber, roomPicker } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'

const grants = Array.from({ length: 5 }, () => creationCode())
const server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const errors = []
const member = { username: 'local-room', password: creationCode() }
const link = (id, room) => '#play/' + id + '/party/' + room
const lobby = (id) => ['rooms', 'scores', 'notifications'].map((key) => id + '/' + key)
const calls = []
let page
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const invite = () => page.locator('.account-dialog').getByLabel('社区邀请码')
const follow = (hash) =>
  page.evaluate((value) => {
    location.hash = value
  }, hash)

async function api(context, path, data) {
  const response = await context.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
    maxRedirects: 0,
  })
  assert.equal(response.status(), 200)
  return response.json()
}
async function open(context, hash) {
  await page?.close()
  page = await context.newPage()
  page.on('pageerror', (err) => errors.push(err.name))
  page.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (pathname.startsWith('/api/'))
      calls.push(
        (r.method() === 'GET' ? '' : r.method() + ' ') + pathname.replace(/^\/api\/(?:communities\/)?/, ''),
      )
  })
  page.on('websocket', (ws) => calls.push('WS ' + new URL(ws.url()).pathname.replace('/api/communities/', '')))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.clock.install()
  await page.goto(origin + '/' + hash)
}
async function check(label, ...expected) {
  await page.waitForTimeout(150)
  assert.deepEqual(calls.splice(0).sort(), expected.sort(), label)
  assert.deepEqual(errors, [])
  console.log('PASS', label, expected.join(', ') || 'zero calls')
}
async function game(label, id, room, ...http) {
  await roomPicker(page, room).waitFor()
  await page.locator('.party-game').waitFor()
  await page.locator('.room-info .online').filter({ hasText: '1/6' }).waitFor()
  assert.equal(new URL(page.url()).hash, '')
  await check(label, ...http, 'WS ' + id + '/play/party/' + room)
}

try {
  const a = await browser.newContext()
  const b = await browser.newContext()
  const first = await api(a, 'register', { ...member, avatar: 1, inviteCode: grants[0], communityName: '山谷' })
  const alpha = first.communities[0].id
  const betaCode = await createInvitation(browser, origin, grants[3], '白帆')
  const beta = (await api(a, 'communities/join', { code: betaCode })).community.id
  const other = await api(b, 'register', {
    username: 'local-friend',
    password: creationCode(),
    avatar: 2,
    inviteCode: grants[1],
    communityName: '林间',
  })
  const gamma = other.communities[0].id
  const { code } = await api(b, 'communities/' + gamma + '/invite')
  const deltaCode = await createInvitation(browser, origin, grants[4], '飞鸟')
  const delta = (await api(b, 'communities/join', { code: deltaCode })).community.id
  const delayed = await api(b, 'communities/' + delta + '/invite')
  await b.close()

  await open(a, link(beta, 9))
  await game('member to second community', beta, 9, 'me')
  await chooseRoom(page, 12)
  await game('manual room change', beta, 12)
  await follow(link(beta, 9))
  await game('same share link after changing rooms', beta, 9)
  await follow(link(alpha, 5))
  await game('new link to first community', alpha, 5)
  await click('关闭')
  await page.locator('.game-dialog').waitFor({ state: 'detached' })
  await check('close resumes target lobby once', ...lobby(alpha))

  await open(a, link(gamma, 9))
  await invite().waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1500))
  await check('nonmember opening share', 'me')
  for (let i = 0; i < 18; i++) {
    await page.clock.fastForward(10_000)
    await page.waitForTimeout(40)
  }
  await check('three minutes waiting for invite')
  await page.clock.resume()
  await invite().fill('unsubmitted')
  await follow(link(gamma, 1))
  await page.locator('.account-dialog input:placeholder-shown').first().waitFor()
  assert.ok((await invite().inputValue()) === '')
  await page.goBack()
  await invite().waitFor()
  assert.equal(new URL(page.url()).hash, link(gamma, 9))
  await check('switch room and go back before joining')

  // An earlier join can finish after following a different invitation. Neither
  // membership should be lost, and only the newest destination should open.
  const previous = await invite().elementHandle()
  await follow(link(delta, 6))
  await previous.waitForElementState('hidden')
  const held = Promise.withResolvers()
  const resume = Promise.withResolvers()
  await page.route(
    origin + '/api/communities/join',
    async (route) => {
      const response = await route.fetch()
      held.resolve()
      await resume.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await invite().fill(delayed.code)
  const submitting = page.waitForRequest(origin + '/api/communities/join')
  await page.locator('.account-dialog .primary').click()
  await submitting
  await held.promise
  await page.goBack()
  await invite().waitFor()
  await check('Back while first join is delayed', 'POST join')
  await invite().fill(code)
  await page.locator('.account-dialog .primary').click()
  await game('join and immediately play', gamma, 9, 'POST join')
  const finished = page.waitForResponse(origin + '/api/communities/join')
  resume.resolve()
  await finished
  await check('late join response leaves current game connected')
  assert.equal(await roomNumber(page), '9')
  await click('关闭')
  await check('joined community lobby', ...lobby(gamma))
  await follow(link(delta, 6))
  await game('earlier membership also retained', delta, 6)
  await follow(link(beta, 7))
  await game('follow from lobby', beta, 7)
  await page.goBack()
  await page.locator('.game-dialog').waitFor({ state: 'detached', timeout: 5000 })
  await check('Back resumes lobby', ...lobby(beta))

  await open(a, link(alpha, 13))
  await page.locator('.feed').waitFor()
  await follow('#play/0/party/1')
  await follow('#play/1/unknown/1')
  await follow('#play/9999999999999999/party/1')
  await check(
    'invalid links use ordinary home',
    'me',
    beta + '/posts',
    beta + '/notifications',
    'WS ' + beta + '/live',
  )
  assert.equal(new URL(page.url()).hash, '')
  assert.equal(await page.locator('.modal[data-open]').count(), 0)

  const guest = await browser.newContext()
  await open(guest, link(alpha, 2))
  await page.locator('.entry-login').waitFor()
  await check('visitor waits at invite gate', 'me')
  await click('已有账号，去登录')
  await page.locator('input[autocomplete=username]').fill(member.username)
  await page.locator('input[autocomplete=current-password]').fill(member.password)
  await click('登录')
  await game('existing member login', alpha, 2, 'POST login')

  const founder = await browser.newContext()
  await open(founder, link(alpha, 2))
  await page.getByLabel('邀请码', { exact: true }).fill(grants[2])
  await click('验证邀请码')
  await page.getByPlaceholder('给你的社区起个名字', { exact: false }).fill('月亮河')
  await page.locator('input[autocomplete=username]').fill('local-founder')
  await page.locator('input[autocomplete=new-password]').fill(creationCode())
  await click('注册并创建社区')
  await page.getByLabel('当前邀请码', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).hash, '')
  assert.ok(!calls.some((path) => path.startsWith('WS ') || path.startsWith(alpha + '/')))
  assert.deepEqual(errors, [])
  console.log('PASS first invitation takes precedence over the room link')
} finally {
  await browser.close()
  server.close()
}
