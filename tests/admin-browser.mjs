// Loopback only. Keep the designated moderator's real login out of browser fixtures.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const dir = mkdtempDisposableSync(join(tmpdir(), 'treehole-moderation-'))
const grant = creationCode()
const dbPath = join(dir.path, 'test.sqlite')
const server = createLocalServer({ dbPath, creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const button = (el, name) => el.getByRole('button', { name, exact: true }).first()
const feedPost = (page, text) => page.locator('.feed .post').filter({ hasText: text })
const errors = []
async function page(width) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    isMobile: width < 600,
    hasTouch: width < 600,
    viewport: { width, height: 760 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (err) => errors.push(err.name))
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  return p
}
async function api(p, path, data) {
  const r = await p.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { origin },
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
async function assertBadge(row) {
  const badge = row.locator('.admin-badge')
  await badge.waitFor()
  assert.equal((await badge.innerText()).trim(), '管理员')
  assert.ok(
    await badge.evaluate((el) => {
      const b = el.getBoundingClientRect()
      return b.left >= 0 && b.right <= innerWidth && b.width >= 40 && el.clientWidth >= el.scrollWidth
    }),
  )
}
const authorText = '相约山顶看星星'
const adminText = '明天有雨，记得带伞'
const prefix = 'communities/1/'
const posts = prefix + 'posts'
const password = creationCode()
const username = 'local-staff'
try {
  const author = await page(1280)
  const admin = await page(320)
  const { communities } = await api(author, 'register', {
    username: 'local-owner',
    password: creationCode(),
    communityName: '长长的山间故事会',
    avatar: 0,
    inviteCode: grant,
  })
  const { code } = await api(author, prefix + 'invite')
  await api(admin, 'register', { username, password, avatar: 0, inviteCode: code })
  await api(author, posts, { category: '提问', content: authorText })
  await api(admin, posts, { category: '日常', content: adminText })
  await api(admin, posts + '/1/comments', { content: '带一杯热茶' })
  await api(author, posts + '/1/comments', { content: '好主意' })
  const db = new DatabaseSync(dbPath)
  db.prepare('INSERT INTO post_admins(user_id) SELECT id FROM users WHERE username = ?').run(username)
  db.close()
  assert.equal((await api(admin, 'login', { username, password })).user.isAdmin, true)
  await author.goto(origin)
  const staffCard = feedPost(author, adminText)
  await assertBadge(staffCard)
  assert.equal(await feedPost(author, authorText).locator('.admin-badge').count(), 0)
  await button(staffCard, '更多操作').click()
  await button(staffCard, '复制文字').waitFor()
  assert.equal(await button(staffCard, '删除树洞').count(), 0)
  await button(author, '通知').click()
  const item = author.locator('.notification-item').filter({ hasText: '带一杯热茶' })
  await assertBadge(item)
  await item.click()
  await assertBadge(author.locator('.reply').filter({ hasText: '带一杯热茶' }))
  assert.equal(await author.getByText(username, { exact: false }).count(), 0)

  await admin.goto(origin)
  await assertBadge(feedPost(admin, adminText))
  await button(admin, '个人菜单').tap()
  await assertBadge(admin.locator('.profile .popover'))
  await button(admin.locator('.profile'), '树洞公约').tap()
  const rules = admin.getByRole('dialog', { name: '树洞公约' })
  assert.match(await rules.innerText(), /管理员.*删除帖子.*一般不会删除账号/s)
  await button(rules, '知道了').tap()
  await button(admin, '写树洞').tap()
  await assertBadge(admin.locator('.write-dialog'))
  await button(admin, '关闭').tap()
  const post = feedPost(admin, authorText)
  await button(post, '更多操作').tap()
  await button(post, '删除树洞').tap()
  assert.match(
    await post.locator('.confirm').innerText(),
    new RegExp('管理员身份删除 #' + communities[0].alias),
  )
  await button(post, '取消').tap()
  await button(post, '查看评论').tap()
  const dialog = admin.locator('.detail-dialog')
  const reply = dialog.locator('.reply').filter({ hasText: '好主意' })
  await reply.waitFor()
  assert.equal(await button(reply, '删除评论').count(), 0)
  await button(dialog, '更多操作').tap()
  await button(dialog, '删除树洞').tap()
  await button(dialog, '确认删除').tap()
  await post.waitFor({ state: 'detached' })
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await api(author, posts)).total, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS anonymous badges, desktop owner restrictions, phone admin confirmation, cancellation and deletion',
  )
} finally {
  await browser.close()
  server.close()
  dir.remove()
}
