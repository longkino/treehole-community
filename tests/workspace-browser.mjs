// Run against a fresh build. Only ephemeral accounts in a loopback SQLite database.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { checkCustom } from './custom-controls.mjs'
import { creationCode } from './invite-fixtures.mjs'
import { createInvitation } from './ui-join-fixtures.mjs'

const grants = [creationCode(), creationCode()]
const credentials = { username: 'local-' + creationCode().slice(0, 10), password: creationCode() }
const primary = '河畔书房'
const secondary = '山野研究所'
const note = '今天路上遇见一只橘猫，它一路跟着我走到了家门口。'
const other = '山里的花开了，周末去散步吧。'
const snapshots = process.env.WORKSPACE_PREVIEW ? await mkdtemp('/tmp/treehole-workspace-') : null
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const server = createLocalServer({ dbPath: ':memory:', creationCodes: grants })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first()
const posts = (page, content) => page.locator('.feed .post').filter({ hasText: content }).first()
let phase = 'creating the two isolated communities'

async function seed() {
  const context = await browser.newContext()
  const post = async (path, data) => {
    const r = await context.request.post(origin + '/api/' + path, { headers: { origin }, data })
    assert.equal(r.status(), 200, path)
    return r.json()
  }
  const profile = await post('register', {
    ...credentials,
    inviteCode: grants[0],
    avatar: 3,
    communityName: primary,
  })
  const first = 'communities/' + profile.communities[0].id + '/posts'
  for (const [content, category] of [
    ['正在看一本关于海洋的书。你们最近有什么好书推荐吗？', '提问'],
    ['周五傍晚的天气很好，适合去公园走走。', '分享'],
    [note, '日常'],
  ])
    await post(first, { content, category })
  const code = await createInvitation(browser, origin, grants[1], secondary)
  const { community } = await post('communities/join', { code })
  await post('communities/' + community.id + '/posts', { content: other, category: '分享' })
  await context.close()
}

async function inspect(page, label) {
  await checkCustom(page)
  await page.evaluate(() => document.fonts.ready)
  if (snapshots)
    await page.screenshot({
      path: snapshots + '/' + label + '.png',
      animations: 'disabled',
      mask: [page.locator('input:not(:placeholder-shown), .code-field')],
    })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label)
}

