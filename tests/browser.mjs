import { roomNumber } from './room-picker.mjs'
import { checkCustom } from './custom-controls.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createLocalServer } from '../server/local.js'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'

const newCode = () => randomBytes(32).toString('base64url')
const creationCodes = [newCode(), newCode(), newCode()]
const server = createLocalServer({ dbPath: ':memory:', creationCodes })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--no-sandbox'] })
const errors = []
async function visit(width, height, hash = '') {
  const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN' })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => {
    errors.push(e.name)
  })
  page.on('dialog', async (dialog) => {
    errors.push(dialog.type())
    await dialog.dismiss()
  })
  const privateRequests = []
  const track = (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/communities/')) privateRequests.push(request.method())
  }
  page.on('request', track)
  // Delay the initial membership lookup so even a transient render of the feed is caught.
  const pending = Promise.withResolvers()
  await page.route(
    '**/api/me',
    async (route) => {
      await pending.promise
      await route.continue()
    },
    { times: 1 },
  )
  const requested = page.waitForRequest(url + '/api/me')
  await page.goto(url + '/' + hash)
  await requested
  try {
    await noCommunity(page)
  } finally {
    pending.resolve()
  }
  await guest(page)
  page.off('request', track)
  assert.deepEqual(privateRequests, [])
  return page
}
const btn = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = async (p, name) => {
  const control = btn(p, name)
  await control.waitFor()
  await checkCustom(p)
  await control.click()
}
const codeField = (p) => p.locator('.entry').getByLabel('邀请码', { exact: true })
const login = '已有账号，去登录'
async function noCommunity(p) {
  assert.equal(
    await p
      .locator(
        '.feed, .post, .reply, .game-row, .game-library, .game-dialog, .community-info, .notifications-panel',
      )
      .count(),
    0,
  )
  for (const name of ['切换社区', '树洞广场', '写树洞', '摸鱼游戏', '创建新社区', '登录联机'])
    assert.equal(await btn(p, name).count(), 0, name)
}
async function guest(p) {
  await codeField(p).waitFor()
  await btn(p, login).waitFor()
  await p.locator('.modal').waitFor({ state: 'detached' })
  await noCommunity(p)
}
async function verify(p, code) {
  await codeField(p).fill(code)
  await click(p, '验证邀请码')
}
async function reject(p, code) {
  await verify(p, code)
  await p.getByRole('alert').first().waitFor()
  await guest(p)
}
const screenshots = process.env.SHOTS
async function shot(p, name) {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(240)
  assert.equal(await p.evaluate(() => document.body.scrollWidth <= innerWidth), true, name + ' 页面横向滚动')
  if (screenshots) {
    await mkdir(screenshots, { recursive: true })
    await p.screenshot({
      path: screenshots + '/' + name + '.png',
      mask: [
        p.locator(
          '.code-field, .entry input:not(:placeholder-shown), [autocomplete="new-password"], [autocomplete="current-password"]',
        ),
      ],
      maskColor: '#f0ebe4',
    })
  }
}
async function register(p, username, code, communityName) {
  await verify(p, code)
  await p.locator('.account-dialog').waitFor()
  await noCommunity(p)
  if (communityName) await p.getByPlaceholder('给你的社区起个名字', { exact: false }).fill(communityName)
  else assert.equal(await p.getByPlaceholder('给你的社区起个名字', { exact: false }).count(), 0)
  await click(p, communityName ? '小鸭' : '青蛙')
  await p.getByPlaceholder('设置用户名', { exact: false }).fill(username)
  await p.getByPlaceholder('设置 8 至 128 位密码').fill('some pass123')
  await shot(p, 'register-' + (communityName ? 'owner' : 'member'))
  await click(p, communityName ? '注册并创建社区' : '注册并加入社区')
  await p.locator('.account-dialog').waitFor({ state: 'detached' })
}
async function publish(p, content) {
  await click(p, '写树洞')
  await p.getByLabel('树洞正文').fill(content)
  await click(p, '# 分享')
  await click(p, '匿名发布')
  await p.locator('.post .content').filter({ hasText: content }).first().waitFor()
}
async function openJoin(p) {
  await click(p, '切换社区')
  await btn(p, '加入社区').waitFor()
  assert.equal(await btn(p, '创建社区').count(), 0)
  await click(p, '加入社区')
  await p.locator('.account-dialog').waitFor()
  assert.equal(await btn(p, '创建新社区').count(), 0)
  assert.equal(await p.getByPlaceholder(/给你的社区起个名字/).count(), 0)
  return p.getByPlaceholder('粘贴朋友发给你的邀请码')
}
async function copyAsMember(p, expected) {
  await p.bringToFront()
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await p.evaluate(() => navigator.clipboard.writeText(''))
  await click(p, '切换社区')
  const choices = p.locator('.communities .popover')
  await choices.waitFor()
  assert.equal(await btn(choices, '管理邀请码').count(), 0)
  assert.equal(await btn(choices, '创建社区').count(), 0)
  await btn(choices, '邀请朋友').click()
  await p.getByLabel('当前邀请码').waitFor()
  assert.equal(await btn(p, '立即更换邀请码').count(), 0)
  await click(p, '复制邀请码')
  await btn(p, '已复制').waitFor()
  const shared = await p.evaluate(() => navigator.clipboard.readText())
  assert.ok(shared === expected)
  await click(p, '关闭')
  return shared
}
let a, b
try {
  a = await visit(1440, 990)
  b = await visit(390, 844)
  await Promise.all([shot(a, 'entry'), shot(b, 'entry-phone')])
  for (const width of [320, 768, 820, 920, 1024, 1280]) {
    await a.setViewportSize({ width, height: 850 })
    await shot(a, 'entry-' + width)
  }
  await reject(a, newCode())
  await click(b, login)
  await b.getByPlaceholder('输入用户名').waitFor()
  await noCommunity(b)
  await click(b, '关闭')
  await guest(b)
  await verify(a, creationCodes[0])
  await a.locator('.account-dialog').waitFor()
  await noCommunity(a)
  await click(a, '关闭')
  await guest(a)
  console.log('✓ Entry remains private on slow startup, an invalid invite and cancelling either dialog.')
  await register(a, 'quietUser', creationCodes[0], '橘子海')
  const code = await a.getByLabel('当前邀请码').inputValue()
  assert.equal(code.length, 43)
  await a.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await a.bringToFront()
  await click(a, '复制邀请码')
  await btn(a, '已复制').waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), code)
  await shot(a, 'invite')
  await click(a, '关闭')
  await publish(a, '今天读到一本喜欢的书。')
  await publish(a, '<img src=x> https://example.org/image.png')
  assert.equal(await a.locator('.post img').count(), 0)
  assert.equal(await a.locator('.post a').first().getAttribute('href'), 'https://example.org/image.png')
  await shot(a, 'owner')
  console.log('✓ account, invite, preset avatar, plain text post and link')
  await reject(b, creationCodes[0])
  await click(a, '提问')
  await a.getByText('这个分类还没有树洞', { exact: true }).waitFor()
  assert.equal(await a.locator('.post').count(), 0)
  await click(a, '分享')
  await a.locator('.post').nth(1).waitFor()
  await click(a, '排序方式')
  await click(a, '最受欢迎')
  await a.locator('.post').nth(1).waitFor()
  await click(a, '全部')
  await a.locator('.post').nth(1).waitFor()
  await a.setViewportSize({ width: 1440, height: 990 })
  await shot(a, 'desktop')
  for (const width of [320, 768, 820, 920, 1024, 1280]) {
    await a.setViewportSize({ width, height: 850 })
    await shot(a, 'desktop-' + width)
  }
  await click(a, '摸鱼游戏')
  await shot(a, 'library')
  const launch = a.locator('.game-library .game-row')
  assert.equal(await launch.count(), 1)
  await launch.filter({ hasText: '飞行派对' }).click()
  await a.locator('.party-game[data-phase="ready"]').waitFor()
  await a.locator('.room-info .online').filter({ hasText: '1/6' }).waitFor()
  await click(a, '关闭')
  await click(a, '树洞广场')
  console.log('✓ Authenticated member feed, filters, the single party room and responsive views.')
  await register(b, 'secondUser', code)
  await b.getByText('今天读到一本喜欢的书。').first().waitFor()
  await copyAsMember(b, code)
  await b.setViewportSize({ width: 1280, height: 840 })
  await btn(b.locator('.community-info'), '邀请朋友').click()
  assert.ok((await b.getByLabel('当前邀请码').inputValue()) === code)
  assert.equal(await btn(b, '立即更换邀请码').count(), 0)
  await click(b, '关闭')
  await b.setViewportSize({ width: 390, height: 844 })
  console.log('✓ Members can share the current invitation from mobile and desktop without rotation controls.')
  await shot(b, 'member')
  await shot(b, 'phone')
  assert.equal((await b.locator('body').innerText()).includes('quietUser'), false)
  await click(b, '点赞')
  await btn(b, '取消点赞').waitFor()
  await click(b, '收藏')
  await btn(b, '取消收藏').waitFor()
  await click(b, '我的收藏')
  await b.locator('.post').first().waitFor()
  assert.equal(await b.locator('.post').count(), 1)
  await click(b, '查看评论')
  await b.getByLabel('评论', { exact: true }).fill('来分享我的感受')
  await click(b, '发送')
  await b.locator('.reply').waitFor()
  await shot(b, 'mobile-reply')
  await click(b, '关闭')
  await a.reload()
  await a.locator('.post').first().waitFor()
  await click(a, '查看评论')
  await a.getByText('来分享我的感受').waitFor()
  await shot(a, 'detail')
  assert.equal(await btn(a, '删除评论').count(), 0)
  await click(a, '关闭')
  await click(b, '查看评论')
  await click(b, '删除评论')
  await click(b, '确认删除')
  await b.locator('.reply').waitFor({ state: 'detached' })
  await click(b, '关闭')
  console.log('✓ second mobile user, like/save, read each other, reply and delete')
  await a.bringToFront()
  await click(a, '邀请朋友')
  await click(a, '立即更换邀请码')
  await click(a, '确定更换')
  await a.waitForFunction((old) => document.querySelector('.code-field')?.value !== old, code)
  const fresh = await a.getByLabel('当前邀请码').inputValue()
  await click(a, '关闭')
  await click(b, '个人菜单')
  await click(b, '退出登录')
  await guest(b)
  await b.reload()
  await guest(b)
  await reject(b, code)
  await click(b, login)
  await b.getByPlaceholder('输入用户名').fill('secondUser')
  await b.getByPlaceholder('输入密码').fill('some pass123')
  await click(b, '登录')
  await b.getByText('今天读到一本喜欢的书。').waitFor()
  const shared = await copyAsMember(b, fresh)
  const second = await createInvitation(browser, url, creationCodes[1], '第二个社区')
  await (await openJoin(b)).fill(second)
  await b.locator('.modal .primary').click()
  await btn(b, '切换社区').filter({ hasText: '第二个社区' }).waitFor()
  await b.locator('.posts[aria-busy=false]').waitFor()
  assert.equal(await b.locator('article').count(), 0)
  const join = await openJoin(b)
  await join.fill(code)
  await b.locator('.modal .primary').click()
  await b.getByRole('alert').waitFor()
  await join.fill(fresh)
  await b.locator('.modal .primary').click()
  await b.getByText('今天读到一本喜欢的书。').waitFor()
  await click(b, '个人菜单')
  await click(b, '更换头像')
  await click(b, '熊猫')
  await click(b, '保存头像')
  await b.getByText('头像已更新').waitFor()
  await click(b, '打开搜索')
  await b.getByLabel('搜索树洞').fill('读到')
  await b.getByText('搜索结果').waitFor()
  assert.equal(await b.locator('.post').count(), 1)
  await click(a, '更多操作')
  await click(a, '删除树洞')
  await click(a, '确认删除')
  await a.locator('.post a').waitFor({ state: 'detached' })
  const room = '#play/1/party/11'
  const newcomer = await visit(360, 780, room)
  await reject(newcomer, newCode())
  await register(newcomer, 'third', creationCodes[2], '圈外')
  await newcomer.getByLabel('当前邀请码').waitFor()
  await click(newcomer, '关闭')
  await click(newcomer, '个人菜单')
  await click(newcomer, '退出登录')
  await guest(newcomer)
  await newcomer.goto(url + '/' + room)
  await guest(newcomer)
  await click(newcomer, login)
  await newcomer.getByPlaceholder('输入用户名').fill('third')
  await newcomer.getByPlaceholder('输入密码').fill('some pass123')
  await click(newcomer, '登录')
  await newcomer.getByPlaceholder('粘贴朋友发给你的邀请码').fill(shared)
  assert.equal(await newcomer.locator('.party-game').count(), 0)
  await newcomer.locator('.modal .primary').click()
  await newcomer.locator('.party-game').waitFor()
  assert.equal(await roomNumber(newcomer), '11')
  assert.equal(newcomer.url(), url + '/')
  await newcomer.close()
  console.log('✓ Room link requires membership, continues through login and invitation.')
  assert.deepEqual(errors, [])
  console.log('✓ invitation replacement, re-login, isolation, avatar change, mobile search and delete')
} catch (error) {
  // Playwright call logs can include entered passwords and invite codes.
  const frame = error.stack
    ?.split('\n')
    .find((line) => line.trim().startsWith('at ') && line.includes('browser.mjs'))
  throw new Error('Browser check failed (' + error.name + ') ' + (frame ?? ''))
} finally {
  await browser.close()
  server.close()
}
