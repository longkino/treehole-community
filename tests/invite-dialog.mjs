// Run with node tests/invite-dialog.mjs. Bundle only the dialog in memory and
// intercept every browser request so the checks never contact an actual community.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const output = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    minify: false,
    rollupOptions: { input: 'virtual:invite', output: { format: 'iife' } },
  },
  plugins: [
    {
      name: 'invite-dialog-fixture',
      resolveId(id) {
        if (id === 'virtual:invite') return '\0' + id
      },
      load(id) {
        if (id === '\0virtual:invite')
          return `
        import { createElement } from 'react'
        import { createRoot } from 'react-dom/client'
        import { Invite } from ${JSON.stringify(resolve('src/Account.tsx'))}
        const root = createRoot(document.body)
        window.show = (id, isOwner = true) => root.render(createElement(Invite, { community: {id, name:'树下', isOwner}, close:()=>root.render(null) }))
        show(1)
      `
      },
    },
  ],
})
const script = output.output.find((o) => o.type === 'chunk').code
const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  const origin = 'https://treehole.test'
  const errors = []
  const code = (n) => String(n).padStart(43, 'x')
  let revision = 1
  let posts = 0
  let reads = 0
  const handlers = new Map()
  await context.route('**/*', async (route) => {
    const url = route.request().url()
    if (url === origin + '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<meta charset="utf-8"><body><script src="/dialog.js"></script></body>',
      })
    if (url === origin + '/dialog.js')
      return route.fulfill({ contentType: 'application/javascript', body: script })
    if (!url.startsWith(origin + '/api/communities/')) return route.abort()
    const page = route.request().frame().page()
    const rotate = route.request().method() === 'POST'
    if (rotate) {
      revision++
      posts++
    } else reads++
    const current = { code: code(revision), expiresAt: Date.now() + 60000 }
    const handler = handlers.get(page)
    if (handler) {
      handlers.delete(page)
      return handler(route, current)
    }
    return route.fulfill({ json: current })
  })
  async function open() {
    const page = await context.newPage()
    page.setDefaultTimeout(5500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      window.copied = []
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (value) => window.copied.push(value) },
      })
    })
    await page.goto(origin)
    await visible(page, revision)
    return page
  }
  const visible = (page, id) =>
    page.waitForFunction((expected) => document.querySelector('.code-field')?.value === expected, code(id))
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const rotate = async (page) => {
    await button(page, '立即更换邀请码').click()
    await button(page, '确定更换').click()
  }
  const failed = async (page) => {
    await button(page, '重新获取').waitFor()
    assert.equal(await page.locator('.code-field').count(), 0)
    assert.equal(await button(page, '复制邀请码').count(), 0)
    await button(page, '重新获取').click()
    await visible(page, revision)
  }
  const a = await open()
  const b = await open()
  await rotate(a)
  await Promise.all([visible(a, 2), visible(b, 2)])
  assert.equal(posts, 1)
  assert.equal(await a.evaluate(() => localStorage.length), 0)
  console.log('✓ Rotation refreshes the other tab without persisting the code.')
  handlers.set(a, (route) => route.fulfill({ status: 503, json: { error: '网络暂时不可用' } }))
  await rotate(a)
  await failed(a)
  assert.equal(posts, 2, 'retry must use a read, never a second rotation')
  await visible(b, revision)
  console.log('✓ Ambiguous rotation removes the previous value and allows retrying with GET.')
  const paused = Promise.withResolvers()
  const release = Promise.withResolvers()
  handlers.set(a, async (route, current) => {
    paused.resolve()
    await release.promise
    await route.fulfill({ json: current })
  })
  await button(a, '复制邀请码').click()
  await paused.promise
  await rotate(b)
  await visible(a, revision)
  release.resolve()
  await a.waitForTimeout(150)
  assert.equal(await a.getByLabel('当前邀请码').inputValue(), code(revision))
  assert.deepEqual(await a.evaluate(() => window.copied), [])
  revision++
  await button(a, '复制邀请码').click()
  await button(a, '已复制').waitFor()
  assert.deepEqual(await a.evaluate(() => window.copied), [code(revision)])
  console.log('✓ A superseded read cannot restore or copy an outdated code. Copy rechecks other devices.')
  await a.bringToFront()
  await a.waitForTimeout(350)
  const before = reads
  await a.evaluate(() => {
    for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('focus'))
  })
  await a.waitForTimeout(450)
  assert.equal(reads - before, 1)
  handlers.set(a, (route, current) => route.fulfill({ json: { ...current, expiresAt: Date.now() - 1 } }))
  await a.evaluate(() => window.dispatchEvent(new Event('online')))
  await failed(a)
  console.log('✓ Focus bursts are coalesced and expired values fail closed.')

  const committed = Promise.withResolvers()
  const deliver = Promise.withResolvers()
  handlers.set(a, async (route, current) => {
    committed.resolve()
    await deliver.promise
    await route.fulfill({ json: current })
  })
  const beforeRotate = posts
  await button(a, '立即更换邀请码').click()
  await button(a, '确定更换').evaluate((btn) => {
    btn.click()
    btn.click()
  })
  await committed.promise
  await rotate(b)
  await visible(b, revision)
  deliver.resolve()
  await visible(a, revision)
  assert.equal(posts - beforeRotate, 2)
  console.log('✓ Two overlapping rotations converge to the latest code, with duplicate clicks ignored.')

  const sent = Promise.withResolvers()
  const commit = Promise.withResolvers()
  handlers.set(a, async (route, current) => {
    revision--
    sent.resolve()
    await commit.promise
    revision++
    await route.fulfill({ json: current })
  })
  await rotate(a)
  await sent.promise
  await button(a, '关闭').click()
  await a.getByRole('dialog').waitFor({ state: 'detached' })
  await a.evaluate(() => window.show(1))
  await visible(a, revision)
  const expected = revision + 1
  commit.resolve()
  await Promise.all([visible(a, expected), visible(b, expected)])
  console.log('✓ Closing and reopening during a pending rotation refreshes both tabs when it commits.')

  const late = Promise.withResolvers()
  handlers.set(a, async (route, current) => {
    await late.promise
    await route.fulfill({ json: current })
  })
  await a.evaluate(() => {
    const schedule = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 12000) {
        window.setTimeout = schedule
        return schedule(fn, 100, ...args)
      }
      return schedule(fn, ms, ...args)
    }
  })
  await button(a, '复制邀请码').click()
  await button(a, '重新获取').waitFor()
  revision++
  await failed(a)
  late.resolve()
  await a.waitForTimeout(180)
  assert.equal(await a.getByLabel('当前邀请码').inputValue(), code(revision))
  assert.equal((await a.evaluate(() => window.copied)).length, 1)
  console.log('✓ A timeout can be retried and a late response never reaches the clipboard.')
  const beforeMemberCopy = posts
  await b.evaluate(() => window.show(2, false))
  await visible(b, revision)
  assert.equal(await button(b, '立即更换邀请码').count(), 0)
  await button(b, '复制邀请码').click()
  await button(b, '已复制').waitFor()
  assert.equal(await b.evaluate(() => window.copied.at(-1)), code(revision))
  assert.equal(posts, beforeMemberCopy)
  console.log('✓ Members can copy the current code after switching communities without rotation controls.')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
