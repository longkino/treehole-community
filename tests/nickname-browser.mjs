// Two separate browser sessions, two communities, no real credentials or network.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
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
const errors = []
const writes = []
const names = ['溪边茶座', '山里邮局']
const user = ['private-mobile-login', 'private-desktop-login']
const notes = ['今天喝什么', '沿途的风景']
const paths = ['/communities/1', '/communities/2']
const card = (page, content) => page.locator('.feed .post').filter({ hasText: content })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const modal = (page) => page.getByRole('dialog', { name: '修改昵称' })
const input = (page) => modal(page).getByLabel('昵称', { exact: true })
const writer = (page, content, name) =>
  card(page, content).locator('.writer-name').filter({ hasText: name }).waitFor()

async function page(mobile) {
  const p = await browser.newPage({
    viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 800 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  p.on('pageerror', (error) => errors.push(error.name))
  p.on('request', (r) => {
    if (r.url().endsWith('/nickname') && r.method() === 'POST') writes.push(r.postDataJSON().nickname)
  })
  p.setDefaultTimeout(10000)
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  return p
}

async function api(page, path, data) {
  const r = await page.request.fetch(origin + '/api' + path, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { origin },
  })
  assert.equal(r.status(), 200, path)
  return r.json()
}

async function open(page) {
  const method = page.viewportSize().width < 600 ? 'tap' : 'click'
  await button(page, '个人菜单')[method]()
  await button(page, '修改昵称')[method]()
  await input(page).waitFor()
}
async function save(page, nickname) {
  await input(page).fill(nickname)
  if (page.viewportSize().width < 600) await button(modal(page), '保存昵称').tap()
  else await input(page).press('Enter')
  await modal(page).waitFor({ state: 'hidden' })
}
async function enter(page, index) {
  await button(page, '切换社区').click()
  await button(page.locator('.communities'), names[index]).click()
  await card(page, notes[index]).waitFor()
  assert.equal(await card(page, notes[1 - index]).count(), 0)
}
async function anonymousAndFits(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const visible = await page
    .locator('body')
    .evaluate((body) =>
      [body.innerText, ...Array.from(body.querySelectorAll('[data-hint]'), (node) => node.dataset.hint)].join(
        ' ',
      ),
    )
  for (const login of user) assert.ok(!visible.includes(login))
}

try {
  const phone = await page(true)
  const desktop = await page(false)
  await api(phone, '/register', {
    username: user[0],
    password: creationCode(),
    avatar: 1,
    inviteCode: grant,
    communityName: names[0],
  })
  const { code } = await api(phone, paths[0] + '/invite')
  await api(desktop, '/register', { username: user[1], password: creationCode(), avatar: 1, inviteCode: code })
  await api(phone, '/communities/join', { code: await createInvitation(browser, origin, extraGrant, names[1]) })
  await api(desktop, '/communities/join', await api(phone, paths[1] + '/invite').then(({ code }) => ({ code })))
  const extra = '几点散步'
  const reply = '傍晚吧'
  await api(phone, paths[0] + '/posts', { content: notes[0], category: '分享' })
  const { post } = await api(desktop, paths[0] + '/posts', { content: extra, category: '日常' })
  await api(phone, paths[0] + '/posts/' + post.id + '/comments', { content: reply })
  await api(desktop, paths[1] + '/posts', { content: notes[1], category: '日常' })
  const before = (await api(phone, '/me')).communities
  const others = (await api(desktop, '/me')).communities
  for (const [i, member] of before.entries()) {
    assert.ok(member.nickname?.trim())
    assert.ok(others[i].nickname?.trim())
    assert.notEqual(member.nickname, others[i].nickname)
  }
  await Promise.all([phone.goto(origin), desktop.goto(origin)])
  await writer(phone, notes[0], before[0].nickname)
  await writer(desktop, notes[0], before[0].nickname)
  const chosen = '春天Tea'
  await open(phone)
  assert.equal(await input(phone).inputValue(), before[0].nickname)
  await anonymousAndFits(phone)
  assert.ok(await button(modal(phone), '保存昵称').isDisabled())
  for (const [invalid, message] of [
    ['    ', '请输入有效的昵称'],
    ['\u200b\u200c', '请输入有效的昵称'],
    ['🍀'.repeat(17), '昵称最多 16 个字符'],
  ]) {
    await input(phone).fill(invalid)
    await button(modal(phone), '保存昵称').tap()
    await modal(phone).getByRole('alert').filter({ hasText: message }).waitFor()
    assert.equal(await input(phone).getAttribute('aria-invalid'), 'true')
  }
  assert.deepEqual(writes, [])
  await save(phone, '  ' + chosen + '  ')
  await writer(phone, notes[0], chosen)
  await button(desktop, '刷新树洞').click()
  await writer(desktop, notes[0], chosen)
  await button(desktop, '通知').click()
  const notice = desktop.locator('.notification-item').filter({ hasText: reply })
  await notice.filter({ hasText: chosen }).waitFor()
  await anonymousAndFits(desktop)
  await notice.click()
  const detail = desktop.locator('.detail-dialog')
  await detail
    .locator('.reply')
    .filter({ hasText: reply })
    .locator('.writer-name')
    .filter({ hasText: chosen })
    .waitFor()
  await button(detail, '关闭').click()
  console.log('PASS automatic names, mobile rename and updated earlier post, comment and inbox')

  await open(desktop)
  await input(desktop).fill('春天ＴＥＡ')
  await button(modal(desktop), '保存昵称').click()
  await modal(desktop).getByText('这个昵称在本社区已被使用').waitFor()
  assert.equal((await api(desktop, '/me')).communities[0].nickname, others[0].nickname)
  const long = '山风吹过小院门前有一只打盹的花猫'
  assert.equal([...long].length, 16)
  await save(desktop, long)
  await writer(desktop, extra, long)
  await button(phone, '刷新树洞').tap()
  await writer(phone, extra, long)
  await anonymousAndFits(phone)
  await button(card(phone, extra), '查看评论').tap()
  const mobileThread = phone.locator('.detail-dialog')
  await mobileThread.locator('.reply').filter({ hasText: chosen }).waitFor()
  await anonymousAndFits(phone)
  await button(mobileThread, '关闭').tap()
  console.log('PASS case and width collision, retry, keyboard save and 16-character name on a 320px screen')

  await Promise.all([enter(phone, 1), enter(desktop, 1)])
  await writer(phone, notes[1], others[1].nickname)
  await open(desktop)
  await save(desktop, chosen)
  await phone.reload()
  await writer(phone, notes[1], chosen)
  await open(phone)
  assert.equal(await input(phone).inputValue(), before[1].nickname)
  await input(phone).fill('放弃这次编辑')
  await phone.keyboard.press('Escape')
  await modal(phone).waitFor({ state: 'hidden' })
  await enter(phone, 0)
  await writer(phone, notes[0], chosen)
  await writer(phone, extra, long)
  await anonymousAndFits(phone)
  const after = (await api(phone, '/me')).communities
  assert.deepEqual(
    after.map((c) => c.alias),
    before.map((c) => c.alias),
  )
  assert.deepEqual(
    after.map((c) => c.nickname),
    [chosen, before[1].nickname],
  )
  assert.deepEqual(
    (await api(desktop, '/me')).communities.map((c) => c.nickname),
    [long, chosen],
  )
  assert.deepEqual(
    writes.map((v) => v.trim()),
    [chosen, '春天ＴＥＡ', long, chosen],
  )
  assert.deepEqual(errors, [])
  console.log('PASS community-scoped name reuse, cancellation, alias stability and privacy after reload')
} finally {
  await browser.close()
  server.close()
}
