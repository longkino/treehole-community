// Independent browser sessions with an isolated local community. Never uses production.
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { creationCode } from './invite-fixtures.mjs'
import { createLocalServer } from '../server/local.js'
const code = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [code] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const errors = []
const widths = [320, 360, 375, 390, 414, 600, 768, 820, 1024, 1366]
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const click = (page, name) => button(page, name).click()
async function request(p, path, body, method) {
  const r = await p.request.fetch(origin + '/api/' + path, {
    method: method || (body ? 'POST' : 'GET'),
    data: body,
    headers: { origin },
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
const path = 'communities/1/posts'
try {
  const pages = await Promise.all(
    widths.map(async (width) => {
      const context = await browser.newContext({
        viewport: { width, height: width <= 414 ? 640 : 874 },
        locale: 'zh-CN',
      })
      const page = await context.newPage()
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(18000)
      await page.goto(origin + '/#play/1/party/8')
      await page.getByLabel('邀请码', { exact: true }).waitFor()
      assert.equal(await page.locator('.feed,.game-dialog').count(), 0)
      return page
    }),
  )
  const host = pages.at(-1)
  const credentials = (p) => ({
    username: 'local-' + pages.indexOf(p),
    avatar: pages.indexOf(p),
    password: creationCode(),
  })
  await request(host, 'register', {
    ...credentials(host),
    communityName: '十人同时在线的社区名很长很长很长很长很长',
    inviteCode: code,
  })
  const { code: inviteCode } = await request(host, 'communities/1/invite')
  await Promise.all(pages.slice(0, -1).map((p) => request(p, 'register', { ...credentials(p), inviteCode })))
  for (let i = 0; i < 44; i++) {
    await request(host, path, {
      category: '日常',
      content: i === 43 ? '甲帖\n1\n2\n3\n4\n5\n6\n7' : '正文 ' + i,
    })
  }
  await Promise.all(
    pages.map(async (p, i) => {
      await p.goto(origin + '/')
      await p.reload()
      await p.locator('.feed .post').nth(39).waitFor()
      await p.evaluate(() => document.fonts.ready)
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'feed overflow ' + widths[i],
      )
    }),
  )
  console.log('PASS 10 browser sessions on 10 screen sizes, authenticated feeds and guest links')
  const outcomes = await Promise.allSettled([
    (async () => {
      const p = pages[0]
      const held = Promise.withResolvers(),
        release = Promise.withResolvers()
      await p.route(
        '**/posts/44/like',
        async (route) => {
          const response = await route.fetch()
          held.resolve()
          await release.promise
          await route.fulfill({ response })
        },
        { times: 1 },
      )
      await click(p, '点赞')
      await held.promise
      await p.locator('.feed .post').nth(1).locator('.content').click()
      const detail = p.locator('.detail-dialog .post .content')
      await detail.getByText('正文 42', { exact: true }).waitFor()
      const res = p.waitForResponse('**/posts/44/like')
      release.resolve()
      await res
      await button(p.locator('.feed'), '取消点赞').waitFor()
      assert.equal(await detail.textContent(), '正文 42', 'late like must not switch open post')
      console.log('PASS delayed like cannot replace a different post')
    })(),
    (async () => {
      const p = pages[1]
      await click(p, '查看评论')
      const input = p.getByLabel('评论', { exact: true })
      await input.fill('🐾'.repeat(501))
      await p.locator('.detail-dialog [aria-busy="true"]').waitFor({ state: 'detached' })
      assert.equal(await button(p, '发送').isDisabled(), true, '501 character reply')
      await input.fill('🐾'.repeat(500))
      await click(p, '发送')
      await p.locator('.detail-dialog .reply').first().waitFor()
      assert.equal(await p.locator('.detail-dialog').evaluate((d) => d.scrollWidth <= d.clientWidth), true)
      console.log('PASS 500 emoji comment and overflow handling')
    })(),
    (async () => {
      const p = pages[2]
      assert.equal(
        await button(p.locator('.post').first(), '查看全文').isVisible(),
        true,
        'truncated short multiline text needs full view',
      )
      await click(p, '查看全文')
      await p.locator('.detail-dialog').waitFor()
      console.log('PASS multiline truncation')
    })(),
    (async () => {
      const p = pages[3]
      const tab = await p.context().newPage()
      await tab.goto(origin)
      await tab.locator('.post').first().waitFor()
      await click(p, '个人菜单')
      await click(p, '退出登录')
      await Promise.all([p, tab].map((t) => t.getByLabel('邀请码', { exact: true }).waitFor()))
      assert.equal(await tab.locator('.feed').count(), 0)
      console.log('PASS logout purged both tabs')
    })(),
    (async () => {
      const p = pages[4]
      await request(host, path + '/6', {}, 'DELETE')
      await click(p, '加载更多')
      await p.locator('.feed-end').getByText('已经到底啦').waitFor()
      const texts = await p.locator('.feed .content').allTextContents()
      assert.ok(texts.includes('正文 3'), 'lost next row after deletion on previous page')
      assert.equal(texts.length, new Set(texts).size)
      console.log('PASS uninterrupted pagination after concurrent deletion')
    })(),
    ...pages.slice(5).map(async (p) => {
      await click(p, '摸鱼游戏')
      await p.locator('.game-library .game-row').waitFor()
      await p.locator('.game-library .game-row').filter({ hasText: '飞行派对' }).click()
      await p.locator('.room-info .online').filter({ hasText: '5/6' }).waitFor()
      await p.locator('.party-game').waitFor()
      assert.equal(await p.locator('.modal').evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
    }),
  ])
  for (const result of outcomes)
    if (result.status === 'rejected') errors.push(result.reason.message.slice(0, 280))
  assert.deepEqual(errors, [])
  console.log('PASS shared game across 5 displays during concurrent community actions')
} finally {
  await browser.close()
  server.close()
}
