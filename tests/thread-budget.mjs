// Keep the test local. A simulated throttle only affects reads of one post.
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
const page = await browser.newPage({
  viewport: { width: 320, height: 568 },
  locale: 'zh-CN',
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(16000)
const path = '/api/communities/1/posts'
const calls = [],
  errors = []
let blocked = true
page.on('pageerror', (e) => errors.push(e.name))
await page.route('**/*', (route) => {
  const req = route.request()
  const url = new URL(req.url())
  if (url.origin !== origin) return route.abort()
  if (url.pathname === path + '/1' && req.method() === 'GET') {
    calls.push(url.search)
    if (blocked)
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '60' },
        json: { error: '读取太快' },
      })
  }
  return route.continue()
})
async function create(url, data) {
  const response = await page.request.post(origin + url, { headers: { origin }, data })
  assert.equal(response.status(), 200)
}
const idle = () => page.waitForTimeout(180)
const dialog = page.locator('.detail-dialog')
const retry = dialog.locator('.error .text-action')
const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
async function open(text) {
  await button(page.locator('.feed .post').filter({ hasText: text }), '查看评论').tap()
  await dialog.waitFor()
  await idle()
}
const close = async () => {
  await button(dialog, '关闭').tap()
  await dialog.waitFor({ state: 'hidden' })
}
try {
  await create('/api/register', {
    username: '林中小路',
    password: creationCode(),
    avatar: 4,
    inviteCode: code,
    communityName: '小河',
  })
  await create(path, { category: '日常', content: '山坡上的风' })
  for (let i = 1; i <= 41; i++) await create(path + '/1/comments', { content: '风声' + i })
  await create(path, { category: '分享', content: '晚霞' })
  await create(path + '/2/comments', { content: '火烧云' })
  await page.clock.install()
  await page.goto(origin)
  await open('山坡上的风')
  await retry.waitFor()
  for (let i = 0; i < 3; i++) {
    await retry.press('Enter')
    await idle()
  }
  console.log('extra detail GETs after three retries', calls.length - 1)
  await close()
  await open('晚霞')
  await dialog.getByText('火烧云').waitFor()
  await close()
  await open('山坡上的风')
  await retry.waitFor()
  console.log('extra detail GETs including reopen', calls.length - 1)
  assert.equal(calls.length, 1)
  assert.ok(await retry.isDisabled())
  const draft = dialog.getByRole('textbox', { name: '评论' })
  await draft.fill('我在这里等风')
  blocked = false
  await page.clock.fastForward(62000)
  await dialog.getByText('风声41', { exact: true }).waitFor()
  assert.equal(calls.length, 2)
  assert.equal(await draft.inputValue(), '我在这里等风')
  assert.equal(await retry.count(), 0)
  console.log('PASS opened another post and resumed once without losing the draft')
  blocked = true
  const earlier = button(dialog, '查看更早的评论')
  await earlier.tap()
  await retry.waitFor()
  assert.ok(await earlier.isDisabled())
  await page.clock.fastForward(21000)
  assert.equal(calls.length, 3)
  blocked = false
  await page.clock.fastForward(40000)
  await dialog.getByText('风声1', { exact: true }).waitFor()
  assert.equal(calls.length, 4)
  assert.equal(calls[2], '?beforeComment=2')
  assert.equal(calls[3], calls[2])
  assert.equal(await draft.inputValue(), '我在这里等风')
  assert.deepEqual(errors, [])
  console.log('PASS one recovery of the earlier page with the same cursor')
} finally {
  await browser.close()
  server.close()
}
