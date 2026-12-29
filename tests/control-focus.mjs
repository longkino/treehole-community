// Run after building. One Chromium page and a fresh in-memory community.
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
const p = await browser.newPage({ hasTouch: true, viewport: { width: 1200, height: 820 }, locale: 'zh-CN' })
const actions = [],
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('websocket', (w) =>
  w.on('framesent', ({ payload }) => {
    if (payload !== 'ping') actions.push(JSON.parse(payload))
  }),
)
await p.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
const key = (k) => p.keyboard.press(k)
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const dialog = p.getByRole('dialog')
async function focused(control) {
  await control.waitFor()
  const end = Date.now() + 5000
  while (!(await control.evaluate((el) => el === document.activeElement))) {
    if (Date.now() > end) assert.fail('focus did not reach ' + control)
    await p.waitForTimeout(30)
  }
}
try {
  const response = await p.request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'focus-qa',
      password: creationCode(),
      inviteCode: grant,
      avatar: 1,
      communityName: '控件测试',
    },
  })
  assert.equal(response.status(), 200)
  await p.clock.install()
  await p.goto(origin)
  for (const name of ['排序方式', '切换社区', '个人菜单']) {
    const menu = button(name)
    const choices = p.getByRole('group', { name, exact: true })
    const items = choices.getByRole('button')
    await menu.focus()
    await key('ArrowUp')
    await focused(items.last())
    assert.equal(await menu.getAttribute('aria-controls'), await choices.getAttribute('id'))
    for (const [shortcut, target] of [
      ['ArrowDown', items.first()],
      ['ArrowLeft', items.last()],
      ['ArrowRight', items.first()],
      ['End', items.last()],
      ['Home', items.first()],
    ]) {
      await key(shortcut)
      await focused(target)
    }
    if (name === '排序方式') {
      assert.match(await menu.getAttribute('aria-description'), /最新发布/)
      assert.equal(await items.first().getAttribute('aria-current'), 'true')
    }
    await key('Escape')
    await focused(menu)
    await key('ArrowDown')
    await focused(items.first())
    await key('Shift+Tab')
    await focused(menu)
    await key('Escape')
    await choices.waitFor({ state: 'hidden' })
    await key('Enter')
    await key('Tab')
    if (name === '排序方式') await key('Tab')
    await key('Space')
    await p.locator('.popover').waitFor({ state: 'hidden' })
    await focused(menu)
    assert.equal(await menu.getAttribute('aria-controls'), null)
    await key('ArrowDown')
    await focused(items.first())
    const current = choices.locator('[aria-current]')
    assert.equal(await current.count(), 1)
    const expected = { 排序方式: '最受欢迎', 切换社区: '控件测试', 个人菜单: '我的树洞' }
    assert.equal((await current.innerText()).trim(), expected[name])
    if (name === '排序方式') assert.match(await menu.getAttribute('aria-description'), /最受欢迎/)
    await key('Escape')
    await focused(menu)
  }
  await button('个人菜单').tap()
  await button('更换头像').tap()
  await dialog.waitFor()
  await key('Shift+Tab')
  await focused(button('保存头像'))
  await key('Escape')
  await focused(button('个人菜单'))
  console.log('PASS menu commit, modal reverse Tab and Escape')
  await button('摸鱼游戏').click()
  const launch = p.locator('.game-row.row-party')
  await launch.focus()
  await key('Enter')
  await dialog.locator('.party-game[data-phase="ready"]').waitFor()
  actions.length = 0
  await key('F8')
  const scratch = p.locator('.scratch textarea')
  await scratch.waitFor()
  assert.equal(await dialog.count(), 0)
  await scratch.press('Enter')
  await scratch.press('Space')
  await scratch.press('1')
  await scratch.press('Control+Enter')
  await p.locator('.scratch-line').waitFor()
  await key('F8')
  await dialog.locator('.party-game[data-phase="ready"]').waitFor()
  assert.deepEqual(actions, [], 'a private note cannot send game actions')
  console.log('PASS local notes hide the game, swallow game keys and preserve the seat')
  const canvas = dialog.locator('canvas.party-game')
  await canvas.press('Enter')
  await dialog.locator('.party-game[data-phase="roll"]').waitFor()
  await canvas.press('Enter')
  await dialog.locator('.party-game[data-phase=pick]').waitFor()
  await canvas.press('1')
  await dialog.locator('.party-game[data-phase="pick"]').waitFor({ state: 'hidden' })
  assert.deepEqual(
    actions.map((a) => a.type),
    ['start', 'roll', 'pick'],
  )
  const close = dialog.locator('.modal-heading button')
  await close.focus()
  actions.length = 0
  await key('Space')
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(actions, [], 'must not play a move while closing')
  await focused(launch)
  console.log('PASS keyboard start, roll, choice, close and restore launcher focus')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.close()
}
