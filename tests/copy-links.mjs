// One headless phone, loopback HTTP only. All text and clipboard input are synthetic fixtures.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'
import { roomPicker, chooseRoom } from './room-picker.mjs'
const grant = creationCode()
const extraGrant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const p = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 320, height: 540 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(25000)
const cdp = await p.context().newCDPSession(p)
const zoom = (n) => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: n })
const names = ['观鸟木屋', '海风书社']
const external = 'https://example.invalid/图鉴（上）?from=树下&h=1'
const link = (n) => origin + '/#play/1/party/' + n
const body = '林里听见了小鸟唱歌。\n' + external + '。\n' + link(9) + '。'
const second = '落日以后去看星空。'
const foreign = '海边看书的好地方。'
const issues = [],
  errors = [],
  blocked = []
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const tap = async (name, root) => {
  await button(name, root).tap()
  await wait()
}
const wait = () => p.waitForTimeout(210)
const card = (text) => p.locator('.feed .post').filter({ hasText: text }).first()
const notices = () => p.locator('.toast').allInnerTexts()
const game = p.locator('.game-dialog')
const copyLink = game.locator('.game-tip > .room-copy')
const picker = roomPicker(p)
const roster = game.locator('.room-roster-toggle')
const fallback = game.locator('.room-share-fallback')
const manual = fallback.locator('[aria-label="房间链接"]')
const detail = p.locator('.detail-dialog')
const selected = () => p.evaluate(() => getSelection().toString())
const keyboard = (k) => p.keyboard.press(k)
const active = (locator) => locator.evaluate((el) => el === document.activeElement)
function record(label, ok, data = {}) {
  console.log(ok ? 'PASS' : 'OBSERVED', label, JSON.stringify(data))
  if (!ok) issues.push(label)
}
async function api(path, data) {
  const res = await p.request.fetch(origin + '/api/' + path, { headers: { origin }, method: 'POST', data })
  assert.equal(res.status(), 200, path)
  return res.json()
}
p.on('pageerror', (e) => errors.push(e.name))
await p.context().grantPermissions(['clipboard-write'], { origin })
await p.route('**/*', (r) => {
  if (new URL(r.request().url()).origin !== origin) {
    blocked.push('external')
    return r.abort()
  }
  return r.continue()
})
await p.addInitScript(() => {
  window.tasks = []
  window.clipboardFixture = navigator.clipboard.writeText.bind(navigator.clipboard)
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: (text) => new Promise((ok, deny) => tasks.push({ text, ok, deny })),
    },
  })
  window.presses = 0
  document.addEventListener('contextmenu', () => window.presses++)
  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.target.closest('.card.post .content')) window.touchAt = performance.now()
    },
    { passive: true },
  )
  document.addEventListener(
    'touchend',
    () => {
      if (window.touchAt) window.pressDuration = performance.now() - window.touchAt
    },
    { passive: true },
  )
})
async function finish(index, ok) {
  await p.evaluate(
    ([i, ok]) => {
      const op = tasks[i]
      ok ? op.ok() : op.deny(new DOMException('denied', 'NotAllowedError'))
    },
    [index, ok],
  )
  await wait()
}
async function copy(text) {
  const i = await p.evaluate(() => tasks.length)
  const row = card(text)
  await tap('更多操作', row)
  await tap('复制文字', row)
  assert.ok(await p.evaluate(([i, text]) => tasks[i]?.text === text, [i, text]))
  return i
}
async function beginRoom(withKey = false) {
  const i = await p.evaluate(() => tasks.length)
  if (withKey) await copyLink.press('Enter')
  else await copyLink.tap()
  await p.waitForFunction((i) => tasks.length > i, i)
  return i
}
async function switchTo(n) {
  await tap('切换社区')
  await tap(names[n])
  await card(n ? foreign : body).waitFor()
}
async function zoomBox(el) {
  return el.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      v = visualViewport
    return {
      zoom: v.scale,
      width: Math.round(r.width),
      visibleWidth: Math.round(v.width),
      inside:
        r.left >= v.offsetLeft - 1 &&
        r.right <= v.offsetLeft + v.width + 1 &&
        r.top >= v.offsetTop - 1 &&
        r.bottom <= v.offsetTop + v.height + 1,
    }
  })
}
async function clean() {
  for (let i = 0; i < 3 && (await game.locator('[aria-expanded=true]').count()); i++) {
    await keyboard('Escape')
    await wait()
  }
  assert.ok(await game.isVisible())
}
try {
  await api('register', {
    username: '山鸟笔记',
    password: creationCode(),
    inviteCode: grant,
    avatar: 0,
    communityName: names[0],
  })
  await api('communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  for (const [id, content] of [
    [1, second],
    [1, body],
    [2, foreign],
  ])
    await api('communities/' + id + '/posts', { category: '日常', content })
  await p.goto(origin)
  await card(body).waitFor()
  const source = card(body).locator('.content')
  const hrefs = await source.locator('a').evaluateAll((list) => list.map((el) => el.getAttribute('href')))
  assert.deepEqual(hrefs, [external, link(9)])
  await source.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const box = await source.boundingBox()
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + 23, y: box.y + 11 }],
  })
  await p.waitForTimeout(860)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await wait()
  const result = {
    ms: await p.evaluate(() => Math.round(window.pressDuration)),
    pressed: await p.evaluate(() => presses),
    selection: (await selected()).length,
    opened: await detail.count(),
  }
  record('long press on body does not open the discussion', result.ms >= 600 && !result.opened, result)
  if (result.opened) await tap('关闭', detail)
  await p.evaluate(() => clipboardFixture('仅供本地测试'))
  await source.evaluate((el) => getSelection().selectAllChildren(el))
  await keyboard('Control+c')
  await p.evaluate(() => getSelection().removeAllRanges())
  await source.tap({ position: { x: 27, y: 12 } })
  await detail.waitFor()
  record('a subsequent short tap still opens the discussion', await detail.isVisible())
  await tap('关闭', detail)
  const rejected = await copy(second)
  await finish(rejected, false)
  record(
    'a current denial still explains manual selection',
    (await notices()).includes('请长按正文选择文字复制'),
  )
  const old = await copy(body)
  await switchTo(1)
  await finish(old, true)
  record(
    'late post clipboard confirmation stays out of another community',
    !(await p.getByText('已复制文字', { exact: true }).count()),
    { messages: (await notices()).length },
  )
  await switchTo(0)
  const previous = await copy(second)
  const current = await copy(body)
  await finish(current, true)
  await p.getByText('已复制文字', { exact: true }).first().waitFor()
  await finish(previous, false)
  record('older denial cannot overwrite newer copy status', (await notices()).includes('已复制文字'))
  const background = await copy(body)
  await tap('查看评论', card(body))
  await detail.locator('.conversation[aria-busy=false]').waitFor()
  const editor = detail.getByLabel('评论', { exact: true })
  await editor.fill('')
  await keyboard('Control+v')
  await wait()
  record('manual selection copies the full text with both links', (await editor.inputValue()) === body)
  await editor.fill('参考：旧链接。')
  const fixture = external + '\n' + link(9)
  await p.evaluate((text) => clipboardFixture(text), fixture)
  await editor.evaluate((el) => el.setSelectionRange(3, 6))
  await keyboard('Control+v')
  await wait()
  const expected = '参考：' + fixture + '。'
  record(
    'real plain-text paste preserves both external URL and room link',
    (await editor.inputValue()) === expected,
    { length: (await editor.inputValue()).length },
  )
  await finish(background, false)
  record(
    'late background result does not surface inside an unrelated editor',
    (await editor.inputValue()) === expected &&
      (await active(editor)) &&
      !(await detail.getByText('请长按正文选择文字复制', { exact: true }).count()),
  )
  await tap('发送', detail)
  await detail.locator('.reply').first().waitFor()
  const posted = await detail
    .locator('.reply .content a')
    .evaluateAll((list) => list.map((a) => a.getAttribute('href')))
  record(
    'published URLs retain their text and never auto-fetch external content',
    JSON.stringify(posted) === JSON.stringify(hrefs) && !blocked.length,
    { links: posted.length },
  )
  await tap('关闭', detail)
  await tap('查看评论', card(second))
  await detail.locator('.conversation[aria-busy=false]').waitFor()
  const draft = '原帖删除后仍需复制的文字。'
  await editor.fill(draft)
  const deleted = await p.request.delete(origin + '/api/communities/1/posts/1', {
    headers: { origin },
    data: {},
  })
  assert.equal(deleted.status(), 200)
  await tap('发送', detail)
  const draftField = detail.getByLabel('评论草稿', { exact: true })
  await draftField.waitFor()
  assert.equal(await draftField.inputValue(), draft)
  const lateDraft = await p.evaluate(() => tasks.length)
  await tap('复制草稿', detail)
  assert.ok(await p.evaluate(([i, t]) => tasks[i].text === t, [lateDraft, draft]))
  await tap('返回列表', detail)
  await tap('放弃', detail)
  await detail.waitFor({ state: 'detached' })
  await finish(lateDraft, true)
  record(
    'discarded draft receipt cannot surface after closing the editor',
    !(await p.getByText('已复制草稿', { exact: true }).count()),
  )
  await p.goto(link(9))
  await game.locator('.party-game').waitFor()
  for (const [target, label] of [
    [picker, 'picker'],
    [roster, 'roster'],
  ]) {
    const id = await beginRoom()
    await target.tap()
    await wait()
    assert.equal(await target.getAttribute('aria-expanded'), 'true')
    if (label === 'picker') await keyboard('ArrowRight')
    await finish(id, false)
    const open = (await target.getAttribute('aria-expanded')) === 'true'
    const focused = await active(target)
    record('delayed denial leaves the ' + label + ' open and focused', open && focused, { open, focused })
    await clean()
  }
  const stale = await beginRoom()
  await chooseRoom(p, 8)
  await roomPicker(p, 8).waitFor()
  await finish(stale, false)
  record('old-room denial never exposes the previous link', !(await fallback.count()))
  await zoom(2)
  await copyLink.focus()
  await wait()
  const manualId = await beginRoom(true)
  await finish(manualId, false)
  await manual.waitFor()
  await wait()
  const boxAtZoom = await zoomBox(manual)
  record(
    'permission fallback visible at 200 percent with the current link selected',
    boxAtZoom.inside && (await selected()) === link(8),
    boxAtZoom,
  )
  await keyboard('Control+c')
  await keyboard('Escape')
  await fallback.waitFor({ state: 'detached' })
  const returned = await zoomBox(copyLink)
  record(
    'Escape keeps room open and returns to visible copy control',
    (await game.isVisible()) && (await active(copyLink)) && returned.inside,
    returned,
  )
  await zoom(1)
  await p.setViewportSize({ width: 568, height: 260 })
  await wait()
  const denied = await beginRoom()
  await finish(denied, false)
  await manual.waitFor()
  const compact = await zoomBox(manual)
  record(
    'short landscape manual copy remains visible',
    compact.inside && (await selected()) === link(8),
    compact,
  )
  await picker.tap()
  await p.getByRole('listbox').waitFor()
  await keyboard('Escape')
  await p.getByRole('listbox').waitFor({ state: 'detached' })
  await roster.tap()
  await p.locator('.room-roster-panel').waitFor()
  await keyboard('Escape')
  await p.locator('.room-roster-panel').waitFor({ state: 'detached' })
  record(
    'dismiss picker and roster before the earlier manual copy panel',
    (await manual.isVisible()) && (await game.isVisible()),
  )
  await keyboard('Escape')
  await fallback.waitFor({ state: 'detached' })
  await p.setViewportSize({ width: 320, height: 540 })
  await tap('关闭', game)
  await tap('树洞广场')
  await tap('写树洞')
  const write = p.getByLabel('树洞正文', { exact: true })
  await write.focus()
  await keyboard('Control+v')
  await wait()
  record(
    'manual room-link copy pastes just the current URL into the post',
    (await write.inputValue()) === link(8),
    { length: (await write.inputValue()).length },
  )
  await tap('关闭', p.locator('.write-dialog'))
  await tap('放弃', p.locator('.write-dialog'))
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  server.close()
}
