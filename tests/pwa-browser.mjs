import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { checkCustom } from './custom-controls.mjs'
import { creationCode } from './invite-fixtures.mjs'

const grant = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [grant] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ args: ['--disable-webgl'] })
const install = (page) => page.getByRole('button', { name: '安装应用', exact: true }).first()
const dialog = (page) => page.getByRole('dialog', { name: '安装应用' })
const errors = []
async function open(userAgent, standalone = false) {
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: userAgent ? { width: 320, height: 568 } : { width: 1220, height: 750 },
    isMobile: !!userAgent,
    hasTouch: !!userAgent,
    userAgent,
    reducedMotion: 'reduce',
  })
  page.on('pageerror', (error) => errors.push(error.name))
  page.setDefaultTimeout(10000)
  await page.addInitScript((installed) => {
    // The automated browser has no interactive platform installer.
    window.addEventListener('beforeinstallprompt', (event) => {
      if (event.isTrusted) {
        event.stopImmediatePropagation()
        event.preventDefault()
      }
    })
    if (installed) Object.defineProperty(navigator, 'standalone', { value: true })
  }, standalone)
  const response = await page.goto(origin)
  assert.equal(response.status(), 200)
  await page.locator('.entry input').first().waitFor()
  return page
}
try {
  const page = await open()
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  const cdp = await page.context().newCDPSession(page)
  const { data, errors: manifestErrors } = await cdp.send('Page.getAppManifest')
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
  await cdp.detach()
  assert.deepEqual(installabilityErrors, [])
  assert.deepEqual(manifestErrors, [])
  const manifest = JSON.parse(data)
  assert.equal(manifest.name, '树洞')
  assert.equal(manifest.display, 'standalone')
  for (const key of ['id', 'start_url', 'scope']) assert.equal(manifest[key], '/')
  const icons = await page.evaluate(async (icons) => {
    const touch = document.querySelector('link[rel="apple-touch-icon"]')
    return Promise.all(
      [...icons, { src: touch.href, purpose: 'apple' }].map(async (entry) => {
        const image = new Image()
        image.src = entry.src
        await image.decode()
        return [entry.purpose || 'any', image.naturalWidth, image.naturalHeight]
      }),
    )
  }, manifest.icons)
  assert.deepEqual(icons, [
    ['any', 192, 192],
    ['any', 512, 512],
    ['maskable', 512, 512],
    ['apple', 180, 180],
  ])
  assert.equal(await page.locator('.post,.community-info,.game-row').count(), 0)
  console.log('PASS browser parsed the standalone manifest and decoded all four app icons')

  await install(page).click()
  await dialog(page)
    .getByText(/Chrome 或 Edge/)
    .waitFor()
  await checkCustom(page)
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = async () => {
      if (!event.defaultPrevented) throw new Error()
      window.calls = (window.calls || 0) + 1
    }
    dispatchEvent(event)
  })
  await install(page).click()
  assert.equal(await page.evaluate(() => window.calls), 1)
  await install(page).click()
  await dialog(page).waitFor()
  assert.equal(await page.evaluate(() => window.calls), 1)
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')))
  await install(page).waitFor({ state: 'hidden' })
  await dialog(page).waitFor({ state: 'hidden' })
  console.log('PASS desktop instructions, single-use install offer, and installed state')

  for (const [agent, text] of [
    ['iPhone', /Safari/],
    ['Android', /Chrome/],
  ]) {
    const phone = await open('Mozilla/5.0 (' + agent + ')')
    await install(phone).tap()
    await dialog(phone).getByText(text).waitFor()
    await checkCustom(phone)
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await dialog(phone).getByRole('button', { name: '关闭' }).tap()
    await phone.context().close()
  }
  const home = await open('Mozilla/5.0 (iPad)', true)
  assert.equal(await install(home).count(), 0)
  await home.getByRole('button', { name: '切换主题' }).tap()
  await home.getByRole('button', { name: 'Confluence', exact: true }).tap()
  await home.reload()
  await home.locator('html[data-theme=confluence] .entry').waitFor()
  assert.equal(await install(home).count(), 0)
  await home.context().close()
  console.log('PASS phone instructions at 320px and simulated iOS home-screen mode')

  // Open a real member page, lose connectivity, and start the app again.
  // The service worker must never replay a membership, post or API response.
  const member = await page.context().request.post(origin + '/api/register', {
    headers: { origin },
    data: {
      username: 'local-' + creationCode().slice(0, 10),
      password: creationCode(),
      avatar: 1,
      inviteCode: grant,
      communityName: '本地工作区',
    },
  })
  assert.equal(member.status(), 200)
  await page.reload()
  await page.locator('.feed').waitFor()
  const mobile = await open('Mozilla/5.0 (iPhone)')
  await mobile.context().addCookies(await page.context().cookies())
  await mobile.reload()
  await mobile.locator('.feed').waitFor()
  await mobile.getByRole('button', { name: '展开侧栏' }).tap()
  const drawer = mobile.getByRole('dialog', { name: '树洞', exact: true })
  await install(drawer).tap()
  await dialog(mobile)
    .getByText(/Safari/)
    .waitFor()
  await dialog(mobile).getByRole('button', { name: '关闭' }).tap()
  await mobile.locator('.feed').waitFor()
  await mobile.context().close()
  console.log('PASS signed-in phone can use the install action in the sidebar')

  const requests = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  const fallback = await page.reload()
  assert.ok(fallback.fromServiceWorker())
  assert.equal(fallback.headers()['cache-control'], 'no-store')
  await page.getByRole('heading', { name: '暂时无法连接' }).waitFor()
  assert.equal(await page.locator('input,.entry,.feed,.game-row').count(), 0)
  assert.ok(!(await page.locator('body').innerText()).includes('本地工作区'))
  assert.ok(!requests.some((url) => url.startsWith('/api/')))
  assert.deepEqual(await page.evaluate(() => caches.keys()), [])
  assert.equal(
    await page.evaluate(() =>
      fetch('/api/me').then(
        () => true,
        () => false,
      ),
    ),
    false,
  )
  await page.context().setOffline(false)
  await page.locator('.feed').waitFor()
  assert.deepEqual(await page.evaluate(() => caches.keys()), [])
  assert.deepEqual(errors, [])
  console.log('PASS isolated offline page, no cached data, live session check after reconnect')
} finally {
  await browser.close()
  server.close()
}
