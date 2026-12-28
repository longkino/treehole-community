// Real loopback app and SQLite data; compare an unmodified build with --baseline.
// Run node tests/thread-browser.mjs after a local build for strict checks.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const baseline = process.argv.includes('--baseline')
const width = Number(process.env.THREAD_WIDTH || 375)
const dir = mkdtempDisposableSync(join(tmpdir(), 'local-discussion-'))
const grant = creationCode(),
  dbPath = join(dir.path, 'test.sqlite')
const server = createLocalServer({ dbPath, creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const db = new DatabaseSync(dbPath)
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const page = await browser.newPage({
  locale: 'zh-CN',
  isMobile: true,
  hasTouch: true,
  viewport: { width, height: 740 },
})
page.setDefaultTimeout(30000)
await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
await page.clock.install()
const events = [],
  errors = [],
  failures = [],
  pending = new Set()
const log = (label, data) => console.log(label, JSON.stringify(data))
const check = (value, label) => {
  if (!value) failures.push(label)
  console.log(value ? 'PASS' : 'FAIL', label)
}
page.on('pageerror', (err) => errors.push(err.name))
page.on('requestfinished', (req) => {
  const url = new URL(req.url())
  if (!url.pathname.startsWith('/api/communities/1/')) return
  const task = (async () => {
    const res = await req.response(),
      data = await res.body(),
      sizes = await req.sizes()
    const body = data.length ? JSON.parse(data.toString()) : {}
    const path =
      url.pathname.replace('/api/communities/1/', '') +
      (url.searchParams.has('badge') ? '?badge' : url.searchParams.has('unread') ? '?unread' : '')
    const rows = Array.isArray(body.comments) ? body.comments.length : 0
    events.push({
      path: req.method() + ' ' + path,
      rows,
      bytes: data.length,
      sent: sizes.requestHeadersSize + sizes.requestBodySize,
      status: res.status(),
    })
  })().catch((err) => errors.push(err.name))
  pending.add(task)
  task.finally(() => pending.delete(task))
})
const pause = async () => {
  await page.waitForTimeout(250)
  await Promise.all([...pending])
}
function report(label, from) {
  const group = events.slice(from)
  log(label, {
    requests: group.map((x) => x.path),
    comments: group.reduce((s, r) => s + r.rows, 0),
    json: group.reduce((s, r) => s + r.bytes, 0),
    sent: group.reduce((s, r) => s + r.sent, 0),
  })
}
const tap = async (name) => page.getByRole('button', { name, exact: true }).first().tap()
const badge = async () => Number((await page.locator('.notifications-count').allTextContents())[0] || 0)
const prefix = (i) => '留言' + String(i).padStart(4, '0')
const id = (i) => 1000 + i * 2
const deletion = page.locator('.detail-dialog [role=status]').filter({ hasText: '通知里的评论已被删除' })
const entry = (i) =>
  page
    .locator('.notification-item')
    .filter({ hasText: prefix(i) })
    .first()
const text = (i) =>
  prefix(i) +
  ' · ' +
  ['周末在小溪边野餐', '去山间的小径走路', '看桥上的那片晚霞', '等晴天去植物园吧'][i % 4] +
  '。如果下雨就带一壶热茶，找个安静的地方慢慢聊天。几点钟出发比较好？'
async function api(actor, path, data) {
  const r = await actor.request.fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
    maxRedirects: 0,
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}
async function seed() {
  const friend = await browser.newContext()
  await api(page, 'register', {
    username: 'local-author',
    password: creationCode(),
    avatar: 1,
    inviteCode: grant,
    communityName: '山林组',
  })
  const { code } = await api(page, 'communities/1/invite')
  await api(friend, 'register', {
    username: 'local-friend',
    password: creationCode(),
    avatar: 4,
    inviteCode: code,
  })
  await api(page, 'communities/1/posts', {
    content: '从公园散步到河边',
    category: '日常',
  })
  db.exec('PRAGMA foreign_keys=ON;BEGIN')
  // IDs differ from notification IDs and positions, and are not consecutive.
  const insert = db.prepare('INSERT INTO comments(id,post_id,user_id,content,created_at) VALUES (?,1,2,?,?)')
  for (let i = 1; i <= 500; i++) insert.run(id(i), text(i), Date.now() - (500 - i) * 100)
  db.prepare('UPDATE notifications SET is_read=1 WHERE comment_id IS NULL OR comment_id NOT IN (?,?)').run(
    id(497),
    id(7),
  )
  db.exec('COMMIT')
  assert.equal(db.prepare('SELECT reply_count FROM posts WHERE id=1').get().reply_count, 500)
  assert.equal(db.prepare('SELECT count(*) n FROM notifications WHERE visible=1 AND is_read=0').get().n, 2)
  return friend
}
async function geometry(value) {
  return page.evaluate((value) => {
    const box = document.querySelector('.conversation'),
      b = box.getBoundingClientRect()
    const replies = Array.from(box.querySelectorAll('.reply .content'))
    const target = replies.find((r) => r.textContent.includes(value))?.getBoundingClientRect()
    const visible = (r) =>
      Math.min(r.bottom, b.bottom, innerHeight) - Math.max(r.top, b.top, 0) >
      0.6 * Math.min(r.height, box.clientHeight)
    return {
      visible: !!target && visible(target),
      count: replies.length,
      elements: box.querySelectorAll('*').length,
      screens: Math.round(box.scrollHeight / box.clientHeight),
      overflow: box.scrollWidth - box.clientWidth,
      first: replies.find((r) => visible(r.getBoundingClientRect()))?.textContent.slice(0, 6),
    }
  }, value)
}
async function target(value, label) {
  await page.locator('.conversation[aria-busy=false]').waitFor()
  await pause()
  let result = await geometry(value)
  for (let i = 0; i < 10 && !result.visible; i++) {
    await page.waitForTimeout(190)
    result = await geometry(value)
  }
  log(label, result)
  check(result.visible, label + ' visible without manual scrolling')
  check(result.overflow <= 1, label + ' fits mobile width')
}
async function openNotice(i, withdrawBy) {
  await tap('通知')
  await page.locator('.notification-item').first().waitFor()
  await pause()
  for (let round = 0; round < 15 && !(await entry(i).count()); round++) {
    const more = page
      .locator('.notifications-panel button:not(.notification-item)')
      .filter({ hasText: /未读|更早|加载更多|更多通知|查看全部/ })
      .first()
    if (!(await more.count())) break
    const unread = (await more.innerText()).includes('未读')
    await more.tap()
    if (unread)
      await entry(i)
        .waitFor({ timeout: 4000 })
        .catch(() => {})
    await pause()
    if (unread) break
  }
  const available = await entry(i).count()
  log('inbox ' + i, {
    badge: await badge(),
    dots: await page.locator('.notification-dot').count(),
    items: await page.locator('.notification-item').count(),
    available,
  })
  check(available === 1, 'unread comment ' + i + ' reachable')
  if (!available) return false
  const start = events.length
  if (withdrawBy) {
    // Withdraw after the recipient marks the notification read, before the targeted GET reaches SQLite.
    const path = origin + '/api/communities/1/posts/1'
    await page.route(
      path + '?targetComment=' + id(i),
      async (route) => {
        const response = await withdrawBy.request.delete(path + '/comments/' + id(i), {
          headers: { origin },
          data: {},
        })
        assert.equal(response.status(), 200)
        await route.continue()
      },
      { times: 1 },
    )
  }
  await entry(i).tap()
  if (withdrawBy) {
    await page.locator('.conversation[aria-busy=false]').waitFor()
    await pause()
    assert.equal(await page.locator('.reply-target').count(), 0)
    assert.equal(await page.locator('[data-reply="' + id(i) + '"]').count(), 0)
    const visible = await deletion.evaluateAll((items) => {
      const rect = items[0]?.getBoundingClientRect()
      return items.length === 1 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight
    })
    check(visible, 'withdrawn notification ' + i + ' visibly explained')
    check(
      events.slice(start).filter((item) => item.path === 'GET posts/1').length === 1,
      'no extra detail lookup for withdrawn comment ' + i,
    )
  } else {
    await target(prefix(i), 'notification target ' + i)
    check(!(await deletion.count()), 'existing reply is not marked deleted')
  }
  report('notification jump ' + i, start)
  return true
}
async function respond(value) {
  await page.locator('.conversation').evaluate((el) => {
    el.scrollTop = 0
  })
  await page.getByLabel('评论', { exact: true }).fill(value)
  const start = events.length
  await tap('发送')
  await page.waitForFunction(() => document.querySelector('.comment-form textarea')?.value === '')
  await target(value, 'own reply')
  await pause()
  report('own reply', start)
  check((await geometry(value)).visible, 'own reply still visible after refresh')
}
async function measure() {
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1500))
  await pause()
  const start = events.length
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.dispatchEvent(new WheelEvent('wheel')))
    await page.clock.fastForward(20010)
    await pause()
    await page.evaluate(() => document.querySelector('.conversation').scrollHeight)
    await pause()
  }
  report('60s unchanged active discussion', start)
  await page.clock.resume()
}
try {
  const friend = await seed()
  await page.goto(origin)
  await page.locator('.feed .post').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await pause()
  await page.locator('.notifications-count').waitFor()
  check((await badge()) === 2, 'two unread comments')
  if (await openNotice(497)) {
    check((await badge()) === 1, 'one unseen old notification remains')
    await measure()
    await respond('河边出发，记得带伞')
    await tap('关闭')
  }
  if (await openNotice(7)) {
    check((await badge()) === 0, 'old notification marked read')
    await respond('在旧讨论上写的新回复')
    await tap('关闭')
  }
  if (!baseline) {
    db.prepare('UPDATE notifications SET is_read=0 WHERE comment_id IN (?,?)').run(id(63), id(125))
    assert.ok(await openNotice(125, friend))
    await tap('查看后续评论')
    await page
      .locator('.reply .content')
      .filter({ hasText: prefix(137) })
      .waitFor()
    check(!(await deletion.count()), 'page turn clears withdrawn notification')
    await tap('关闭')
    assert.ok(await openNotice(63, friend))
    await respond('原来的留言没看到，周末还一起散步吗？')
    check(!(await deletion.count()), 'posting a reply clears withdrawn notification')
    await tap('关闭')
  }
  await friend.close()
  await pause()
  const details = events.filter((x) => x.path.startsWith('GET posts/'))
  log('per-request detail', details)
  check(
    details.length > 0 && details.every((x) => x.rows <= 40),
    'no detail response includes more than 40 replies',
  )
  assert.deepEqual(errors, [])
  if (!baseline) assert.deepEqual(failures, [])
} finally {
  await browser.close()
  server.close()
  db.close()
  dir.remove()
}
