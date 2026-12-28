// Browser events use synthetic mixed clipboard data. No files or external URLs leave this page.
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
  viewport: { width: 375, height: 740 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
p.setDefaultTimeout(20000)
const blocked = [],
  findings = [],
  writes = []
await p.route('**/*', (r) => {
  if (new URL(r.request().url()).origin !== origin) {
    blocked.push('external')
    return r.abort()
  }
  if (r.request().method() === 'POST') writes.push(r.request().postDataJSON().content)
  return r.continue()
})
const record = (name, ok, data) => {
  console.log(ok ? 'PASS' : 'OBSERVED', name, ok ? '' : data)
  if (!ok) findings.push(name)
}
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const dialog = p.getByRole('dialog')
const warning = dialog
  .locator('[role=alert],[role=status]')
  .filter({ hasText: /图片|附件/ })
  .first()
const initial = '开头旧稿结尾'
const source = '取代的字🌿\nhttps://image.invalid/flower.png'
const wanted = '开头' + source + '结尾'
async function mixed(input, type, text, blur = false) {
  await input.fill(initial)
  const prevented = await input.evaluate(
    (field, { type, text, blur }) => {
      field.focus()
      field.setSelectionRange(2, 4)
      if (blur) field.blur()
      const data = new DataTransfer()
      data.items.add(new File(['no media'], 'snapshot.png', { type: 'image/png' }))
      if (text) data.setData('text/plain', text)
      data.setData('text/html', '<img src="https://image.invalid/ignored.png">')
      const event =
        type === 'paste'
          ? new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })
      return !field.dispatchEvent(event)
    },
    { type, text, blur },
  )
  assert.ok(prevented)
  assert.ok(await warning.isVisible())
  return input.inputValue()
}
const base = 'https://image.invalid/'
const cases = [
  [base + '30.png（原图）', base + '30.png'],
  [base + '31.JPG【点击看图】', base + '31.JPG'],
  [base + '32.webp…', base + '32.webp'],
  [base + '馆藏（春日）.jpg。', base + '馆藏（春日）.jpg'],
  ['（' + base + 'wiki/雨（小说））', base + 'wiki/雨（小说）'],
  ['(' + base + 'wiki/Willow_(film)).', base + 'wiki/Willow_(film)'],
  [base + 'folder/file.png?tag=竹子', base + 'folder/file.png?tag=竹子'],
  [base + '?title=压花.jpg（示意）', base + '?title=压花.jpg（示意）'],
  [base + 'wiki/竹（植物《竹子》）', base + 'wiki/竹（植物《竹子》）'],
]
const examples = cases.map(([s]) => s).join('\n')
async function verifyLinks(container, label) {
  const values = await container
    .locator('a')
    .evaluateAll((els) => els.map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel]))
  const expected = cases.map(([, href]) => [href, href, '_blank', 'nofollow noopener noreferrer ugc'])
  record(
    label,
    JSON.stringify(values) === JSON.stringify(expected),
    values.map((v) => v[1]),
  )
  assert.equal(await container.textContent(), examples)
}
try {
  const res = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: { username: '绿竹', password: creationCode(), inviteCode: grant, avatar: 3, communityName: '山中' },
  })
  assert.equal(res.status(), 200)
  await p.goto(origin)
  await button('写树洞').click()
  const body = dialog.getByLabel('树洞正文')
  for (const text of [
    '',
    '   ',
    'snapshot.png',
    '../snapshot.png',
    '~/Pictures/snapshot.png',
    'file:///Users/test/cat.png',
    'C:\\Users\\test\\cat.png',
    '/home/test/cat.png',
    'content://media/7',
    'data:image/png;base64,AAA',
    'blob:https://image.invalid/temp',
    '<img src="/cat.png">',
  ]) {
    assert.equal(await mixed(body, 'paste', text), initial)
  }
  console.log('PASS files and paths keep the original selection')
  assert.equal(await mixed(body, 'drop', source, true), initial + source)
  const posted = await mixed(body, 'paste', source)
  record('mixed paste replaces only the selection', posted === wanted, posted)
  assert.equal(await dialog.locator('.editor span').textContent(), [...wanted].length + ' / 2000')
  await body.fill(examples)
  await button('匿名发布').click()
  await p.locator('.feed .post').first().waitFor()
  await button('查看评论').click()
  await verifyLinks(dialog.locator('.post .content'), 'post links')
  const reply = dialog.getByLabel('评论', { exact: true })
  await mixed(reply, 'paste', '竹'.repeat(497))
  assert.ok(await button('发送').isDisabled())
  assert.match(await dialog.locator('.reply-length').textContent(), /删减 1/)
  const dropped = await mixed(reply, 'drop', source)
  record('mixed drop replaces only the selection', dropped === wanted, dropped)
  await button('发送').click()
  await dialog.locator('.reply').first().waitFor()
  record('submitted comment matches the surviving plain text', writes[1] === wanted, writes[1])
  await reply.fill(examples)
  await button('发送').click()
  await dialog.locator('.reply').nth(1).waitFor()
  await verifyLinks(dialog.locator('.reply .content').last(), 'reply links')
  assert.equal(writes.length, 3)
  assert.deepEqual(blocked, [])
  assert.deepEqual(findings, [])
} finally {
  await browser.close()
  server.close()
}
