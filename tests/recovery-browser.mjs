// Simulate a stale tab after an asset deployment without touching the actual files.
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const inviteCode = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [inviteCode] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 700 } })
  page.setDefaultTimeout(12000)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage unavailable', 'SecurityError')
      },
    })
  })
  const registered = await page.request.post(origin + '/api/register', {
    headers: { origin },
    data: { username: 'recovery', password: creationCode(), communityName: '临时树洞', inviteCode, avatar: 2 },
  })
  assert.equal(registered.status(), 200)
  await page.route('**/assets/CommunityApp-*.js', (route) => route.abort())
  await page.goto(origin)
  await button('重新加载').waitFor()
  await page.unroute('**/assets/CommunityApp-*.js')
  assert.equal(await page.locator('.feed').count(), 0)
  await button('重新加载').click()
  await page.locator('.feed').waitFor()
  console.log('PASS stale community module fails closed, reload recovers in a storage-restricted browser')
  await page.route('**/assets/party-*.js', (route) => route.abort())
  await button('摸鱼游戏').click()
  const game = (title) => page.locator('.game-library .game-row').filter({ hasText: title }).click()
  await game('飞行派对')
  await button('返回大厅').click()
  await page.unroute('**/assets/party-*.js')
  await page.locator('.game-library').waitFor()
  await button('树洞广场').click()
  await page.locator('.feed').waitFor()
  await page.reload()
  await button('摸鱼游戏').click()
  await game('飞行派对')
  await page.locator('.party-game').waitFor()
  await button('关闭').click()
  console.log('PASS failed game chunk isolated, community stays accessible, game restored after refresh')
  await button('个人菜单').click()
  await button('退出登录').click()
  await page.getByLabel('邀请码', { exact: true }).waitFor()
  assert.equal(await page.locator('.feed,.game-dialog').count(), 0)
  console.log('PASS sign out after recovery')
} finally {
  await browser.close()
  server.close()
}
