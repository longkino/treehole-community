// Local-only coverage for implicit IME submission and narrow visual viewports.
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
const page = await browser.newPage({
  viewport: { width: 375, height: 740 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
  locale: 'zh-CN',
})
page.setDefaultTimeout(20000)
const cdp = await page.context().newCDPSession(page)
const blocked = []
await page.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin === origin) return r.continue()
  blocked.push(url.hostname)
  return r.abort()
})
const btn = (name, where = page) => where.getByRole('button', { name, exact: true }).first()
const dialog = page.getByRole('dialog')
const size = async (width, height) => {
  await page.setViewportSize({ width, height })
  await page.waitForFunction((h) => document.querySelector('.modal-overlay')?.clientHeight === h, height)
}
const compose = (text = 'qing') =>
  cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
const commit = () => cdp.send('Input.insertText', { text: '青' })
async function visible(el) {
  assert.ok(
    await el.evaluate((node) => {
      const box = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    }),
    el + ' should be tappable without scrolling',
  )
}
async function api(c, path, data) {
  const res = await c.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
  })
  assert.equal(res.status(), 200)
  return res.json()
}
let logins = 0
page.on('request', (r) => {
  if (r.url() === origin + '/api/login') logins++
})
try {
  await page.goto(origin)
  await page.evaluate(() => {
    window.ime = []
    window.addEventListener('keydown', (e) => {
      if (e.isComposing) window.ime.push([e.key, e.defaultPrevented])
    })
  })
  await page.locator('.entry-login').tap()
  const user = dialog.locator('[autocomplete=username]')
  await user.focus()
  await page.keyboard.press('Enter')
  await dialog.locator('.field-error').waitFor()
  await size(740, 200)
  await visible(dialog.locator('.field-error'))
  await size(375, 740)
  await dialog.locator('[type=password]').fill(creationCode())
  await user.focus()
  await compose('liu')
  await page.keyboard.press('Escape')
  await compose('')
  assert.ok(await dialog.isVisible())
  // Some IMEs only signal the final key via keyCode 229.
  await user.dispatchEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 229 })
  assert.ok(await dialog.isVisible())
  for (const action of ['Enter', 'tap']) {
    await user.fill('')
    await user.focus()
    await compose()
    const before = logins
    await page.keyboard.press('Enter')
    await commit()
    assert.equal(await user.inputValue(), '青')
    assert.equal(logins, before)
    await Promise.all([
      page.waitForResponse((r) => r.url() === origin + '/api/login'),
      action === 'Enter' ? page.keyboard.press('Enter') : btn('登录', dialog).tap(),
    ])
    await page.waitForFunction(() => !!document.querySelector('[autocomplete=username]:enabled'))
    assert.equal(logins, before + 1)
  }
  assert.deepEqual(await page.evaluate(() => window.ime), [
    ['Escape', false],
    ['Enter', false],
    ['Enter', false],
  ])
  console.log('PASS IME Escape and Enter, immediate normal Enter and tap')
  await api(page, 'register', {
    username: '露珠',
    password: creationCode(),
    communityName: '屋檐下',
    avatar: 3,
    inviteCode: grant,
  })
  await page.goto(origin)
  await btn('写树洞').tap()
  const body = dialog.getByLabel('树洞正文')
  await body.focus()
  await compose()
  await page.keyboard.press('Enter')
  await commit()
  assert.equal(await body.inputValue(), '青')
  await page.keyboard.press('Enter')
  assert.equal(await body.inputValue(), '青\n')
  const link = 'https://example.invalid/wiki/Tree_(plant)?title=' + 'abcd'.repeat(60)
  const first = '今夜，阳台上有风。\n花园照片（' + link + '）。\n'
  const post =
    first + '忙完今天的事，一起走走吧。青梅树下的白猫又来了。'.repeat(100).slice(0, 1999 - first.length) + '🌱'
  await body.fill(post)
  await size(740, 210)
  await page.keyboard.press('Escape')
  await dialog.locator('.confirm').waitFor()
  await visible(btn('继续写', dialog))
  await btn('继续写', dialog).tap()
  assert.equal(await body.inputValue(), post)
  await btn('匿名发布', dialog).tap()
  await page.locator('.feed .post').first().waitFor()
  await page.setViewportSize({ width: 375, height: 740 })
  await btn('查看评论').tap()
  const thread = dialog.locator('.conversation')
  const text = dialog.locator('.post .content')
  assert.equal(await text.textContent(), post)
  assert.equal(await text.locator('a').getAttribute('href'), link)
  assert.ok(await thread.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  const field = dialog.locator('.comment-form textarea')
  const send = btn('发送', dialog)
  await field.focus()
  await compose()
  await page.keyboard.press('Escape')
  assert.equal(await dialog.locator('.confirm').count(), 0)
  await commit()
  const reply = '山间小路慢慢走。'.repeat(63).slice(0, 499) + '🌲'
  await field.fill(reply + '好')
  assert.ok(await send.isDisabled())
  await field.fill(reply)
  await size(740, 210)
  await visible(field)
  await visible(send)
  const height = await thread.evaluate((el) => el.clientHeight)
  assert.ok(height >= 60)
  await page.context().setOffline(true)
  await dialog.locator('p.hint[role=status]').waitFor()
  await visible(btn('关闭', dialog))
  assert.ok(await send.isDisabled())
  await page.context().setOffline(false)
  await dialog.locator('p.hint[role=status]').waitFor({ state: 'hidden' })
  assert.equal(await field.inputValue(), reply)
  await send.tap()
  const posted = dialog.locator('.reply .content').last()
  assert.equal(await posted.textContent(), reply)
  await size(375, 740)
  await btn('关闭', dialog).tap()
  console.log(
    'PASS Chinese post and long link, draft prompt, offline reply, shortened viewport discussion height',
    height,
  )

  const friend = await browser.newContext()
  const code = await api(page, 'communities/1/invite')
  await api(friend, 'register', { username: '川', password: creationCode(), avatar: 5, inviteCode: code.code })
  await api(friend, 'communities/1/posts/1/comments', { content: reply })
  await page.reload()
  await page.locator('.notifications-count').waitFor()
  await btn('通知').tap()
  await page.locator('.notification-item').filter({ hasText: '评论了你的树洞' }).first().tap()
  await dialog.locator('.reply-target .content').waitFor()
  await page.waitForFunction(() => {
    const box = document.querySelector('.conversation')?.getBoundingClientRect()
    const line = document.querySelector('.reply-target .content')?.getBoundingClientRect()
    return box && line && line.top >= box.top - 1 && line.top + 28 <= box.bottom
  })
  assert.deepEqual(blocked, [])
  console.log('PASS first line of a 500-character notification reply visible')
} finally {
  await browser.close()
  server.close()
}
