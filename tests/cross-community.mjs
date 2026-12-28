import { firstFlight, fly } from './party-actions.mjs'
// Two isolated browser sessions, in-memory DB. Run after building the web client.
import { chooseRoom, roomNumber } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { INVALID_CODE } from '../src/invite.js'

const grants = [creationCode(), creationCode()]
const server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const errors = []
const names = ['林间茶座', '山谷邮局']
const usernames = ['loginOnlyTraveller', 'loginOnlyFriend']
const passwords = [creationCode(), creationCode()]
const notes = ['林间青苔', '山谷石桥']
const posts = ['林间小路', '山谷来信']
const comments = ['林间回声', '山谷回声']
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first()
const click = (scope, name) => button(scope, name).click()
const card = (p, text) => p.locator('.feed .post').filter({ hasText: text })
const inCommunity = (p, index) =>
  p.locator('.communities .menu-toggle').getByText(names[index], { exact: true }).waitFor()
const room = (p, count) =>
  p
    .locator('.room-info .online')
    .filter({ hasText: count + '/6' })
    .waitFor()
const joinDialog = (p) => p.locator('.account-dialog[data-open]')
const inviteInput = (p) => p.getByLabel('当前邀请码', { exact: true })
async function profile(p) {
  const response = await p.request.get(origin + '/api/me', { maxRedirects: 0 })
  assert.equal(response.status(), 200)
  return response.json()
}
async function anonymous(scope) {
  const exposed = await scope.evaluate((el) =>
    [el.innerText, ...Array.from(el.querySelectorAll('[data-hint]'), (item) => item.dataset.hint)].join(' '),
  )
  for (const name of usernames) assert.ok(!exposed.includes(name), 'Login name visible to another member')
}
async function register(index) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    isMobile: !index,
    hasTouch: !index,
    viewport: index ? { width: 1280, height: 820 } : { width: 360, height: 740 },
  })
  p.setDefaultTimeout(30000)
  await p.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  p.on('pageerror', (err) => errors.push(err.name))
  p.on('response', (r) => {
    if (r.status() === 404 && new URL(r.url()).pathname.startsWith('/assets/'))
      console.warn('Missing client asset during build', new URL(r.url()).pathname)
  })
  await p.goto(origin)
  await p.getByLabel('邀请码', { exact: true }).fill(grants[index])
  await click(p, '验证邀请码')
  await p.getByPlaceholder('给你的社区起个名字', { exact: false }).fill(names[index])
  await click(p, index ? '青蛙' : '狐狸')
  await p.locator('input[autocomplete=username]').fill(usernames[index])
  await p.locator('input[autocomplete=new-password]').fill(passwords[index])
  await click(p, '注册并创建社区')
  const invite = await inviteInput(p).inputValue()
  await click(p, '关闭')
  await inCommunity(p, index)
  return { p, invite, group: (await profile(p)).communities[0] }
}
async function relogin(p) {
  await click(p, '个人菜单')
  await click(p, '退出登录')
  await click(p, '已有账号，去登录')
  await p.locator('input[autocomplete=username]').fill(usernames[0])
  await p.locator('input[autocomplete=current-password]').fill(passwords[0])
  await click(joinDialog(p), '登录')
  await p.locator('.feed').waitFor()
}
async function switchTo(p, index) {
  await click(p, '切换社区')
  await click(p, names[index])
  await inCommunity(p, index)
}
async function submitCode(p, code) {
  await joinDialog(p).getByLabel('社区邀请码').fill(code)
  await joinDialog(p).locator('.primary').click()
}
async function rotate(p) {
  await click(p, '切换社区')
  await click(p, '管理邀请码')
  const old = await inviteInput(p).inputValue()
  await click(p, '立即更换邀请码')
  await click(p, '确定更换')
  await button(p, '立即更换邀请码').waitFor()
  const current = await inviteInput(p).inputValue()
  assert.ok(current && old !== current, 'Manual rotation did not change the code')
  await click(p, '关闭')
  return current
}
async function publish(p, text) {
  await click(p, '写树洞')
  await p.getByLabel('树洞正文').fill(text)
  await click(p, '匿名发布')
  await card(p, text).waitFor()
}
async function interact(a, b, index) {
  await click(a, '树洞广场')
  await click(card(a, notes[index]), '收藏')
  await button(card(a, notes[index]), '取消收藏').waitFor()
  await publish(a, posts[index])
  await click(b, '树洞广场')
  await click(card(b, posts[index]), '查看评论')
  await b.locator('.conversation[aria-busy="false"]').waitFor()
  await b.getByLabel('评论', { exact: true }).fill(comments[index])
  await click(b, '发送')
  await b.locator('.reply').filter({ hasText: comments[index] }).waitFor()
  await anonymous(b.locator('.detail-dialog'))
  await click(b, '关闭')
}
async function verifyCommunity(p, index, owner, friend, unread) {
  await inCommunity(p, index)
  await card(p, posts[index]).waitFor()
  const expected = (member) => '社区匿名编号 #' + member.alias
  for (const [text, member] of [
    [posts[index], owner],
    [notes[index], friend],
  ]) {
    assert.equal(await card(p, text).locator('.writer-name').getAttribute('data-hint'), expected(member))
  }
  assert.equal(await p.locator('.feed .post').count(), 2)
  await anonymous(p.locator('.feed'))
  await click(p, '我的收藏')
  await button(card(p, notes[index]), '取消收藏').waitFor()
  assert.equal(await p.locator('.feed .post').count(), 1)
  await click(p, '通知')
  const item = p.locator('.notification-item').filter({ hasText: comments[index] })
  await item.waitFor()
  assert.equal(await item.locator('b').getAttribute('data-hint'), expected(friend))
  assert.equal(await item.locator('.notification-dot').count(), Number(unread))
  assert.equal(
    await p
      .locator('.notification-item')
      .filter({ hasText: comments[1 - index] })
      .count(),
    0,
  )
  await anonymous(p.locator('.notifications-panel'))
  await item.click()
  const detail = p.locator('.detail-dialog')
  await detail.getByText(posts[index], { exact: true }).waitFor()
  await detail.getByText(comments[index], { exact: true }).waitFor()
  assert.equal(await detail.locator('.reply .writer-name').getAttribute('data-hint'), expected(friend))
  await anonymous(detail)
  await click(p, '关闭')
}
try {
  const [first, second] = await Promise.all([register(0), register(1)])
  const a = first.p,
    b = second.p
  const beta = second.group.id
  await publish(b, notes[1])
  await click(b, '切换社区')
  await click(b, '加入社区')
  await submitCode(b, first.invite)
  await inCommunity(b, 0)
  await publish(b, notes[0])
  await relogin(a)
  await inCommunity(a, 0)
  const before = await profile(a)
  assert.deepEqual(
    before.communities.map((c) => c.id),
    [first.group.id],
  )
  await interact(a, b, 0)
  await switchTo(b, 1)
  await click(b, '摸鱼游戏')
  await b.locator('.game-library .row-party').click()
  await chooseRoom(b, 9)
  await room(b, 1)
  await b.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  await b.bringToFront()
  await click(b, '复制房间链接')
  await button(b, '已复制').waitFor()
  const link = await b.evaluate(() => navigator.clipboard.readText())
  assert.ok(link === origin + '/#play/' + beta + '/party/9', 'Unexpected shared room URL')
  const requests = [],
    sockets = []
  a.on('websocket', (ws) => sockets.push(new URL(ws.url()).pathname))
  a.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.startsWith('/api/communities/' + beta + '/')) requests.push(path)
  })
  await a.goto(link)
  await joinDialog(a).waitFor()
  assert.equal(await a.locator('.game-dialog').count(), 0)
  const session = await a.context().newCDPSession(a)
  const tree = await session.send('Accessibility.getFullAXTree')
  const accessible = tree.nodes.some((node) => !node.ignored && /房间所属/.test(node.name?.value))
  await session.detach()
  assert.equal(accessible, true, 'Room invitation guidance must be readable inside the join dialog')
  await click(b, '关闭')
  const fresh = await rotate(b)
  await b.goto(link)
  await room(b, 1)
  await submitCode(a, second.invite)
  await joinDialog(a).getByText(INVALID_CODE).waitFor()
  assert.equal(a.url(), link)
  assert.equal((await profile(a)).communities.length, 1)
  assert.deepEqual(requests, [])
  assert.deepEqual(sockets, [])
  assert.equal(await a.locator('.game-dialog').count(), 0)
  console.log(
    'PASS logged-in member followed a room link, rotated old code rejected before any target content or game connection',
  )
  await submitCode(a, fresh)
  await Promise.all([room(a, 2), room(b, 2)])
  assert.deepEqual(sockets, ['/api/communities/' + beta + '/play/party/9'])
  assert.equal(new URL(a.url()).hash, '')
  const after = await profile(a)
  assert.equal(after.user.username, before.user.username)
  assert.equal(after.communities.length, 2)
  const friends = (await profile(b)).communities
  const members = [first.group, second.group].map(({ id }) =>
    [after.communities, friends].map((groups) => groups.find((g) => g.id === id)),
  )
  for (const [index, page] of [a, b].entries()) {
    await inCommunity(page, 1)
    assert.equal(await roomNumber(page), '9')
    const me = await page.locator('.team .self').getAttribute('data-hint')
    assert.ok(me.endsWith('#' + members[1][index].alias + ' (我)'))
    await anonymous(page.locator('.game-dialog'))
  }
  await firstFlight(a, b)
  await fly(b, a)
  console.log('PASS two players joined the correct party room and flew in turn')
  await Promise.all([a, b].map((p) => click(p, '关闭')))
  await interact(a, b, 1)
  await switchTo(a, 0)
  await verifyCommunity(a, 0, ...members[0], true)
  await switchTo(a, 1)
  await verifyCommunity(a, 1, ...members[1], true)
  console.log(
    'PASS community-specific posts, bookmarks, comment notifications, links to details and anonymous IDs',
  )
  await rotate(b)
  await relogin(a)
  await verifyCommunity(a, 1, ...members[1], false)
  await switchTo(a, 0)
  await verifyCommunity(a, 0, ...members[0], false)
  assert.deepEqual(errors, [])
  console.log(
    'PASS another invitation rotation and sign-in preserved both memberships, read states and bookmarks',
  )
} finally {
  await browser.close()
  server.close()
}
