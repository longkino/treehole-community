// Local-only keyboard, touch and interrupted submissions. Statements go to an
// in-memory database. Hold the first reply so a second draft can overlap it.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 360, height: 740 },
  hasTouch: true,
  isMobile: true,
})
p.setDefaultTimeout(20000)
const errors = []
const dialog = p.getByRole('dialog')
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const field = (name) => dialog.getByRole('textbox', { name, exact: true })
const press = (key) => p.keyboard.press(key)
const frame = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
const active = (el) => el.evaluate((node) => node === document.activeElement)
const selection = (el) =>
  el.evaluate((node) => [node.selectionStart, node.selectionEnd, node.selectionDirection])
const check = async (el, label) => {
  await frame()
  assert.ok(await active(el), label)
}
const post = async (path, data) => {
  const r = await p.request.post(origin + '/api/' + path, { headers: { origin }, data })
  assert.equal(r.status(), 200, path)
}
const enter = async (el) => {
  await el.focus()
  await press('Enter')
}
const continueWriting = async (el, touch = false) => {
  await el.evaluate((node) => node.setSelectionRange(2, 5, 'backward'))
  if (touch) await button('关闭').tap()
  else await press('Escape')
  const resume = button('继续写')
  await resume.waitFor()
  await check(resume, 'continue ' + (await el.getAttribute('aria-label')))
  if (touch) await resume.tap()
  else await press('Space')
  await check(el, 'editing resumed')
  assert.deepEqual(await selection(el), [2, 5, 'backward'])
}
const untilEnabled = async (el) => el.and(p.locator(':enabled')).waitFor()
const body = field('树洞正文'),
  reply = field('评论')
const publish = button('匿名发布'),
  send = button('发送')
let block = null,
  holdPost = null,
  submitted = 0
