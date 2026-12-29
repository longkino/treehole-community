// Run after a local build. Both tabs share cookies. All accounts and posts
// live in an isolated in-memory database and the requests stay on loopback.
import { roomNumber } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grants = [creationCode(), creationCode()]
const server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const context = await browser.newContext({
  locale: 'zh-CN',
  viewport: { width: 375, height: 760 },
  isMobile: true,
  hasTouch: true,
})
await context.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
const old = await context.newPage()
const peer = await context.newPage()
const errors = [],
  requests = []
let documents = 0
for (const p of [old, peer]) p.on('pageerror', (e) => errors.push(e.name))
old.on('request', (r) => {
  if (r.resourceType() === 'document') documents++
  const { pathname } = new URL(r.url())
  if (pathname.startsWith('/api/')) requests.push(r.method() + ' ' + pathname)
})
old.on('websocket', (ws) => requests.push('WS ' + new URL(ws.url()).pathname))

const me = origin + '/api/me'
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const tap = (p, name) => button(p, name).tap()
const retry = button(old, '重新确认登录状态')
const second = { username: 'retry-second', password: creationCode() }
const firstText = '第一处社区的杉树',
  secondText = '第二处社区的溪水'
const noPrivateUI = async () => {
  assert.equal(await old.locator('.feed,.code-field,.game-dialog,.notifications-count').count(), 0)
}
async function post(actor, path, data) {
  const r = await actor.request.post(origin + '/api/' + path, { headers: { origin }, data, maxRedirects: 0 })
  assert.equal(r.status(), 200, path)
  return r.json()
}
async function seed(actor, account, index, content) {
  const profile = await post(actor, 'register', {
    ...account,
    inviteCode: grants[index],
    avatar: 3,
    communityName: ['林间', '溪畔'][index],
  })
  const community = profile.communities[0]
  await post(actor, 'communities/' + community.id + '/posts', { category: '日常', content })
  return community
}
async function failOnce() {
  await old.route(me, (route) => route.abort('internetdisconnected'), { times: 1 })
}
async function check(...expected) {
  await old.waitForTimeout(320)
  assert.deepEqual(requests.splice(0).sort(), expected.sort())
  assert.deepEqual(errors, [])
}
async function failed() {
  await retry.waitFor()
  await old.getByText('暂时无法连接服务器', { exact: false }).waitFor()
  await noPrivateUI()
  await check('GET /api/me')
}
async function logout() {
  await tap(peer, '个人菜单')
  await tap(peer, '退出登录')
  await peer.locator('.entry-login').waitFor()
  await old.locator('.entry-login').waitFor()
}
try {
  const alpha = await seed(context, { username: 'retry-first', password: creationCode() }, 0, firstText)
  const isolated = await browser.newContext()
  const beta = await seed(isolated, second, 1, secondText)
  await isolated.close()

  // A failed profile check must not consume the room link.
  await failOnce()
  const room = '#play/' + alpha.id + '/party/4'
  await old.goto(origin + '/' + room)
  await failed()
  assert.equal(new URL(old.url()).hash, room)
  await retry.tap()
  await old.locator('.game-dialog .party-game').waitFor()
  assert.equal(await roomNumber(old), '4')
  assert.ok((await old.locator('.team .self').getAttribute('data-hint')).endsWith('#' + alpha.alias + ' (我)'))
  await check('GET /api/me', 'WS /api/communities/' + alpha.id + '/play/party/4')
  assert.equal(documents, 1)
  console.log('PASS retry restores the intended room with one profile check and one socket')

  await tap(old, '关闭')
  await tap(old, '切换社区')
  await tap(old, '管理邀请码')
  await old.getByLabel('当前邀请码').waitFor()
  await peer.goto(origin)
  await peer.getByText(firstText, { exact: true }).waitFor()
  await old.waitForTimeout(250)
  requests.length = 0
  await logout()
  await noPrivateUI()
  await check()
  await failOnce()
  await tap(peer, '已有账号，去登录')
  await peer.locator('[autocomplete=username]').fill(second.username)
  await peer.locator('[autocomplete=current-password]').fill(second.password)
  await tap(peer, '登录')
  await peer.getByText(secondText, { exact: true }).waitFor()
  await failed()
  await retry.tap()
  await old.getByText(secondText, { exact: true }).waitFor()
  assert.equal(await old.getByText(firstText, { exact: true }).count(), 0)
  assert.equal(await old.locator('.code-field').count(), 0)
  await tap(old, '个人菜单')
  assert.ok((await old.locator('.profile').innerText()).includes('#' + beta.alias))
  await check(
    'GET /api/me',
    'GET /api/communities/' + beta.id + '/notifications',
    'GET /api/communities/' + beta.id + '/posts',
    'WS /api/communities/' + beta.id + '/live',
  )
  assert.equal(documents, 1)
  console.log('PASS peer login with one failed profile request restores only the new identity and feed')

  // A new login is not a grant to enter the previous account's community.
  await failOnce()
  await old.goto(origin + '/?shared=1' + room)
  await failed()
  await retry.tap()
  await old.locator('.account-dialog').getByLabel('社区邀请码').waitFor()
  await noPrivateUI()
  await check('GET /api/me')
  assert.equal(documents, 2)
  await logout()
  await retry.tap()
  await retry.waitFor({ state: 'detached' })
  await old.locator('.entry-login').waitFor()
  await noPrivateUI()
  await check('GET /api/me')
  assert.equal(documents, 2)
  console.log('PASS retry cannot reveal a different community or reopen a signed-out session')
} finally {
  await browser.close()
  server.close()
}
