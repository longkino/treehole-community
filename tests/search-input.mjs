// Isolated HTTP + Chromium. Only the browser clock advances during the idle and retry checks.
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'

const grant = creationCode()
const extraGrant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant, extraGrant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const mobile = !process.argv.includes('--desktop')
const page = await browser.newPage({
  viewport: mobile ? { width: 360, height: 740 } : { width: 1200, height: 800 },
  hasTouch: mobile,
  isMobile: mobile,
  locale: 'zh-CN',
})
page.setDefaultTimeout(22000)
const errors = [],
  queries = []
let limited = false
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const click = (name) => button(name).evaluate((el) => el.click())
const input = page.getByLabel('搜索树洞', { exact: true })
const focused = (locator) => locator.evaluate((el) => document.activeElement === el)
const cdp = await page.context().newCDPSession(page)
const compose = (text) =>
  cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
const commit = (text) => cdp.send('Input.insertText', { text })
page.on('pageerror', (e) => errors.push(e.message))
await page.route('**/*', (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== origin) return route.abort()
  if (route.request().method() === 'GET' && url.pathname.endsWith('/posts')) {
    queries.push(url.searchParams.get('q'))
    if (limited)
      return route.fulfill({ status: 429, headers: { 'Retry-After': '90' }, json: { error: '请稍后重试' } })
  }
  return route.continue()
})
await page.addInitScript(() => {
  const fetch = window.fetch
  const pending = new Set()
  window.fetch = (...args) => {
    const call = fetch(...args)
    const body = call.then((res) => res.clone().text()).catch(() => {})
    pending.add(body)
    body.finally(() => pending.delete(body))
    return call
  }
  window.flushRequests = async () => {
    while (pending.size) await Promise.all([...pending])
  }
})
async function settle() {
  await page.waitForTimeout(30)
  await page.evaluate(() => window.flushRequests())
  await page.waitForTimeout(30)
}
async function advance(ms) {
  while (ms > 0) {
    const step = Math.min(10_000, ms)
    await page.clock.fastForward(step)
    await settle()
    ms -= step
  }
}
async function check(label, expected) {
  await settle()
  assert.deepEqual(queries.splice(0), expected, label)
}
async function post(path, data) {
  const response = await page.request.post(origin + '/api/' + path, { headers: { origin }, data })
  assert.equal(response.status(), 200)
  return response.json()
}
async function shortcut() {
  await page.keyboard.press('/')
  await page.clock.runFor(50)
  assert.ok(await focused(input))
}
try {
  const owner = await post('register', {
    username: 'local-search',
    password: creationCode(),
    avatar: 3,
    inviteCode: grant,
    communityName: '搜索实测',
  })
  const id = owner.communities[0].id
  const path = 'communities/' + id + '/posts'
  await post(path, { content: '今天在树洞里面写下清晨雨声 Hello ABC _% 。', category: '日常' })
  await post(path, { content: '这是一条其他文章。', category: '日常' })
  const other = await post('communities/join', {
    code: await createInvitation(browser, origin, extraGrant, '第二个社区'),
  })
  await post('communities/' + other.community.id + '/posts', { content: '只在第二个社区', category: '日常' })
  await page.addInitScript((id) => localStorage.setItem('treehole-community', String(id)), id)
  await page.clock.install({ time: new Date() })
  await page.goto(origin)
  await page.locator('.post').first().waitFor()
  if (mobile) await button('打开搜索').tap()
  else await page.keyboard.press('/')
  await input.waitFor()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1200))
  assert.ok(await focused(input))
  await check('one initial feed', [''])
  assert.equal(await input.getAttribute('enterkeyhint'), 'search')
  for (const text of ['s', 'sh', 'shu', "shu'd", "shu'do", "shu'don", "shu'dong"]) {
    await compose(text)
    await advance(550)
  }
  await check('no partial pinyin', [])
  await commit('树洞')
  await advance(500)
  await check('one committed query', ['树洞'])
  assert.equal(await page.locator('.post').count(), 1)
  await advance(180_000)
  await check('stable results for three minutes', [])
  await page.keyboard.press('Enter')
  await check('explicit repeat after idle', ['树洞'])
  await input.fill('  清晨雨  ')
  await page.keyboard.press('Enter')
  await check('immediate trimmed Enter', ['清晨雨'])
  await advance(1000)
  await check('no delayed duplicate', [])
  await input.focus()
  await page.keyboard.press('Enter')
  await check('repeat without waiting', ['清晨雨'])
  console.log('PASS IME composition, explicit search, automatic search and 180s idle')
  for (const term of ['清', 'abc', '_%']) {
    await input.fill(term)
    await advance(500)
    await check('substring ' + term, [term])
    assert.equal(await page.locator('.post').count(), 1)
  }
  await compose('yu')
  await page.keyboard.press('Escape')
  await advance(550)
  await check('IME Escape keeps the current results', [])
  assert.ok(await focused(input))
  assert.ok((await input.inputValue()).startsWith('_%'))
  await compose('')
  await page.keyboard.press('Escape')
  await advance(500)
  await check('regular Escape clears the query', [''])
  assert.equal(await input.inputValue(), '')
  if (mobile) assert.ok(await focused(button('打开搜索')))
  await advance(65_000)
  await check('no feed polling after clearing', [])
  await shortcut()
  await check('idle shortcut does not refresh the previous list', [])
  limited = true
  await input.fill('清晨')
  await advance(500)
  await check('first limited search', ['清晨'])
  await page.getByText('请稍后重试', { exact: true }).waitFor()
  const retry = page.locator('.feed .empty button')
  await retry.evaluate((button) => button.click())
  await settle()
  for (const word of ['清', '晴天', '雨声']) {
    await input.fill(word)
    await advance(500)
  }
  await page.keyboard.press('Enter')
  await advance(500)
  console.log('Search requests during 429 after retry, 3 edits, Enter', queries.length)
  await check('edits reuse the search cooldown', [])
  assert.ok(await retry.isDisabled())
  await advance(78000)
  await check('respects Retry-After', [])
  limited = false
  await advance(10000)
  await check('deadline does not trigger an automatic search', [])
  assert.ok(await retry.isEnabled())
  await retry.click()
  await check('manual retry uses latest query once', ['雨声'])
  await advance(90000)
  await check('stops polling after success', [])
  await page.context().setOffline(true)
  await input.fill('清晨')
  await advance(500)
  await check('offline search waits', [])
  await page.context().setOffline(false)
  await page.locator('.post').first().waitFor()
  await check('reconnected search', ['清晨'])
  console.log('PASS literal matching, Escape, 429 backoff and reconnect')
  await click('清空搜索')
  await advance(500)
  await check('clear button', [''])
  await click('摸鱼游戏')
  await page.locator('.game-library').waitFor()
  await shortcut()
  await input.fill('树洞')
  await advance(500)
  await check('no unfiltered feed when searching from games', ['树洞'])
  await input.fill('正在输入')
  await click('切换社区')
  await click('第二个社区')
  await advance(1000)
  await check('cancel pending search across communities', [''])
  await page.locator('.posts').getByText('只在第二个社区', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '')
  console.log('PASS clear, game lobby and community switch', mobile ? 'mobile' : 'desktop')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.close()
}
