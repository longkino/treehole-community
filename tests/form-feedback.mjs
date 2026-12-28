// Run against a local build. The smaller height models the visual space left above a phone keyboard.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const secret = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
const size = (height) => ({ width: 320, height })
const page = await browser.newPage({
  viewport: size(524),
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
const errors = []
const posts = []
page.on('pageerror', (error) => errors.push(error.name))
page.on('dialog', async (dialog) => {
  errors.push(dialog.type())
  await dialog.dismiss()
})
page.on('request', (request) => {
  if (request.method() === 'POST') posts.push(new URL(request.url()).pathname)
})
const button = (name) => page.getByRole('button', { name, exact: true })
const dialog = page.getByRole('dialog')
const code = page.locator('.entry-code input')
const user = dialog.locator('[autocomplete=username]')
const password = dialog.locator('.password input')
const avatars = dialog.locator('.avatar-choices').getByRole('button')
const invalid = dialog.locator('[aria-invalid=true]')

async function verify(value) {
  await code.fill(value)
  await page.keyboard.press('Enter')
  await page.locator('.account-dialog[data-open]').waitFor()
  assert.equal(await page.locator('dialog,input[type=file]').count(), 0)
  assert.equal(await dialog.getAttribute('aria-modal'), 'true')
  assert.equal(await page.locator('#root[inert]').count(), 1)
}

async function visibleField(height, error = false) {
  await page.setViewportSize(size(height))
  await page.waitForFunction(
    ({ height, error }) => {
      const modal = document.querySelector('.account-dialog')
      const field = document.activeElement
      if (!modal?.contains(field) || !field.matches('input') || innerHeight !== height) return false
      const rect = modal.getBoundingClientRect()
      const visible = (element) => {
        const box = element.getBoundingClientRect()
        return box.height > 0 && box.top >= rect.top - 1 && box.bottom <= rect.bottom + 1
      }
      if (rect.top < 0 || rect.bottom > height || modal.scrollWidth > modal.clientWidth + 1 || !visible(field))
        return false
      if (!error) return true
      const message = document.getElementById(field.getAttribute('aria-errormessage'))
      return message?.getAttribute('role') === 'alert' && visible(message)
    },
    { height, error },
  )
}

async function missing(field, label, value) {
  const sent = posts.length
  await dialog.locator('.primary').tap()
  await invalid.waitFor()
  assert.equal(await field.getAttribute('aria-invalid'), 'true')
  assert.equal(await dialog.getByRole('alert').textContent(), '请填写' + label)
  await visibleField(524, true)
  await visibleField(300, true)
  assert.equal(posts.length, sent)
  await field.fill(value)
  assert.equal(await invalid.count(), 0)
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await page.setViewportSize(size(524))
}
async function malformed(field, value, expected, restore) {
  const sent = posts.length
  await field.fill(value)
  await dialog.locator('.primary').tap()
  await invalid.waitFor()
  assert.equal(await field.getAttribute('aria-invalid'), 'true')
  assert.equal(await dialog.getByRole('alert').textContent(), expected)
  await visibleField(300, true)
  assert.equal(posts.length, sent)
  await field.fill(restore)
  assert.equal(await invalid.count(), 0)
  await page.setViewportSize(size(524))
}

async function checkAvatar(index) {
  await button('个人菜单').tap()
  await button('更换头像').tap()
  await avatars.nth(index).waitFor()
  assert.equal(await avatars.nth(index).getAttribute('aria-pressed'), 'true')
}
async function joinCommunityDialog() {
  const sent = posts.length
  const menu = button('切换社区')
  const focused = (item) => item.evaluate((el) => el === document.activeElement)
  await menu.press('Enter')
  await page.keyboard.press('Tab')
  assert.ok(await focused(page.locator('.communities .popover button').first()))
  await page.keyboard.press('Escape')
  await page.locator('.communities .popover').waitFor({ state: 'detached' })
  assert.ok(await focused(menu))
  await page.keyboard.press('Enter')
  await button('加入社区').waitFor()
  assert.equal(await button('创建社区').count(), 0)
  await button('加入社区').tap()
  const input = dialog.locator('input')
  await input.waitFor()
  assert.equal(await dialog.getByRole('button', { name: '创建新社区' }).count(), 0)
  assert.equal(await dialog.getByPlaceholder(/给你的社区起个名字/).count(), 0)
  await dialog.locator('.primary').tap()
  assert.equal(await dialog.getByRole('alert').textContent(), '请填写社区邀请码')
  await input.fill('邀请草稿')
  assert.equal(await dialog.locator('[aria-invalid],[aria-errormessage],[role=alert]').count(), 0)
  await dialog.locator('.primary').tap()
  assert.match(await dialog.getByRole('alert').textContent(), /43 位/)
  await visibleField(300, true)
  await page.setViewportSize(size(524))
  assert.equal(await input.inputValue(), '邀请草稿')
  await input.fill(creationCode())
  assert.equal(await dialog.locator('[aria-invalid],[aria-errormessage],[role=alert]').count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await focused(menu))
  assert.equal(posts.length, sent)
  console.log('PASS founders can only join existing communities, field edits clear errors and focus returns')
}
async function logout() {
  await button('个人菜单').tap()
  await button('退出登录').tap()
  await code.waitFor()
  assert.equal(await page.locator('.feed,.modal-overlay,html.locked,#root[inert]').count(), 0)
}
try {
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  await page.goto(origin)
  for (const bad of [
    '缺几位',
    'A'.repeat(42),
    'A'.repeat(44),
    'A'.repeat(42) + '!',
    origin + '/#play/1/party/2',
  ]) {
    await code.fill(bad)
    await code.press('Enter')
    await page.locator('.entry-code [role=alert]').waitFor()
    assert.equal(await code.getAttribute('aria-invalid'), 'true')
    assert.equal(await dialog.count(), 0)
    assert.equal(posts.length, 0)
  }
  await verify('  ' + grant + '  ')
  assert.deepEqual(posts, ['/api/invites/check'])
  console.log('PASS 5 malformed or partial codes stayed local, one valid format sent to the server')
  await missing(dialog.getByPlaceholder(/给你的社区起个名字/), '社区名称', '海边阅读室')
  assert.ok((await avatars.count()) >= 4)
  await avatars.nth(3).tap()
  await missing(user, '用户名', '临窗读者')
  await missing(password, '密码', secret)
  await malformed(
    dialog.getByPlaceholder(/给你的社区起个名字/),
    '水'.repeat(25),
    '社区名称最多 24 个字符',
    '海边阅读室',
  )
  await malformed(user, '   ', '请输入有效的用户名', '临窗读者')
  await malformed(user, '🌳'.repeat(33), '用户名最多 32 个字符', '临窗读者')
  await malformed(password, '🌳'.repeat(7), '密码需为 8 至 128 个字符', secret)
  await malformed(password, '溪'.repeat(129), '密码需为 8 至 128 个字符', secret)
  console.log('PASS short screens show the offending field and Unicode length issue without sending data')
  await button('显示密码').tap()
  assert.equal(await password.getAttribute('type'), 'text')
  await button('隐藏密码').tap()
  assert.equal(await password.getAttribute('type'), 'password')
  await button('注册并创建社区').tap()
  const invitation = await page.getByLabel('当前邀请码').inputValue()
  await button('关闭').tap()
  await joinCommunityDialog()
  await checkAvatar(3)
  await avatars.nth(1).tap()
  await page.keyboard.press('Escape')
  await checkAvatar(3)
  await avatars.nth(2).tap()
  await button('保存头像').tap()
  await dialog.waitFor({ state: 'detached' })
  await logout()
  console.log('PASS 320×524 → 320×300 required fields, registration and avatar selection')

  await page.locator('.entry-login').tap()
  await missing(user, '用户名', '临窗读者')
  await missing(password, '密码', secret)
  await malformed(password, '短'.repeat(7), '密码需为 8 至 128 个字符', secret)
  await password.press('Enter')
  await page.locator('.feed').waitFor()
  await checkAvatar(2)
  await button('关闭').tap()
  await logout()
  assert.deepEqual(
    posts.filter((path) => ['/api/register', '/api/avatar', '/api/login'].includes(path)),
    ['/api/register', '/api/avatar', '/api/login'],
  )
  console.log('PASS avatar retained after keyboard login, invalid submits made no POST')

  await verify(invitation)
  await visibleField(524)
  await visibleField(300)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await code.evaluate((el) => el === document.activeElement))
  await verify(invitation)
  await visibleField(300)
  await page.keyboard.insertText('海边听众')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText(creationCode())
  await page.keyboard.press('Enter')
  await page.locator('.feed').waitFor()
  assert.equal(posts.filter((path) => path === '/api/register').length, 2)
  assert.deepEqual(errors, [])
  console.log('PASS invited member focus, cancel and keyboard registration at 320×300')
  await page.close()

  // A desktop scrollbar gutter can leave an uncovered strip even at the same mobile width.
  const narrow = await browser.newPage({ viewport: size(524) })
  await narrow.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  await narrow.goto(origin)
  await narrow.locator('.entry-login').click()
  const overlay = narrow.locator('.modal-overlay')
  assert.ok(
    await overlay.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      return bounds.left === 0 && bounds.right === innerWidth && bounds.bottom === innerHeight
    }),
  )
  console.log('PASS narrow desktop modal covers the entire viewport')
} finally {
  await browser.close()
  server.close()
}
