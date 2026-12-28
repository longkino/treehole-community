// Real local SQLite and a mobile browser. Advance the server and browser
// together, both with background timers running and with them suspended.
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
const path = origin + '/api/communities/1/invite'
const browser = await chromium.launch()
const owner = await browser.newPage({
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
  viewport: { width: 375, height: 740 },
})
const friend = await browser.newContext()
const errors = [],
  calls = []
const now = Date.now
let offset = 0
Date.now = () => now() + offset
owner.on('pageerror', (e) => errors.push(e.name))
owner.on('request', (r) => {
  if (r.url() === path) calls.push(r.method())
})
await owner.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
await owner.addInitScript(() => {
  window.copyCount = 0
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async () => {
        window.copyCount++
      },
    },
  })
})
await owner.clock.install()
const field = owner.getByLabel('当前邀请码', { exact: true })
const button = (name) => owner.getByRole('button', { name, exact: true })
const tap = (name) => button(name).tap()
const check = async (...expected) => {
  await owner.waitForTimeout(320)
  assert.deepEqual(calls.splice(0), expected)
  assert.deepEqual(errors, [])
}
async function request(actor, url, data, status = 200) {
  const r = await actor.request.fetch(url, {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
    maxRedirects: 0,
  })
  assert.equal(r.status(), status)
  return r.json()
}
async function hidden(hide) {
  await owner.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: value ? 'hidden' : 'visible',
    })
    if (value) window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))
    if (!value) {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
    }
  }, hide)
  if (hide) await field.waitFor({ state: 'detached' })
}
async function current() {
  await field.waitFor()
  const code = await field.inputValue()
  assert.ok(/^[\w-]{43}$/.test(code))
  return code
}
async function concealed() {
  assert.equal(await field.count(), 0, 'previous code must not remain selectable')
  assert.equal(await button('复制邀请码').count(), 0)
}
async function hold(method, trigger) {
  const ready = Promise.withResolvers(),
    release = Promise.withResolvers()
  await owner.route(
    path,
    async (route) => {
      const res = await route.fetch()
      ready.resolve(route.request())
      await release.promise
      await route.fulfill({ response: res })
    },
    { times: 1 },
  )
  const timeout = setTimeout(() => ready.reject(Error('No invitation request')), 20000).unref()
  await trigger()
  const held = await ready.promise
  clearTimeout(timeout)
  assert.equal(held.method(), method)
  return async () => {
    release.resolve()
    const response = await held.response()
    assert.equal(response?.status(), 200)
    await response.finished()
  }
}
async function advance(timers) {
  const delta = 86400000 + 2000
  offset += delta
  if (timers) await owner.clock.fastForward(delta)
  else await owner.clock.setSystemTime(new Date(Date.now()))
}
async function rotate() {
  await tap('立即更换邀请码')
  await tap('确定更换')
}
try {
  await owner.goto(origin)
  await owner.getByLabel('邀请码', { exact: true }).fill(grant)
  await tap('验证邀请码')
  await owner.getByLabel('社区名称').fill('小溪边')
  await owner.locator('[autocomplete=username]').fill('local-owner')
  await owner.locator('[autocomplete=new-password]').fill(creationCode())
  await tap('注册并创建社区')
  let code = await current()
  await check('GET')
  await request(friend, origin + '/api/register', {
    username: 'local-member',
    password: creationCode(),
    avatar: 3,
    inviteCode: code,
  })

  for (const timers of [true, false]) {
    await hidden(true)
    await advance(timers)
    await request(friend, origin + '/api/invites/check', { code }, 400)
    await check()
    const deliver = await hold('GET', () => hidden(false))
    await concealed()
    await deliver()
    const next = await current()
    assert.ok(next !== code, 'old invitation displayed after expiry')
    code = next
    await check('GET')
    await request(friend, origin + '/api/invites/check', { code })
    assert.equal((await request(friend, origin + '/api/me')).communities[0].id, 1)
    console.log(
      'PASS 24h expiry, background timers ' + (timers ? 'running' : 'suspended') + ', one foreground check',
    )
  }

  for (const copy of [false, true]) {
    const stale = await hold('GET', () =>
      copy ? tap('复制邀请码') : owner.evaluate(() => window.dispatchEvent(new Event('focus'))),
    )
    await hidden(true)
    const latest = await request(owner, path, {})
    await hidden(false)
    assert.ok((await current()) === latest.code, 'new check must not wait for the stale read')
    await stale()
    await check('GET', 'GET')
    assert.ok((await current()) === latest.code)
    assert.equal(await owner.evaluate(() => window.copyCount), 0)
    console.log(
      'PASS background invalidation of pending ' + (copy ? 'copy' : 'read') + ' after a second-device rotation',
    )
  }

  const rotating = await hold('POST', rotate)
  await hidden(true)
  const concurrent = await request(owner, path, {})
  await hidden(false)
  await concealed()
  await check('POST')
  await rotating()
  assert.ok((await current()) === concurrent.code)
  await check('GET')
  const inBackground = await hold('POST', rotate)
  await hidden(true)
  await inBackground()
  await check('POST')
  await concealed()
  await hidden(false)
  assert.ok((await current()) === (await request(owner, path)).code)
  await check('GET')
  console.log('PASS in-flight rotation preserved, one read after resume, no repeated POST')

  await owner.context().setOffline(true)
  await field.waitFor({ state: 'detached' })
  await concealed()
  await check()
  await owner.context().setOffline(false)
  await current()
  await check('GET')
  const expired = await hold('GET', () => advance(true))
  await concealed()
  await expired()
  assert.ok((await current()) === (await request(owner, path)).code)
  await check('GET')
  console.log('PASS offline recovery and visible timer expiry conceal unverified codes')
} finally {
  Date.now = now
  await browser.close()
  server.close()
}
