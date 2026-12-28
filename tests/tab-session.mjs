// Separate pages of one Chromium profile share the login cookie. All identities,
// posts and messages exist only for this test's loopback server.
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const A = { username: 'local-tab-one', password: creationCode() }
const B = { username: 'local-tab-two', password: creationCode() }
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => button(p, name).click()
const loginEntry = (p) => p.locator('.entry-login')
const post = (p) => p.locator('.feed .post').first()
const failures = []
const issues = []
function verify(value, label) {
  if (!value) failures.push(label)
  console.log(value ? 'PASS' : 'FAIL', label)
}
async function api(actor, path, data) {
  const result = await actor.request.fetch(origin + '/api/' + path, {
    headers: { origin },
    data,
    method: data ? 'POST' : 'GET',
    maxRedirects: 0,
  })
  assert.equal(result.status(), 200, path)
  return result.json()
}
async function openPage(ctx) {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => issues.push(e.name))
  // A draft normally prompts on native navigation. Treat any such prompt
  // as "stay on this page" and verify the session transition still completes.
  page.on('dialog', async (d) => {
    if (d.type() !== 'beforeunload') issues.push(d.type())
    await d.dismiss()
  })
  await page.goto(origin)
  await post(page).waitFor()
  return page
}
async function write(p, kind, text) {
  const reply = kind === 'reply'
  await click(p, reply ? '查看评论' : '写树洞')
  const field = p.getByLabel(reply ? '评论' : '树洞正文', { exact: true })
  if (reply) await p.locator('.conversation[aria-busy=false]').waitFor()
  await field.click()
  await field.fill(text)
  await button(p, reply ? '发送' : '匿名发布').waitFor()
}
async function login(p, account) {
  await click(p, '已有账号，去登录')
  await p.getByPlaceholder('输入用户名').fill(account.username)
  await p.getByPlaceholder('输入密码').fill(account.password)
  await click(p, '登录')
  await post(p).waitFor()
}
async function logout(p) {
  await click(p, '个人菜单')
  await click(p, '退出登录')
  await loginEntry(p).waitFor()
}
async function atGate(p) {
  return loginEntry(p)
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
}
async function sessionPages(noChannel, run) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1100, height: 820 } })
  context.setDefaultTimeout(25000)
  try {
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    if (noChannel)
      await context.addInitScript(() => Object.defineProperty(window, 'BroadcastChannel', { value: undefined }))
    await api(context, 'login', A)
    const first = await openPage(context)
    const second = await openPage(context)
    await first.bringToFront()
    await run(first, second)
  } finally {
    await context.close()
  }
}
try {
  const seed = await browser.newContext()
  const owner = await api(seed, 'register', {
    ...A,
    inviteCode: grant,
    avatar: 4,
    communityName: '本机标签测试',
  })
  const group = owner.communities[0]
  const path = 'communities/' + group.id
  const invitation = await api(seed, path + '/invite')
  const sample = await api(seed, path + '/posts', { content: '用于本地评论的示例', category: '日常' })
  await api(seed, 'logout', {})
  const other = await api(seed, 'register', { ...B, inviteCode: invitation.code, avatar: 4 })
  const member = other.communities[0]
  assert.notEqual(member.alias, group.alias)
  await seed.close()

  for (const noChannel of [false, true]) {
    const mode = noChannel ? 'no BroadcastChannel' : 'normal events'
    await sessionPages(noChannel, async (old, peer) => {
      let profiles = 0
      old.on('request', (request) => {
        if (request.url() === origin + '/api/me') profiles++
      })
      const text = '仅供测试的旧草稿'
      await write(old, 'post', text)
      await peer.bringToFront()
      await logout(peer)
      const cleared = await atGate(old)
      verify(
        cleared && !(await old.locator('.feed,textarea').count()),
        mode + ': logout clears private page without a stuck loading state',
      )
      verify(profiles === 0, mode + ': no profile read needed on sign-out')
      await login(peer, B)
      const refreshed = await post(old)
        .waitFor({ timeout: 10000 })
        .then(
          () => true,
          () => false,
        )
      const clean = refreshed && !(await old.locator('textarea').count())
      if (clean) await click(old, '个人菜单')
      const switched = clean && (await old.locator('.profile').innerText()).includes('#' + member.alias)
      verify(switched, mode + ': second login has the right anonymous profile and no previous draft')
      verify(profiles === 1, mode + ': one profile read even if both session events arrive')
      assert.equal((await api(peer, 'me')).user.username, B.username)
    })
  }

  // No tab receives a browser message when the session is replaced by an
  // ordinary HTTP login outside the UI. Exercise the old page before any poll
  // can refresh it. This also covers a missed or delayed cross-tab event.
  for (const action of ['reply', 'post', 'logout']) {
    await sessionPages(false, async (old, peer) => {
      const text = '仅用于测试的内容' + action
      if (action !== 'logout') await write(old, action, text)
      else {
        await click(old, '个人菜单')
        assert.ok((await old.locator('.profile').innerText()).includes('#' + group.alias))
      }
      await api(peer, 'login', B)
      assert.equal((await api(peer, 'me')).user.username, B.username)
      const submit = action === 'logout' ? '退出登录' : action === 'reply' ? '发送' : '匿名发布'
      const completed = old
        .waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).origin === origin, {
          timeout: 15000,
        })
        .catch(() => null)
      await click(old, submit)
      const response = await completed
      await response?.finished()
      verify(response?.status() === 401, action + ': server rejects the outdated tab')
      const cleared = await atGate(old)
      const profile = await api(peer, 'me')
      verify(profile.user?.username === B.username, action + ': stale action cannot log out the next account')
      if (action !== 'logout') {
        const rows =
          action === 'reply'
            ? (await api(peer, path + '/posts/' + sample.post.id)).comments
            : (await api(peer, path + '/posts')).posts
        verify(
          !rows.some((r) => r.content === text),
          action + ': old draft never reaches the server as a new post or reply',
        )
      }
      verify(
        cleared && !(await old.locator('.feed,textarea').count()),
        action + ': old page drops private content after a session change',
      )
      if (action === 'post' && profile.user?.username === B.username) {
        await peer.reload()
        await post(peer).waitFor()
        const current = '当前账号的正常动态'
        await write(peer, 'post', current)
        // Cancelling an ordinary reload should leave the current editor usable.
        const prompt = peer.waitForEvent('dialog')
        await peer.evaluate(() => {
          setTimeout(() => location.reload(), 0)
        })
        assert.equal((await prompt).type(), 'beforeunload')
        assert.equal(await peer.getByLabel('树洞正文').inputValue(), current)
        await click(peer, '匿名发布')
        await peer.getByText(current, { exact: true }).first().waitFor()
        const row = (await api(peer, path + '/posts')).posts.find((r) => r.content === current)
        verify(
          row?.mine && row.alias === member.alias,
          'fresh account can still publish with its own anonymous profile',
        )
      }
    })
  }

  await sessionPages(false, async (old, peer) => {
    const roomLink = (n) => '#play/' + group.id + '/party/' + n
    let attempts = 0
    let frames = 0
    old.on('websocket', (ws) => {
      attempts++
      ws.on('framereceived', () => frames++)
    })
    await api(peer, 'login', B)
    const scores = await api(peer, path + '/scores')
    await old.evaluate((hash) => {
      location.hash = hash
    }, roomLink(8))
    const cleared = await atGate(old)
    // Wait beyond the full 800 + 1800 + 4000 ms reconnect budget.
    await old.waitForTimeout(7500)
    verify(
      cleared && !(await old.locator('.feed,.game-dialog,.communities').count()),
      'game: session mismatch clears the old room and community',
    )
    verify(attempts === 1 && frames === 0, 'game: no data or automatic retries on account change')
    assert.equal((await api(peer, 'me')).user?.username, B.username)
    assert.deepEqual((await api(peer, path + '/rooms')).rooms, [])
    assert.deepEqual(await api(peer, path + '/scores'), scores)

    // A clean load can use the exact room just requested and a second seat.
    for (const [page, n] of [
      [peer, 8],
      [old, 9],
    ]) {
      await page.goto('about:blank')
      await page.goto(origin + '/' + roomLink(n))
      await page.locator('.party-game').waitFor()
      assert.ok((await page.locator('.team .self').getAttribute('data-hint')).includes('#' + member.alias))
    }
    const { rooms } = await api(peer, path + '/rooms')
    assert.deepEqual(rooms.map((r) => r.room).sort(), [8, 9])
    assert.deepEqual(await api(peer, path + '/scores'), scores)
    verify(
      rooms.every((r) => r.count === 1),
      'game: both seats available, score unchanged',
    )
  })
  assert.deepEqual(issues, [])
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
  server.close()
}
