// Two independent browser sessions, on loopback and an in-memory community only.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { emojiGroups, emojiName, emojiOptions } from '../src/emoji.js'
import { creationCode } from './invite-fixtures.mjs'

const inviteCode = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [inviteCode] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const errors = []
const writes = []
const base = '/api/communities/1'
const thread = base + '/posts/1'
const postPath = thread + '/emoji'
const replyPath = thread + '/comments/1/emoji'
const button = (row, name) => row.getByRole('button', { name, exact: true })
const feed = (page) => page.locator('.feed .post')
const dialog = (page) => page.locator('.detail-dialog')
const reply = (page) => dialog(page).locator('[data-reply="1"]')
const option = (page, name) => page.locator('[aria-label="' + name + '"]:visible')
const more = (page) => page.getByRole('dialog', { name: '更多表情' })
async function page(phone) {
  const p = await browser.newPage({
    viewport: phone ? { width: 320, height: 640 } : { width: 1280, height: 840 },
    locale: 'zh-CN',
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(10000)
  p.on('pageerror', (err) => errors.push(err.name))
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/emoji'))
      writes.push([new URL(r.url()).pathname, r.postDataJSON()])
  })
  return p
}
async function api(client, path, data) {
  const res = await client.request.fetch(origin + path, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { origin },
  })
  assert.equal(res.status(), 200, path)
  return res.json()
}
async function chip(row, name, pressed) {
  const item = button(row, name)
  await item.and(row.locator(':enabled')).waitFor()
  assert.equal(await item.getAttribute('aria-pressed'), String(pressed))
  return item
}
async function nativeEmoji(container, emoji) {
  assert.ok((await container.textContent()).includes(emoji), 'expected system text ' + emoji)
  assert.equal(await container.locator('svg,img,canvas').count(), 0)
}
async function insideViewport(locator) {
  await locator.waitFor()
  assert.ok(
    await locator.evaluate((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight
    }),
    'control outside viewport',
  )
}
async function picker(p, row, method = 'tap') {
  await button(row, '表情回复')[method]()
  await option(p, '庆祝').waitFor()
  // A picker inside the conversation must remain tappable even near a scroll edge.
  for (const { name, emoji } of [...emojiOptions, { name: '更多表情' }]) {
    if (emoji) await nativeEmoji(option(p, name), emoji)
    const hit = await option(p, name).evaluate((el) => {
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect()
      return (
        left >= 0 &&
        right <= innerWidth &&
        top >= 0 &&
        bottom <= innerHeight &&
        el.contains(document.elementFromPoint(left + width / 2, top + height / 2))
      )
    })
    assert.ok(hit, name + ' is obscured or outside the viewport')
  }
}
try {
  const desktop = await page(false)
  const phone = await page(true)
  await api(desktop, '/api/register', {
    username: 'emoji-author',
    password: creationCode(),
    communityName: '春游',
    avatar: 1,
    inviteCode,
  })
  const { code } = await api(desktop, base + '/invite')
  await api(phone, '/api/register', {
    username: 'emoji-peer',
    password: creationCode(),
    avatar: 2,
    inviteCode: code,
  })
  await api(desktop, base + '/posts', { content: '周末踏青', category: '日常' })
  await api(phone, thread + '/comments', { content: '记得带水' })
  await Promise.all([desktop.goto(origin), phone.goto(origin)])
  const mobilePost = feed(phone)
  const post = feed(desktop)
  await picker(desktop, post, 'click')
  await desktop.keyboard.press('Escape')
  await option(desktop, '庆祝').waitFor({ state: 'hidden' })
  assert.equal(writes.length, 0)
  await picker(phone, mobilePost)
  await option(phone, '抱抱').tap()
  await chip(mobilePost, '抱抱 1', true)
  await button(desktop, '刷新树洞').click()
  await (await chip(post, '抱抱 1', false)).click()
  await chip(post, '抱抱 2', true)
  await button(phone.locator('.feed'), '查看评论').tap()
  const detail = dialog(phone).locator('.post')
  await chip(detail, '抱抱 2', true)
  await picker(phone, detail)
  await option(phone, '庆祝').tap()
  await chip(detail, '庆祝 1', true)
  await chip(detail, '抱抱 1', false)

  const draft = dialog(phone).getByLabel('评论', { exact: true })
  await draft.fill('还没有发送的评论')
  await picker(phone, reply(phone))
  await option(phone, '笑哭').tap()
  const mine = await chip(reply(phone), '笑哭 1', true)
  assert.equal(await draft.inputValue(), '还没有发送的评论')
  await mine.tap()
  await mine.waitFor({ state: 'hidden' })
  await picker(phone, reply(phone))
  await option(phone, '难过').tap()
  await chip(reply(phone), '难过 1', true)
  await draft.fill('')
  await button(dialog(phone), '关闭').tap()
  await chip(mobilePost, '庆祝 1', true)
  await button(post, '查看评论').click()
  await chip(reply(desktop), '难过 1', false)
  await chip(dialog(desktop).locator('.post'), '庆祝 1', false)
  await button(dialog(desktop), '关闭').click()
  assert.deepEqual(writes, [
    [postPath, { emoji: '🤗' }],
    [postPath, { emoji: '🤗' }],
    [postPath, { emoji: '🎉' }],
    [replyPath, { emoji: '😂' }],
    [replyPath, { emoji: null }],
    [replyPath, { emoji: '😢' }],
  ])
  console.log('PASS phone and desktop selection, aggregate chips, replacement, withdrawal and reply draft')

  // A category tap and an arbitrary keyboard sequence must both work. The
  // browser's fallback font may lack a glyph, so check text, not pixels.
  await picker(phone, mobilePost)
  await option(phone, '更多表情').tap()
  const sheet = more(phone)
  await insideViewport(sheet)
  assert.equal(await sheet.locator('.emoji-categories button').count(), emojiGroups.length)
  assert.ok(emojiGroups.length > 1)
  const category = emojiGroups.at(-1)
  const pick = category.emojis.find((emoji) => !emojiOptions.some((item) => item.emoji === emoji))
  await button(sheet, category.name).tap()
  const tile = button(sheet.locator('.emoji-grid'), emojiName(pick))
  await nativeEmoji(tile, pick)
  await tile.tap()
  await sheet.waitFor({ state: 'hidden' })
  await nativeEmoji(await chip(mobilePost, emojiName(pick) + ' 1', true), pick)
  assert.deepEqual(writes.at(-1), [postPath, { emoji: pick }])

  await picker(phone, mobilePost)
  await option(phone, '更多表情').tap()
  const input = sheet.getByLabel('输入表情', { exact: true })
  const send = button(sheet, '发送表情')
  const beforeInput = writes.length
  for (const invalid of ['普通文字', '🇨🇳🍉']) {
    await input.fill(invalid)
    await sheet.getByText('请只输入一个表情', { exact: true }).waitFor()
    assert.ok(await send.isDisabled())
    await input.press('Enter')
    assert.equal(writes.length, beforeInput)
  }
  const profession = '👩🏾‍💻'
  await input.fill('')
  await phone.keyboard.insertText(profession)
  await insideViewport(send)
  await send.tap()
  await sheet.waitFor({ state: 'hidden' })
  await nativeEmoji(await chip(mobilePost, emojiName(profession) + ' 1', true), profession)
  assert.deepEqual(writes.at(-1), [postPath, { emoji: profession }])
  assert.equal(writes.length, beforeInput + 1)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await button(desktop, '通知').click()
  const notice = desktop.locator('.notification-item').filter({ hasText: '回应了你的树洞' })
  await notice.waitFor()
  await nativeEmoji(notice.locator('.notification-emoji'), profession)
  assert.doesNotMatch(await notice.innerText(), /emoji-author|emoji-peer/)
  await notice.click()
  await chip(dialog(desktop).locator('.post'), emojiName(profession) + ' 1', false)
  const writing = dialog(desktop).getByLabel('评论', { exact: true })
  await writing.fill('继续保留草稿')
  const trigger = button(reply(desktop), '表情回复')
  await trigger.press('ArrowDown')
  await desktop.keyboard.press('End')
  await desktop.keyboard.press('Enter')
  await insideViewport(more(desktop))
  await desktop.keyboard.press('Escape')
  await more(desktop).waitFor({ state: 'hidden' })
  assert.equal(await writing.inputValue(), '继续保留草稿')
  assert.ok(await trigger.evaluate((el) => document.activeElement === el))
  await picker(desktop, reply(desktop), 'click')
  await option(desktop, '更多表情').click()
  const desktopInput = more(desktop).getByLabel('输入表情', { exact: true })
  const family = '👨‍👩‍👧‍👦'
  await desktopInput.fill(family)
  await desktopInput.press('Enter')
  const familyChip = await chip(reply(desktop), emojiName(family) + ' 1', true)
  await nativeEmoji(familyChip, family)
  assert.deepEqual(writes.at(-1), [replyPath, { emoji: family }])
  assert.equal(await writing.inputValue(), '继续保留草稿')
  await familyChip.click()
  await familyChip.waitFor({ state: 'hidden' })
  await writing.fill('')
  await button(dialog(desktop), '关闭').click()
  await picker(phone, mobilePost)
  await option(phone, '庆祝').tap()
  await chip(mobilePost, '庆祝 1', true)
  console.log('PASS system emoji categories, keyboard sequences, notification, validation, focus and draft')

  // Exercise wrapping in an unusually busy community without mocking any client state.
  const extra = ['🧁', '👩🏻‍🎨', '🍉']
  for (const emoji of ['👍', '😂', '😢', '😮', ...extra]) {
    const member = await browser.newContext()
    try {
      await api(member, '/api/register', {
        username: 'friend-' + emoji,
        password: creationCode(),
        avatar: 3,
        inviteCode: code,
      })
      await api(member, postPath, { emoji })
    } finally {
      await member.close()
    }
  }
  await phone.reload()
  await chip(mobilePost, '庆祝 1', true)
  assert.equal(await mobilePost.locator('.emoji-chips button:not(.emoji-expand)').count(), 6)
  await button(mobilePost, '展开全部表情').tap()
  for (const { name, emoji } of [
    ...emojiOptions,
    ...extra.map((emoji) => ({ emoji, name: emojiName(emoji) })),
  ]) {
    const item = await chip(mobilePost, name + ' 1', name === '庆祝')
    await nativeEmoji(item, emoji)
    const bounds = await item.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320, name)
  }
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const withdraw = await chip(mobilePost, '庆祝 1', true)
  const [removed] = await Promise.all([phone.waitForResponse(origin + postPath), withdraw.tap()])
  assert.equal(removed.status(), 200)
  await button(mobilePost, '庆祝 1').waitFor({ state: 'hidden' })
  const snapshot = await api(desktop, thread)
  assert.equal(snapshot.post.emojis.length, 5 + extra.length)
  assert.equal(snapshot.post.likes, 0)
  assert.equal(snapshot.post.commentCount, 1)
  console.log('PASS busy emoji groups expand at 320px, keep own choice visible and preserve post counts')

  // Keep a failed write in flight long enough for a burst of real touch inputs.
  const beforeFailure = writes.length
  const release = Promise.withResolvers()
  await phone.route(
    origin + postPath,
    async (route) => {
      await release.promise
      await route.fulfill({ status: 503, json: { error: '表情暂时未发送' } })
    },
    { times: 1 },
  )
  try {
    const hug = await chip(mobilePost, '抱抱 1', false)
    await Promise.all([phone.waitForRequest(origin + postPath), hug.tap()])
    const pending = button(mobilePost, '抱抱 2')
    await pending.waitFor()
    assert.ok(await pending.isDisabled())
    const box = await pending.boundingBox()
    for (let i = 0; i < 5; i++) await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    assert.equal(writes.length, beforeFailure + 1)
  } finally {
    release.resolve()
  }
  await phone.getByText('表情暂时未发送', { exact: true }).waitFor()
  const retry = await chip(mobilePost, '抱抱 1', false)
  assert.equal(writes.length, beforeFailure + 1)
  await retry.tap()
  await chip(mobilePost, '抱抱 2', true)
  assert.equal(writes.length, beforeFailure + 2)

  await phone.route(
    origin + postPath,
    (route) =>
      route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { error: '请稍后再回应' } }),
    { times: 1 },
  )
  await (await chip(mobilePost, '难过 1', false)).tap()
  await phone.getByText('请稍后再回应', { exact: true }).waitFor()
  await chip(mobilePost, '抱抱 2', true)
  await (await chip(mobilePost, '赞 1', false)).tap()
  await phone.getByText(/秒后可重试/).waitFor()
  assert.equal(writes.length, beforeFailure + 3)
  assert.deepEqual(errors, [])
  console.log('PASS pending taps coalesced, 503 rolled back and retried, 429 cooldown blocked extra traffic')
} finally {
  await browser.close()
  server.close()
}
