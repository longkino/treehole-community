// Walk through the app as two friends would, including a complete two-pilot race.
import { observeParty, firstFlight, positions, seat, playMini, stage, press } from './party-actions.mjs'
import { chooseRoom } from './room-picker.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createLocalServer } from '../server/local.js'
import { creationCode } from './invite-fixtures.mjs'
const seed = creationCode()
const server = createLocalServer({ dbPath: ':memory:', creationCodes: [seed] })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader-webgl', '--disable-gpu-compositing'],
})
const errors = []
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => button(p, name).click()
const invite = (p) => p.getByLabel('当前邀请码')
const openRegistration = async (p, code) => {
  await p.locator('.entry').getByLabel('邀请码', { exact: true }).fill(code)
  await click(p, '验证邀请码')
  await p.locator('.account-dialog').waitFor()
}
const user = (p) => p.locator('.modal [autocomplete=username]')
const password = (p) => p.locator('.modal [autocomplete=new-password]')
async function fill(p, who, secret, animal) {
  await click(p, animal)
  await user(p).fill(who)
  await password(p).fill(secret)
}
async function play(pages, logs) {
  const both = (fn) => Promise.all(pages.map(fn))
  const [a, b] = pages
  const seats = await firstFlight(a, b)
  const first = logs.get(a)
  await both(async (p) => assert.equal(await p.locator('.party-game').getAttribute('data-renderer'), 'webgl'))
  const modes = []
  const shots = process.env.PARTY_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const capture = (kind) =>
    both((p, i) =>
      p.screenshot({ path: join(shots, 'miniature-' + kind + (i ? '-phone.png' : '-desktop.png')) }),
    )
  const reaches = async (step) =>
    both((p) => p.waitForFunction((n) => Number(document.querySelector('.party-game')?.dataset.step) > n, step))
  const deadline = Date.now() + 310_000
  let lap = 0
  while (first.state.phase !== 'done') {
    assert.ok(Date.now() < deadline, 'race exceeded time budget')
    const s = first.state
    if (process.env.PARTY_TRACE)
      console.log(Date.now(), s.step, s.phase, s.turn, s.time, first.sent.at(-1)?.type)
    if (lap !== s.lap) {
      lap = s.lap
      console.log(
        '✓ party lap',
        lap,
        'scores',
        s.players.map((p) => p.score),
      )
    }
    const active = pages[seats.indexOf(s.turn)]
    if (s.phase === 'roll') {
      await press(active, 'roll', s.step)
    } else if (s.phase === 'pick') {
      // Prefer reaching the destination or sending an opponent home.
      const value = (m) => m.to + (m.to === 56 ? 60 : 0) + m.hit.length * 15
      const m = s.moves.reduce((a, b) => (value(a) > value(b) ? a : b))
      assert.equal(m.route.at(-1), m.to)
      assert.ok(m.group.includes(m.plane))
      assert.ok(m.to >= 0 && m.to <= 56)
      await press(active, 'pick' + m.plane, s.step)
    } else if (s.phase === 'mini') {
      const kind = await playMini(pages, logs, shots && capture)
      const cycle = modes.slice(modes.length - (modes.length % 6))
      assert.ok(!cycle.includes(kind), 'repeated minigame before deck was exhausted')
      assert.notEqual(modes.at(-1), kind, 'consecutive minigames on reshuffle')
      modes.push(kind)
    } else if (s.phase === 'award') {
      assert.ok(s.players.every((p) => p.boost > 0 && p.boost <= 4))
    } else assert.equal(s.phase, 'fly')
    await reaches(s.step)
  }
  await both((p) => stage(p, 'done').waitFor())
  assert.equal(first.state.winner, logs.get(b).state.winner)
  assert.deepEqual(positions(first), positions(logs.get(b)))
  assert.equal(first.state.mode, 'party')
  assert.equal(first.state.lap, 12)
  assert.equal(modes.length, 12)
  assert.ok(first.state.players.every((p) => p.planes.length === 4))
  assert.equal(first.state.champion.alias, logs.get(b).state.champion.alias)
  const rankings = first.state.champion.standings
  assert.equal(rankings.length, 2)
  assert.equal(rankings[0].alias, first.state.champion.alias)
  assert.deepEqual(rankings, logs.get(b).state.champion.standings)
  await both(async (p) => {
    for (const type of ['roll', 'pick'])
      assert.equal(
        logs.get(p).sent.filter((m) => m.type === type).length,
        12,
        'Expected 12 manual ' + type + ' actions',
      )
  })
  const scores = seats.map((n) => first.state.players.find((p) => p.seat === n).score)
  assert.ok(scores.every((n) => n > 0))
  console.log('PASS party win from both clients, challenge types', modes, 'points', scores)
  if (process.env.FRIEND_SHOT) await b.screenshot({ path: process.env.FRIEND_SHOT })
  await press(b, 'restart')
  await both((p) => stage(p, 'roll').waitFor())
  assert.equal(first.state.turn, await seat(b))
  assert.ok(first.state.players.every((p) => p.score === 0 && p.coins === 8 && p.planes.every((n) => n === -1)))
  const scoreURL = origin + '/api/communities/1/scores'
  const stale = await (await b.request.get(scoreURL)).json()
  stale.party = 0
  await b.route(scoreURL, (r) => r.fulfill({ json: stale }), { times: 1 })
  const delayed = b.waitForResponse(scoreURL)
  await both((p) => click(p, '关闭'))
  await delayed
  await both(async (p, i) => {
    await p
      .locator('.game-row.row-party')
      .getByText('最佳 ' + scores[i], { exact: true })
      .waitFor()
    const response = await p.request.get(scoreURL)
    assert.equal((await response.json()).party, scores[i])
  })
  console.log('PASS restart and both personal records in lobby, stale read and persistence')
}
try {
  const pages = await Promise.all(
    [1280, 375].map((width) =>
      browser.newPage({
        viewport: { width, height: 812 },
        hasTouch: width === 375,
        isMobile: width === 375,
        locale: 'zh-CN',
      }),
    ),
  )
  const [a, b] = pages
  const logs = new Map(pages.map((p) => [p, observeParty(p)]))
  for (const page of pages) {
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => {
      errors.push(e.name)
      if (process.env.PARTY_TRACE) console.log(e.message, e.stack?.slice(0, 500))
    })
  }
  await a.goto(origin)
  await openRegistration(a, seed)
  await a.getByPlaceholder('给你的社区起个名字', { exact: false }).fill('树下的夏天')
  await fill(a, 'first-tree', creationCode(), '小鸭')
  await click(a, '注册并创建社区')
  const old = await invite(a).inputValue()
  await b.goto(origin)
  await openRegistration(b, old)
  const secret = creationCode()
  await fill(b, 'second-tree', secret, '青蛙')
  await click(a, '立即更换邀请码')
  await click(a, '确定更换')
  await a.waitForFunction((code) => {
    const current = document.querySelector('.code-field')?.value
    return !!current && current !== code
  }, old)
  const updated = await invite(a).inputValue()
  await click(a, '关闭')
  await click(b, '注册并加入社区')
  await b.getByRole('alert').waitFor()
  assert.equal(await b.locator('.feed').count(), 0)
  await b.locator('.modal').getByLabel('新邀请码', { exact: true }).fill(updated)
  const retained =
    (await user(b).inputValue()) === 'second-tree' &&
    (await password(b).inputValue()) === secret &&
    (await button(b, '青蛙').getAttribute('aria-pressed')) === 'true'
  console.log('Registration retained after rotation:', retained)
  assert.ok(retained, 'rotation made the member lose the registration form')
  await click(b, '注册并加入社区')
  await b.locator('.feed').waitFor()
  await click(a, '写树洞')
  await a.getByLabel('树洞正文').fill('来 9 号房一起飞一圈？')
  await click(a, '匿名发布')
  await a.locator('.post').waitFor()
  await b.reload()
  await click(b, '查看评论')
  await b.getByLabel('评论', { exact: true }).fill('我来挑战你的纪录。')
  await click(b, '发送')
  await b.locator('.reply').waitFor()
  await click(b, '关闭')
  await click(a, '通知')
  await a.locator('.notification-item').filter({ hasText: '我来挑战' }).click()
  await a.locator('.reply').waitFor()
  await click(a, '关闭')
  await click(a, '摸鱼游戏')
  await a.locator('.game-library .row-party').click()
  await chooseRoom(a, 9)
  await a.locator('.party-game').waitFor()
  await a.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await a.bringToFront()
  await click(a, '复制房间链接')
  await button(a, '已复制').waitFor()
  const link = await a.evaluate(() => navigator.clipboard.readText())
  assert.equal(link, origin + '/#play/1/party/9')
  await b.goto(link)
  await Promise.all(pages.map((p) => p.locator('.online').filter({ hasText: '2/6' }).waitFor()))
  console.log('PASS invite, post, reply, notification, shared link and meetup')
  await play(pages, logs)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.close()
}