async function exercise(mobile) {
  const device = mobile ? 'mobile' : 'desktop'
  phase = device + ' guest gate'
  const viewport = mobile ? { width: 320, height: 568 } : { width: 1440, height: 900 }
  const page = await browser.newPage({
    viewport,
    hasTouch: mobile,
    isMobile: mobile,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(12000)
  const errors = []
  let feedReads = 0
  const localText = '便签内临时记录 周五午休'
  page.on('pageerror', (err) => errors.push(err.name))
  page.on('request', (req) => {
    if (req.url().includes(encodeURIComponent(localText)) || req.postData()?.includes(localText))
      errors.push('private note sent to server')
    if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/posts')) feedReads++
  })
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const activate = async (name, scope = page) => {
    const element = button(scope, name)
    if (mobile) await element.tap()
    else await element.click()
  }
  const community = button(page, '切换社区')
  async function switchTo(name) {
    await activate('切换社区')
    await activate(name, page.locator('.communities .popover'))
    await community.filter({ hasText: name }).waitFor()
  }
  const gate = async () => {
    await page.getByLabel('邀请码', { exact: true }).waitFor()
    assert.equal(await page.locator('.feed, .game-library, .post, .communities').count(), 0)
    const body = await page.locator('body').innerText()
    assert.ok([primary, secondary, note, other].every((text) => !body.includes(text)))
  }
  await page.goto(origin)
  await gate()
  await inspect(page, device + '-entry')
  if (!mobile) {
    await activate('新对话')
    await page.locator('.entry-code input:focus').waitFor()
    await activate('获取邀请码')
    const help = page.getByRole('dialog', { name: '获取邀请码' })
    await activate('返回输入邀请码', help)
    await gate()
  }
  await page.getByLabel('邀请码', { exact: true }).fill(creationCode())
  await activate('验证邀请码')
  await page.getByRole('alert').first().waitFor()
  await gate()
  assert.equal(feedReads, 0)
  phase = device + ' login'
  await activate('已有账号，去登录')
  await page.getByPlaceholder('输入用户名').fill(credentials.username)
  await page.getByPlaceholder('输入密码').fill(credentials.password)
  await activate('登录')
  await community.waitFor()
  if (!(await community.innerText()).includes(primary)) await switchTo(primary)
  await posts(page, note).waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes(credentials.username))
  await inspect(page, device + '-feed')

  phase = device + ' thread shortcut'
  if (mobile) await activate('展开侧栏')
  const thread = page.locator('.rail-content .thread-link').filter({ hasText: note })
  if (mobile) await thread.tap()
  else await thread.press('Enter')
  const opened = page.getByRole('dialog', { name: '树洞详情' })
  await opened.getByText(note, { exact: true }).waitFor()
  await activate('关闭', opened)
  assert.equal(await page.locator('.rail-dialog').count(), 0)
  phase = device + ' workspace navigation'
  if (!mobile) {
    const reads = feedReads
    await activate('收起侧栏')
    await button(page, '展开侧栏').waitFor()
    await posts(page, note).waitFor()
    await inspect(page, 'collapsed')
    await activate('展开侧栏')
    await button(page, '收起侧栏').waitFor()
    assert.equal(feedReads, reads)
    phase = 'switching to private notes and back'
    await page.keyboard.press('F8')
    const scratch = page.getByRole('textbox', { name: '本地便签' })
    await scratch.waitFor()
    await scratch.fill(localText)
    await scratch.press('Control+Enter')
    await page.getByText(localText, { exact: true }).waitFor()
    assert.equal(await scratch.inputValue(), '')
    assert.equal(await button(page, '切换社区').count(), 0)
    assert.ok(!(await page.locator('body').innerText()).includes(note))
    await inspect(page, 'notes')
    await activate('删除便签')
    await page.getByText(localText, { exact: true }).waitFor({ state: 'detached' })
    await scratch.fill(localText)
    await activate('添加便签')
    await page.keyboard.press('F8')
    await scratch.waitFor({ state: 'hidden' })
    assert.ok(
      await page.evaluate(
        (text) => !JSON.stringify([sessionStorage, localStorage, history.state, location.href]).includes(text),
        localText,
      ),
    )
    await posts(page, note).waitFor()
    assert.equal(feedReads, reads)
  } else {
    await page.setViewportSize({ width: 390, height: 844 })
    await inspect(page, 'phone-feed')
    await activate('展开侧栏')
    await page.locator('.rail-dialog').waitFor()
    await inspect(page, 'phone-rail')
    await activate('关闭', page.locator('.rail-dialog'))
    await activate('本地便签')
    await page.getByRole('textbox', { name: '本地便签' }).waitFor()
    await activate('返回工作区')
    await posts(page, note).waitFor()
  }
  await activate('摸鱼游戏')
  await page.locator('.game-library .row-party').waitFor()
  await inspect(page, device + '-games')
  await activate('树洞广场')
  await posts(page, note).waitFor()
  phase = device + ' search and focus'
  const search = page.getByLabel('搜索树洞', { exact: true })
  if (mobile) await activate('打开搜索')
  else await page.keyboard.press('/')
  await page.locator(':focus[aria-label="搜索树洞"]').waitFor()
  await search.fill('橘猫')
  await search.press('Enter')
  await page.locator('.posts[aria-busy=false] .post').filter({ hasText: note }).waitFor()
  await page.locator('.posts .post').nth(1).waitFor({ state: 'hidden' })
  await search.press('Escape')
  await page.locator('.posts .post').nth(1).waitFor()
  if (mobile) await page.setViewportSize(viewport)

  phase = device + ' write and read'
  await activate('写树洞')
  const field = page.getByLabel('树洞正文', { exact: true })
  await field.fill('今天的记录 ')
  await field.press('/')
  assert.equal(await field.inputValue(), '今天的记录 /')
  const content = '今天的记录 / ' + (mobile ? '山间晚风' : '黄昏微光')
  await field.fill(content)
  await inspect(page, device + '-compose')
  if (!mobile) {
    phase = 'private notes over an unpublished draft'
    await page.keyboard.press('F8')
    const scratch = page.getByRole('textbox', { name: '本地便签' })
    await scratch.waitFor()
    assert.equal(await scratch.inputValue(), '')
    assert.equal(await page.getByText(localText, { exact: true }).count(), 0)
    assert.ok(!(await field.isVisible()))
    await page.keyboard.press('F8')
    await field.waitFor()
    assert.equal(await field.inputValue(), content)
    phase = device + ' publishing'
  }
  await activate('匿名发布')
  const written = posts(page, content)
  await written.waitFor()
  await activate('查看评论', written)
  const detail = page.getByRole('dialog', { name: '树洞详情' })
  await detail.getByText(content, { exact: true }).waitFor()
  await activate('关闭', detail)
  await activate('收藏', written)
  await button(written, '取消收藏').waitFor()
  await activate('我的收藏')
  await written.waitFor()
  await posts(page, note).waitFor({ state: 'hidden' })
  await activate('树洞广场')
  await posts(page, note).waitFor()
  phase = device + ' switching and logout'
  if (mobile) await switchTo(secondary)
  else await activate(secondary, page.locator('.rail'))
  await posts(page, other).waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes(note))
  await activate('刷新树洞')
  await page.locator('.posts[aria-busy=false]').waitFor()
  await switchTo(primary)
  await written.waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes(other))
  await activate('个人菜单')
  await activate('退出登录')
  await gate()
  await page.reload()
  await gate()
  assert.deepEqual(errors, [])
  await page.context().close()
  console.log(
    'PASS',
    device,
    'invite gate, navigation, search, composer, detail, saved posts, community isolation and logout',
  )
}

try {
  await seed()
  await exercise(false)
  await exercise(true)
} catch (err) {
  // Raw browser call logs may include the fields used during authentication.
  const line = err.stack?.match(/workspace-browser\.mjs:(\d+):\d+/)?.[1]
  throw new Error('Workspace check failed during ' + phase + ' (' + err.name + ', line ' + line + ')')
} finally {
  if (snapshots) console.log('Local UI previews at', snapshots)
  await browser.close()
  server.close()
}
