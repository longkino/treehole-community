// Local-only exploratory acceptance. Keep every finding visible, even when an earlier
// interaction was imperfect. STRICT_ACCESSIBILITY=1 turns findings into assertions.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const creation = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [creation] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const findings = []
const errors = []
const result = (ok, goal, observed) => {
  console.log(ok ? 'PASS' : 'OBSERVED', ok ? goal : observed)
  if (!ok) findings.push(observed)
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => button(p, name).click()
const username = (p) => p.locator('[autocomplete="username"]')
const password = (p) => p.locator('[autocomplete="new-password"]')
const body = (p) => p.getByLabel('树洞正文', { exact: true })
async function device(mobile) {
  const p = await browser.newPage({
    viewport: mobile ? { width: 320, height: 568 } : { width: 1280, height: 820 },
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
  })
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => errors.push(e.name))
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  return p
}
async function holdRegistration(page, originalPassword) {
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  const timer = setTimeout(() => {
    release.resolve()
    held.reject(new Error('Registration did not arrive'))
  }, 30000).unref()
  await page.route(
    '**/api/register',
    async (route) => {
      clearTimeout(timer)
      held.resolve(route.request().postDataJSON().password === originalPassword)
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  return { started: held.promise, finish: release.resolve }
}
try {
  const [a, b] = await Promise.all([device(false), device(true)])
  const owner = await a.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: '听雨',
      avatar: 0,
      password: creationCode(),
      inviteCode: creation,
      communityName: '小小鱼塘',
    },
  })
  assert.equal(owner.status(), 200)
  const invite = await a.request.get(origin + '/api/communities/1/invite')
  assert.equal(invite.status(), 200)
  await a.goto(origin)
  await b.goto(origin + '/previous')
  await b.goto(origin)
  await b.getByLabel('邀请码', { exact: true }).fill((await invite.json()).code)
  await click(b, '验证邀请码')
  await click(b, '青蛙')
  const cdp = await b.context().newCDPSession(b)
  await username(b).focus()
  await cdp.send('Input.imeSetComposition', { text: 'tingyu', selectionStart: 6, selectionEnd: 6 })
  await cdp.send('Input.insertText', { text: '听雨' })
  assert.equal(await username(b).inputValue(), '听雨')
  const secret = creationCode()
  await password(b).fill(secret)
  await click(b, '注册并加入社区')
  const error = b.locator('.account-dialog [role="alert"]')
  await error.waitFor()
  const alertVisible = await error.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return b.top >= 0 && b.bottom <= innerHeight
  })
  assert.match(await error.innerText(), /用户名/)
  result(
    alertVisible,
    'Duplicate name error is visible on the phone',
    'Duplicate name error outside mobile viewport',
  )
  assert.ok((await password(b).inputValue()) === secret)
  assert.equal(await button(b, '青蛙').getAttribute('aria-pressed'), 'true')
  assert.equal(await b.locator('.post,.feed').count(), 0)
  console.log('PASS IME commit and duplicate username retain avatar and password')
  await username(b).fill('山'.repeat(31) + '🐋')
  const pending = await holdRegistration(b, secret)
  await click(b, '注册并加入社区')
  assert.ok(await pending.started)
  const editable = (await username(b).isEditable()) || (await password(b).isEditable())
  if (await username(b).isEditable()) await username(b).fill('临时改过的名字')
  if (await password(b).isEditable()) await password(b).fill(creationCode())
  pending.finish()
  await b.locator('.feed').waitFor()
  const actual = await b.request.get(origin + '/api/me')
  const originalSaved = (await actual.json()).user.username === '山'.repeat(31) + '🐋'
  assert.ok(originalSaved)
  result(
    !editable,
    'Submitted credentials are locked while registration is pending',
    'Registration allowed credential edits after submission. The original username was saved: ' + originalSaved,
  )

  await click(b, '写树洞')
  await body(b).fill('🌿'.repeat(2001))
  assert.ok(await button(b, '匿名发布').isDisabled())
  await body(b).fill('🌿'.repeat(2000) + '\n')
  const long = await b.request.post(origin + '/api/communities/1/posts', {
    headers: { origin },
    data: { category: '日常', content: await body(b).inputValue() },
  })
  assert.equal(long.status(), 200)
  const created = (await long.json()).post
  assert.equal([...created.content].length, 2000)
  const deletion = await b.request.delete(origin + '/api/communities/1/posts/' + created.id, {
    headers: { origin },
    data: {},
  })
  assert.equal(deletion.status(), 200)
  result(
    await button(b, '匿名发布').isEnabled(),
    'Input limit matches trimmed server value',
    'The server accepts 2000 characters plus a newline, but the editor blocks this',
  )
  const url = 'https://example.invalid/albums/photos?q=7'
  const wiki = 'https://example.invalid/wiki/Tree_(plant)'
  const post = '我的相册 (' + url + ').\n请查看 ' + url + '。\n另一份参考 (' + wiki + ')。'
  await body(b).fill(post)
  await click(b, '匿名发布')
  await b.locator('.feed .post').first().waitFor()
  const links = await b.locator('.post .content a').evaluateAll((els) => els.map((a) => a.getAttribute('href')))
  result(
    links.length === 3 && links[0] === url && links[1] === url && links[2] === wiki,
    'Chinese and English punctuation stay outside links and balanced URL brackets are preserved',
    'English punctuation merged into an external URL: ' + JSON.stringify(links),
  )
  assert.equal(await b.locator('.post img').count(), 0)
  await a.reload()
  await click(a, '查看评论')
  const detail = a.locator('.detail-dialog')
  await a.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  const accessibility = await a.context().newCDPSession(a)
  await accessibility.send('Accessibility.enable')
  await a.bringToFront()
  await click(detail, '更多操作')
  await click(detail, '复制文字')
  await a.getByText('已复制文字', { exact: true }).first().waitFor()
  assert.ok(await a.evaluate((text) => navigator.clipboard.readText().then((value) => value === text), post))
  const { nodes } = await accessibility.send('Accessibility.getFullAXTree')
  result(
    nodes.some((n) => !n.ignored && n.name?.value === '已复制文字'),
    'Copy feedback is accessible while the detail modal is open',
    'The clipboard is correct, but the copy confirmation is missing from the browser accessibility tree',
  )
  await click(a, '关闭')
  await b.bringToFront()
  await click(b, '写树洞')
  const draft = '还没有说完的话，请帮我留住。'
  await body(b).fill(draft)
  await b.keyboard.press('Escape')
  await click(b, '继续写')
  assert.equal(await body(b).inputValue(), draft)
  let prompted = 0
  b.on('dialog', async (d) => {
    prompted++
    await d.dismiss()
  })
  async function back() {
    const before = prompted
    await b.goBack({ waitUntil: 'commit', timeout: 10000 }).catch((e) => {
      if (!e.message.includes('ERR_ABORTED') && before === prompted) throw e
    })
  }
  await back()
  const retained = await b
    .locator('.write-dialog textarea')
    .evaluateAll((nodes) => nodes[0]?.value)
    .catch(() => null)
  result(
    retained === draft,
    'Browser Back preserved unsent text',
    'Browser Back lost unsent text. Prompt count: ' + prompted,
  )
  if (retained === draft) {
    await click(b, '关闭')
    await click(b, '放弃')
    await click(b, '查看评论')
    const reply = b.getByLabel('评论', { exact: true })
    await reply.fill('评论也不要丢')
    await back()
    assert.equal(await reply.inputValue(), '评论也不要丢')
    await click(b, '关闭')
    await click(b, '放弃')
    const before = prompted
    await back()
    await b.waitForURL(origin + '/previous')
    assert.equal(prompted, before)
    console.log('PASS comment preserved on Back, explicit discard restores normal navigation')
  }
  assert.deepEqual(errors, [])
  console.log('Completed accessibility walkthrough, findings', findings.length)
  if (process.env.STRICT_ACCESSIBILITY === '1') assert.deepEqual(findings, [])
} finally {
  await browser.close()
  server.close()
}