p.on('pageerror', (e) => errors.push(e.message))
await p.route('**/*', async (r) => {
  const request = r.request()
  const u = new URL(request.url())
  if (u.origin !== origin) return r.abort()
  if (request.method() === 'POST' && u.pathname.endsWith('/posts')) {
    submitted++
    if (holdPost) await holdPost
  }
  if (request.method() === 'POST' && u.pathname.endsWith('/comments') && block) {
    const current = block
    block = null
    if (current === 'forbidden') return r.fulfill({ status: 403, json: { error: '你还没有加入这个社区' } })
    await current
  }
  return r.continue()
})
await p.addInitScript(() => {
  const original = window.fetch
  window.fetch = async (...args) => {
    if (window.expire && args[1]?.method === 'POST') {
      window.expire = false
      await new Promise((resolve) => window.setTimeout(resolve, 180))
      throw new DOMException('local timeout', 'TimeoutError')
    }
    return original(...args)
  }
  window.focusLog = []
  document.addEventListener('focusin', (e) => window.focusLog.push(e.target.tagName))
})
try {
  await post('register', {
    username: '临时测试',
    password: creationCode(),
    inviteCode: grant,
    avatar: 2,
    communityName: '本机测试',
  })
  await post('communities/1/posts', { category: '日常', content: '最后用于验证会话的帖子' })
  await p.goto(origin)
  const start = button('写树洞')
  await enter(start)
  await check(body, 'write open')
  await p.keyboard.insertText('一二三四五六七八九十')
  await continueWriting(body)
  await p.setViewportSize({ width: 740, height: 320 })
  await continueWriting(body, true)
  const box = await body.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= 320, 'landscape selection visible')
  await p.setViewportSize({ width: 360, height: 740 })
  await p.evaluate(() => (window.expire = true))
  await enter(publish)
  await dialog.getByText(/等待超时/).waitFor()
  await check(publish, 'publish retry')
  assert.deepEqual(await selection(body), [2, 5, 'backward'])
  let release
  holdPost = new Promise((resolve) => {
    release = resolve
  })
  const result = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/posts'))
  await press('Enter')
  const waiting = button('正在发布…')
  await check(waiting, 'publish pending')
  assert.equal(await waiting.getAttribute('aria-disabled'), 'true')
  await press('Enter')
  await frame()
  release()
  const { post: published } = await (await result).json()
  await dialog.waitFor({ state: 'detached' })
  await check(start, 'publish return')
  assert.equal(submitted, 1)
  console.log('write resume and timeout checked')
  const detail = button('查看评论')
  await detail.tap()
  await reply.waitFor()
  await frame()
  assert.equal(await active(reply), false)
  await reply.tap()
  await p.keyboard.insertText('一二三四五六七八九十')
  await continueWriting(reply)
  await continueWriting(reply, true)
  console.log('comment selection checked')
  await p.evaluate(() => (window.expire = true))
  await press('Tab')
  await check(send, 'tab to send')
  await press('Enter')
  await dialog.getByText(/等待超时/).waitFor()
  await check(reply, 'comment timeout')
  block = 'forbidden'
  await enter(send)
  await dialog.getByText(/你还没有加入/).waitFor()
  await check(reply, 'comment forbidden')
  assert.deepEqual(await selection(reply), [2, 5, 'backward'])
  console.log('comment failures checked')
  block = new Promise((resolve) => {
    release = resolve
  })
  await enter(send)
  await dialog.locator('.comment-form button:disabled').waitFor()
  await check(reply, 'comment pending')
  await press('ControlOrMeta+A')
  await p.keyboard.insertText('接着写第二条')
  release()
  await dialog.locator('.reply').first().waitFor()
  await untilEnabled(send)
  await check(reply, 'first completed')
  assert.equal(await reply.inputValue(), '接着写第二条')
  await press('Tab')
  await press('Enter')
  await dialog.getByText('接着写第二条', { exact: true }).first().waitFor()
  await check(reply, 'second completed')
  assert.equal(await reply.inputValue(), '')
  console.log('two keyboard replies checked')
  await p.keyboard.insertText('触屏发送第三条')
  await p.evaluate(() => (window.focusLog = []))
  await send.tap()
  await dialog.getByText('触屏发送第三条', { exact: true }).first().waitFor()
  await frame()
  assert.equal(await p.evaluate(() => window.focusLog.includes('TEXTAREA')), false)
  assert.equal(await active(reply), false)
  await reply.tap()
  await p.keyboard.insertText('超时后我会离开')
  block = new Promise((resolve) => {
    release = resolve
  })
  await enter(send)
  await dialog.locator('.comment-form button:disabled').waitFor()
  await button('关闭').focus()
  release()
  await dialog.getByText('超时后我会离开', { exact: true }).first().waitFor()
  await check(button('关闭'), 'delayed response')
  console.log('touch and no async focus theft checked')
  await reply.tap()
  await p.keyboard.insertText('留在这里的草稿')
  const erased = await p.request.delete(origin + '/api/communities/1/posts/' + published.id, {
    headers: { origin },
    data: {},
  })
  assert.equal(erased.status(), 200)
  await enter(send)
  const notice = dialog.getByText('这条树洞已不存在。', { exact: true })
  await notice.waitFor()
  await check(notice, 'removed thread')
  await press('Escape')
  await check(button('保留'), 'default keep')
  await press('Enter')
  await check(field('评论草稿'), 'read only')
  await press('Escape')
  await button('放弃').tap()
  await dialog.waitFor({ state: 'detached' })
  await detail.tap()
  await reply.tap()
  await p.keyboard.insertText('登录过期时不保留')
  await untilEnabled(send)
  await post('logout', {})
  const expired = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/comments'))
  await enter(send)
  assert.equal((await expired).status(), 401)
  await p.getByRole('status').filter({ hasText: '登录已失效，请重新登录。' }).waitFor()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await p.locator('textarea').count(), 0)
  await press('Tab')
  await check(p.getByRole('textbox', { name: '邀请码' }), 'first tab on login')
  assert.deepEqual(errors, [])
  console.log('draft focus passed')
} finally {
  await browser.close()
  server.close()
}
