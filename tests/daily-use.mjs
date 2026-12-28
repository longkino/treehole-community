// Two authenticated, isolated browsers on the in-memory server. Simulate delayed responses
// on the client so writes still go through the real application and SQLite.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
const code = creationCode()
const other = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code, other] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const errors = []
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => button(p, name).click()
const dialog = (p) => p.locator('.detail-dialog')
const comment = (p) => p.getByLabel('评论', { exact: true })
const waitLoaded = (p) => p.locator('.conversation[aria-busy="false"]').waitFor()
const card = (p, text) => p.locator('.feed .post').filter({ hasText: text })
async function register(username, invite, owner = false) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: owner ? { width: 1260, height: 820 } : { width: 360, height: 718 },
    isMobile: !owner,
    hasTouch: !owner,
  })
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(origin)
  await p.getByLabel('邀请码', { exact: true }).fill(invite)
  await click(p, '验证邀请码')
  if (owner) await p.getByPlaceholder('给你的社区起个名字', { exact: false }).fill('海底邮局')
  await click(p, owner ? '狐狸' : '青蛙')
  await p.locator('input[autocomplete=username]').fill(username)
  await p.locator('input[autocomplete=new-password]').fill(creationCode())
  await click(p, owner ? '注册并创建社区' : '注册并加入社区')
  await p.locator('.feed').waitFor()
  return p
}
async function publish(p, text) {
  await click(p, '写树洞')
  const body = p.getByLabel('树洞正文')
  await body.fill('这个草稿稍后会被修改')
  await click(p, '关闭')
  await click(p, '继续写')
  assert.equal(await body.inputValue(), '这个草稿稍后会被修改')
  await body.fill(text)
  await click(p, '# 分享')
  await click(p, '匿名发布')
  await card(p, text).waitFor()
}
async function hold(p, path) {
  const held = Promise.withResolvers(),
    release = Promise.withResolvers()
  const timer = setTimeout(() => {
    release.resolve()
    held.reject(new Error('Timed out waiting for the delayed write to ' + path))
  }, 30000).unref()
  await p.route(
    '**/' + path,
    async (route) => {
      const r = await route.fetch()
      clearTimeout(timer)
      held.resolve()
      await release.promise
      await route.fulfill({ response: r })
    },
    { times: 1 },
  )
  return { received: held.promise, resume: release.resolve }
}
async function submit(p, text) {
  await comment(p).fill(text)
  await click(p, '发送')
  await dialog(p).locator('.reply').filter({ hasText: text }).waitFor()
}
try {
  const author = await register('author', code, true)
  const invite = await author.getByLabel('当前邀请码').inputValue()
  await click(author, '关闭')
  await publish(author, '第一封信')
  await publish(author, '第二封信')
  const member = await register('member', invite)
  await click(card(member, '第一封信'), '收藏')
  await button(card(member, '第一封信'), '取消收藏').waitFor()
  await click(member, '我的收藏')
  await click(card(member, '第一封信'), '查看评论')
  await waitLoaded(member)
  const pending = await hold(member, 'posts/1/comments')
  await comment(member).fill('已经寄出的信')
  await click(member, '发送')
  await pending.received
  await comment(member).fill('给你的第二封信')
  pending.resume()
  await waitLoaded(member)
  assert.equal(await comment(member).inputValue(), '给你的第二封信', 'late response erased the next draft')
  await click(member, '关闭')
  await click(member, '继续写')
  assert.equal(await comment(member).inputValue(), '给你的第二封信')
  await click(member, '发送')
  await dialog(member).getByText('给你的第二封信').waitFor()
  await click(member, '关闭')
  console.log('PASS quick successive comments and accidental close preserved drafts')
  const detailRequests = []
  author.on('request', (req) => {
    if (new URL(req.url()).pathname.endsWith('/posts/1')) detailRequests.push(req.method())
  })
  await click(author, '通知')
  await author.locator('.notification-item').filter({ hasText: '给你的第二封信' }).click()
  await waitLoaded(author)
  console.log('Opening from a notification made', detailRequests.length, 'requests for the same post')
  assert.deepEqual(detailRequests, ['GET'])
  await click(card(member, '第一封信'), '查看评论')
  await waitLoaded(member)
  await submit(author, '谢谢你的两封信')
  await submit(member, '刚刚看见了')
  await waitLoaded(member)
  const replies = dialog(member).locator('.reply')
  await replies.filter({ hasText: '谢谢你的两封信' }).waitFor()
  assert.equal(await replies.count(), 4, 'each author should see all concurrent replies')
  assert.equal(await dialog(member).locator('h3').textContent(), '全部评论 · 4')

  console.log('PASS concurrent comments and a single request from notifications')
  await Promise.all([author, member].map((p) => click(p, '关闭')))
  const destination = await createInvitation(browser, origin, other, '山上小屋')
  await click(card(author, '第二封信'), '查看评论')
  await waitLoaded(author)
  await click(dialog(author), '更多操作')
  await click(dialog(author), '删除树洞')
  const deletion = await hold(author, 'posts/2')
  await click(dialog(author), '确认删除')
  await deletion.received
  await click(author, '关闭')
  await click(author, '切换社区')
  await click(author, '加入社区')
  await author.getByPlaceholder('粘贴朋友发给你的邀请码').fill(destination)
  await author.locator('.modal .primary').click()
  await button(author, '切换社区').filter({ hasText: '山上小屋' }).waitFor()
  await click(author, '写树洞')
  await author.getByLabel('树洞正文').fill('在第二个社区写的新草稿')
  await author.evaluate(() => {
    window.oldDeletionShown = false
    const watch = new MutationObserver(() => {
      if (document.querySelector('.toast')?.textContent === '已删除树洞') window.oldDeletionShown = true
    })
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  const removed = author.waitForResponse('**/posts/2')
  deletion.resume()
  const receipt = await removed
  assert.equal(receipt.request().method(), 'DELETE')
  assert.equal(receipt.status(), 200)
  assert.equal(await receipt.finished(), null)
  assert.equal(
    await author.locator('.write-dialog').count(),
    1,
    'a late delete must not close a new draft in another community',
  )
  assert.equal(await author.getByLabel('树洞正文').inputValue(), '在第二个社区写的新草稿')
  await click(author, '匿名发布')
  await card(author, '在第二个社区写的新草稿').waitFor()
  assert.equal(await author.evaluate(() => window.oldDeletionShown), false)
  await member.reload()
  await card(member, '第一封信').waitFor()
  assert.equal(await card(member, '第二封信').count(), 0)
  assert.equal(await card(member, '在第二个社区写的新草稿').count(), 0)
  await Promise.all(
    [author, member].map(async (p) => {
      await click(p, '个人菜单')
      await click(p, '退出登录')
      await p.getByLabel('邀请码', { exact: true }).waitFor()
      assert.equal(await p.locator('.post,.reply,.notifications-panel').count(), 0)
    }),
  )
  console.log('PASS delayed delete, cross-community draft isolation and sign-out')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.close()
}
