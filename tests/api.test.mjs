import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import api from '../server/api.js'
import { openDatabase } from '../server/sqlite.js'
import { recordBest } from '../server/records.js'
import { authorize } from '../server/room.js'
import { creationCode, inviteSpec, joinOtherCommunity } from './invite-fixtures.mjs'

const origin = 'https://treehole.test'
const password = '🦊匿名树洞 2026'
const owner = {
  username: '只用于登录',
  password,
  avatar: 0,
  communityName: '露营地',
  inviteCode: creationCode(),
}
const guest = { username: '来访者', password, avatar: 11 }
const base = '/communities/1'
const invites = base + '/invite'
const posts = base + '/posts'

function setup(t) {
  const DB = openDatabase(':memory:')
  t.after(() => DB.close())
  return { DB, CREATION_INVITES: inviteSpec(owner.inviteCode) }
}

function client(env) {
  let cookie = ''
  let context = null
  async function request(path, body, status = 200, method = body ? 'POST' : 'GET', headers = {}) {
    const url = origin + '/api' + path
    const response = await api.fetch(
      new Request(url, {
        method,
        headers: { cookie, origin, 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    )
    if (response.headers.has('Set-Cookie')) {
      const value = response.headers.get('Set-Cookie')
      assert.match(value, /HttpOnly; SameSite=Strict; Secure/)
      cookie = value.split(';')[0]
    }
    assert.match(response.headers.get('Cache-Control'), /no-store/)
    context = response.headers.get('X-Treehole-Context')
    const data = await response.json()
    const accepted = Array.isArray(status) ? status : [status]
    assert.ok(accepted.includes(response.status), method + ' ' + path + ' returned ' + response.status)
    if (response.status !== 200) assert.deepEqual(Object.keys(data), ['error'])
    return data
  }
  request.getCookie = () => cookie
  request.getContext = () => context
  return request
}

test('a stale tab cannot read, write, log out, rotate an invitation or claim a game seat as the next login', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const bContext = b.getContext()
  await a('/me')
  const aContext = a.getContext()
  const marker = 'X-Treehole-Context'
  assert.match(aContext, /^[\w-]{22}$/)
  assert.match(bContext, /^[\w-]{22}$/)
  assert.notEqual(aContext, bContext)
  assert.ok(!a.getCookie().includes(aContext))
  const me = await a('/me', undefined, 200, 'GET', { [marker]: aContext })
  assert.equal(a.getContext(), aContext)
  assert.ok(!JSON.stringify(me).includes(aContext))
  const original = await a(invites)
  const previous = { [marker]: bContext }
  const changes = () => env.DB.prepare('SELECT total_changes() AS n').first().n
  const before = changes()
  for (const [path, body] of [
    [posts, undefined],
    [posts, { category: '日常', content: '不要发送' }],
    [invites, undefined],
    [invites, {}],
    ['/avatar', { avatar: 2 }],
    ['/logout', {}],
  ])
    await a(path, body, 401, body ? 'POST' : 'GET', previous)
  assert.equal(changes(), before)
  assert.deepEqual(await a(invites), original)
  assert.equal((await a('/me')).user.username, owner.username)
  const seat = (context) =>
    authorize(
      new Request(origin + '/api' + base + '/play/party/1', {
        headers: { origin, cookie: a.getCookie(), 'Sec-WebSocket-Protocol': 'treehole.' + context },
      }),
      env.DB,
    )
  assert.equal((await seat(bContext)).code, 4005)
  assert.equal((await seat(aContext)).player.alias, me.communities[0].alias)
  await a('/login', { username: owner.username, password: owner.password })
  assert.notEqual(a.getContext(), aContext)
  await a('/logout', {}, 401, 'POST', { [marker]: aContext })
  assert.equal((await a('/me')).user.username, owner.username)
})

async function twoMembers(env) {
  const a = client(env)
  const b = client(env)
  await a('/register', owner)
  const { code } = await a(invites)
  await b('/register', { ...guest, inviteCode: code })
  return { a, b, code }
}

test('nicknames belong to a membership and two people cannot claim the same normalized name', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const path = base + '/nickname'
  const first = async (member) => (await member('/me')).communities.find((c) => c.id === 1)
  const mine = await first(a)
  const theirs = await first(b)
  assert.ok(mine.nickname && theirs.nickname && mine.nickname !== theirs.nickname)
  await a(path, { nickname: theirs.nickname }, 409)
  for (const nickname of [null, 1, '   ', '\u200d', '\u0301', 'a\u202eb', '🦊'.repeat(17)]) {
    await a(path, { nickname }, 400)
  }
  await a(path, { nickname: '花朵', alias: theirs.alias }, 400)
  await client(env)(path, { nickname: '花朵' }, 401)
  assert.deepEqual(await first(a), mine)
  assert.deepEqual(await a(path, { nickname: '  Café   小岛  ' }), { nickname: 'Café 小岛' })
  for (const nickname of ['ＣＡＦÉ 小岛', 'cafe\u0301 小岛', 'Cafe\u200b\u0301　小岛']) {
    const conflict = await b(path, { nickname }, 409)
    assert.deepEqual(conflict, { error: '这个昵称在本社区已被使用' })
  }
  assert.deepEqual(await first(b), theirs)
  await b(path, { nickname: mine.nickname })
  const community = await joinOtherCommunity(env, client(env), a, '另一个树洞')
  const other = '/communities/' + community.id + '/nickname'
  await b(other, { nickname: '隔壁' }, 403)
  await a(other, { nickname: 'Café 小岛' })
  const results = await Promise.all([a, b].map((member) => member(path, { nickname: '同名' }, [200, 409])))
  assert.equal(results.filter((r) => r.nickname === '同名').length, 1)
  assert.equal(results.filter((r) => r.error).length, 1)
  const profiles = await Promise.all([a, b].map(first))
  assert.equal(profiles.filter((p) => p.nickname === '同名').length, 1)
  assert.deepEqual(
    profiles.map((p) => p.alias),
    [mine.alias, theirs.alias],
  )
  assert.equal((await a('/me')).communities.find((c) => c.id === community.id).nickname, 'Café 小岛')
})

test('the one-time moderation grant selects exactly one existing login, never future registrations', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-admin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'legacy.sqlite')
  const previous = openDatabase(path)
  // Simulate the last schema before the role was introduced, with two distinct accounts.
  previous.prepare('DROP TABLE post_admins').run()
  previous.prepare("DELETE FROM local_migrations WHERE name='0008_post_admins.sql'").run()
  previous.prepare("INSERT INTO users VALUES (1,'Spruce','s','h',2),(2,'spruce','s','h',3)").run()
  previous.close()
  openDatabase(path, 'Spruce').close()
  const db = openDatabase(path, 'spruce')
  t.after(() => db.close())
  const admins = () =>
    db
      .prepare('SELECT user_id FROM post_admins')
      .all()
      .results.map((row) => row.user_id)
  assert.deepEqual(admins(), [1])
  db.prepare('DELETE FROM users WHERE id=1').run()
  db.prepare("INSERT INTO users(username, salt, password_hash, avatar) VALUES ('Spruce','s','h',3)").run()
  assert.deepEqual(admins(), [])
  const fresh = join(dir, 'fresh.sqlite')
  const empty = openDatabase(fresh, 'Future')
  empty.prepare("INSERT INTO users(username, salt, password_hash, avatar) VALUES ('Future','s','h',2)").run()
  empty.close()
  const reopened = openDatabase(fresh, 'Future')
  t.after(() => reopened.close())
  assert.equal(reopened.prepare('SELECT 1 FROM post_admins').first(), null)
})

test('a post admin stays anonymous, follows membership, and can moderate posts only', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const regular = (await a(posts, { category: '心事', content: '普通成员发帖' })).post
  const admin = (await b(posts, { category: '日常', content: '原有内容' })).post
  const path = posts + '/' + regular.id
  const other = posts + '/' + admin.id
  await b(path, { isAdmin: true }, 400, 'DELETE')
  await b(path + '?isAdmin=true', {}, 403, 'DELETE')
  await a(posts, { content: '伪造', category: '日常', isAdmin: true }, 400)
  const add = env.DB.prepare('INSERT INTO post_admins SELECT id FROM users WHERE username = ?')
  add.bind(guest.username).run()
  assert.equal((await b('/me')).user.isAdmin, true)
  assert.equal((await b('/login', { username: guest.username, password })).user.isAdmin, true)
  assert.equal((await b('/avatar', { avatar: 5 })).user.isAdmin, true)
  assert.equal((await a('/me')).user.isAdmin, undefined)
  assert.deepEqual(await b(invites), await a(invites))
  await b(invites, {}, 403)
  await b('/communities', { name: '管理员也不能新建社区' }, 403)
  await a(other, {}, 403, 'DELETE')
  const self = (await b(posts, { category: '心事', content: '新内容' })).post
  assert.ok(self.mine && self.isAdmin)
  const reply = (await a(path + '/comments', { content: '普通评论' })).comment
  await b(path + '/comments/' + reply.id, {}, 403, 'DELETE')
  assert.equal((await b(path + '/comments', { content: '匿名回复' })).comment.isAdmin, true)
  const thread = await a(path)
  assert.equal(thread.comments[1].isAdmin, true)
  assert.equal(thread.comments[1].mine, false)
  assert.equal(thread.comments[0].isAdmin, undefined)
  assert.equal((await b(path)).post.mine, false)
  const saved = await a(other + '/save', { saved: true })
  const inbox = await a(base + '/notifications')
  assert.ok(inbox.items.some((row) => row.kind === 'comment' && row.isAdmin))
  const publicData = [thread, inbox, saved, await a(other)]
  for (const suffix of ['', '?sort=hot', '?filter=saved']) {
    const page = await a(posts + suffix)
    const row = page.posts.find((p) => p.id === admin.id)
    assert.ok(row.isAdmin && !row.mine && row.alias === admin.alias && row.saved)
    publicData.push(page)
  }
  for (const secret of [guest.username, owner.username, 'username', 'userId', 'user_id', password]) {
    assert.ok(!JSON.stringify(publicData).includes(secret))
  }
  const community = await joinOtherCommunity(env, client(env), a, '独立社区')
  const elsewhere = '/communities/' + community.id + '/posts'
  const second = (await a(elsewhere, { category: '心事', content: '第二个社区的内容' })).post
  await b(elsewhere + '/' + second.id, {}, 403, 'DELETE')
  await b(posts + '/' + second.id, {}, 404, 'DELETE')
  await b(path, {}, 200, 'DELETE')
  await a(path, undefined, 404)
  assert.equal((await a(posts)).total, 2)
  assert.equal((await a(elsewhere)).total, 1)
  assert.equal((await a('/me')).user.username, owner.username)
  assert.ok(!(await a(base + '/notifications')).items.some((row) => row.postId === regular.id))
  env.DB.prepare('DELETE FROM post_admins').run()
  const remaining = (await a(posts, { category: '分享', content: '保留此帖' })).post
  await b(posts + '/' + remaining.id, {}, 403, 'DELETE')
  assert.equal((await b('/me')).user.isAdmin, undefined)
})

test('missing, invalid and expired invitations cannot create an account or a community', async (t) => {
  const env = setup(t)
  const outsider = client(env)
  const expired = creationCode()
  env.CREATION_INVITES += ',' + inviteSpec(expired, Date.now() - 1)
  for (const code of [undefined, '', false, 'broken', creationCode(), expired]) {
    await outsider('/invites/check', { code }, 400)
    await outsider('/register', { ...owner, inviteCode: code }, 400)
  }
  // No configuration must fail closed even for the first user.
  delete env.CREATION_INVITES
  await outsider('/register', owner, 400)
  await outsider('/register', guest, 400)
  await outsider('/communities', { name: '绕过邀请' }, 401)
  await outsider('/communities/join', { code: owner.inviteCode }, 401)
  assert.equal(outsider.getCookie(), '')
  for (const table of ['users', 'communities', 'members', 'sessions', 'used_creation_invites']) {
    assert.equal(env.DB.prepare('SELECT count(*) AS n FROM ' + table).first().n, 0)
  }
})

test('checking an invite exposes only its purpose and never grants membership or changes that purpose', async (t) => {
  const env = setup(t)
  const a = client(env)
  const outsider = client(env)
  const create = owner.inviteCode
  assert.deepEqual(await a('/invites/check', { code: create }), { creating: true })
  await a('/register', { ...guest, inviteCode: create }, 400)
  assert.equal(a.getCookie(), '')
  await a('/register', owner)
  const { code } = await a(invites)
  assert.notEqual(code, create)
  await a(posts, { category: '分享', content: '仅成员可见' })
  await outsider('/invites/check', { code: create }, 400)
  await outsider('/register', { ...owner, username: guest.username }, 400)
  assert.deepEqual(await outsider('/invites/check', { code }), { creating: false })
  assert.equal(outsider.getCookie(), '')
  assert.deepEqual(await outsider('/me'), { user: null, communities: [] })
  for (const path of [posts, posts + '/1', invites, base + '/scores', base + '/notifications']) {
    await outsider(path, undefined, 401)
  }
  await outsider('/register', { ...guest, communityName: '新社区', inviteCode: code }, 400)
  assert.equal(outsider.getCookie(), '')
  const joined = await outsider('/register', { ...guest, inviteCode: code })
  assert.equal(joined.communities.length, 1)
  assert.equal(joined.communities[0].id, 1)
  assert.equal(joined.communities[0].isOwner, false)
  assert.equal((await outsider(posts)).posts[0].content, '仅成员可见')
})

test('concurrent redemption of a single creation invite admits exactly one account', async (t) => {
  const env = setup(t)
  const contenders = [client(env), client(env)]
  const results = await Promise.all(
    contenders.map((request, i) => request('/register', { ...owner, username: 'owner-' + i }, [200, 400])),
  )
  assert.equal(results.filter((result) => result.user).length, 1)
  assert.equal(results.filter((result) => result.error).length, 1)
  for (const [index, request] of contenders.entries()) {
    const admitted = !!results[index].user
    assert.equal(!!request.getCookie(), admitted)
    await request(posts, undefined, admitted ? 200 : 401)
  }
  for (const table of ['users', 'sessions', 'members', 'communities', 'used_creation_invites']) {
    assert.equal(env.DB.prepare('SELECT count(*) AS n FROM ' + table).first().n, 1)
  }
})

test('a failed registration does not consume its creation invite', async (t) => {
  const env = setup(t)
  const other = creationCode()
  env.CREATION_INVITES += ',' + inviteSpec(other)
  const a = client(env),
    b = client(env)
  await a('/register', owner)
  await a('/communities/join', { code: other }, 400)
  await b('/register', { ...owner, inviteCode: other }, 409)
  assert.equal(b.getCookie(), '')
  assert.deepEqual(await b('/invites/check', { code: other }), { creating: true })
  const created = await b('/register', { ...guest, inviteCode: other, communityName: '第二个社区' })
  assert.equal(created.communities[0].isOwner, true)
  assert.equal(created.communities[0].id, 2)
  await b(posts, undefined, 403)
  await b('/invites/check', { code: other }, 400)
})

test('invitation checks have their own per-source attempt limit', async (t) => {
  const env = setup(t)
  const outsider = client(env)
  for (let i = 0; i < 40; i++) await outsider('/invites/check', { code: creationCode() }, 400)
  const valid = { code: owner.inviteCode }
  await outsider('/invites/check', valid, 429)
  assert.deepEqual(await outsider('/invites/check', valid, 200, 'POST', { 'cf-connecting-ip': '192.0.2.5' }), {
    creating: true,
  })
})

test('credentials, preset avatars, sessions and logout survive the right boundaries', async (t) => {
  const env = setup(t)
  const a = client(env)
  assert.deepEqual(await a('/me'), { user: null, communities: [] })
  await a(posts, undefined, 401)
  for (const invalid of [
    { username: ' ' },
    { username: 'x'.repeat(33) },
    { password: '1234567' },
    { password: 'x'.repeat(129) },
    { avatar: 12 },
    { avatar: -1 },
    { avatar: 3.1 },
    { avatar: 'x.svg' },
    { communityName: '' },
    { inviteCode: 'both' },
    { image: 'test' },
  ])
    await a('/register', { ...owner, ...invalid }, 400)
  const me = await a('/register', owner)
  assert.deepEqual(me.user, { username: owner.username, avatar: 0 })
  assert.equal(me.communities[0].isOwner, true)
  assert.match(String(me.communities[0].alias), /^\d{6}$/)
  assert.deepEqual(await a('/me'), me)
  const stored = env.DB.prepare('SELECT password_hash, salt FROM users').first()
  assert.notEqual(stored.password_hash, password)
  assert.ok(stored.salt.length >= 20)
  const cookie = a.getCookie()
  assert.ok(!cookie.includes(owner.username))
  assert.notEqual(cookie.split('=')[1], env.DB.prepare('SELECT token_hash FROM sessions').first().token_hash)
  const { code } = await a(invites)
  await a('/register', { ...guest, username: owner.username, inviteCode: code }, 409)
  await a('/avatar', { avatar: 12 }, 400)
  await a('/avatar', { avatar: 4, file: 'file' }, 400)
  await a('/avatar', { avatar: 4 })
  await a('/reset-password', {}, 404)
  await a('/logout', {})
  assert.equal((await a('/me', undefined, 200, 'GET', { cookie })).user, null)
  await a('/login', { username: owner.username, password: 'wrongpassword' }, 401)
  const restored = await a('/login', { username: owner.username, password })
  assert.equal(restored.user.avatar, 4)
  assert.deepEqual(restored.communities, me.communities)
  assert.notEqual(a.getCookie(), cookie)
  env.DB.prepare('UPDATE sessions SET expires_at = 0').run()
  assert.equal((await a('/me')).user, null)
})

// The client helper records context per response. Keep the page's marker
// through failed submissions just as an already open tab would.
function passwordForm(member) {
  const headers = { 'X-Treehole-Context': member.getContext() }
  return (body, status = 200) => member('/password', body, status, 'POST', headers)
}

test('changing a password requires the current login, page marker and exact valid fields', async (t) => {
  const env = setup(t)
  const a = client(env)
  const body = { currentPassword: creationCode(), newPassword: creationCode() }
  await a('/password', body, 401)
  const me = await a('/register', { ...owner, password: body.currentPassword })
  const cookie = a.getCookie()
  const change = passwordForm(a)
  await a('/password', body, 403)
  await a('/password', body, 401, 'POST', { 'X-Treehole-Context': creationCode().slice(0, 22) })
  for (const fields of [
    { username: guest.username },
    { currentPassword: undefined },
    { currentPassword: null },
    { newPassword: undefined },
    { newPassword: 12345678 },
    { newPassword: '🦊'.repeat(7) },
    { newPassword: '🦊'.repeat(129) },
    { newPassword: creationCode() + '\ud800' },
    { newPassword: body.currentPassword },
  ])
    await change({ ...body, ...fields }, 400)
  const wrong = await change({ ...body, currentPassword: creationCode() }, 403)
  assert.deepEqual(wrong, { error: '当前密码不正确' })
  assert.ok(a.getCookie() === cookie)
  assert.deepEqual(await a('/me'), me)
  await change(body)
})

test('password changes renew one browser, revoke other sessions and keep profiles, posts and scores', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const other = client(env)
  const login = { username: owner.username, password }
  await other('/login', login)
  const changeElsewhere = passwordForm(other)
  await joinOtherCommunity(env, client(env), a, '黄昏')
  await a(base + '/nickname', { nickname: '雨后' })
  env.DB.prepare('INSERT INTO post_admins SELECT id FROM users WHERE username = ?').bind(owner.username).run()
  const { post } = await a(posts, { category: '心事', content: '保留原帖' })
  const before = await a('/me')
  const marker = a.getContext()
  const oldCookie = a.getCookie()
  const credentials = () =>
    env.DB.prepare('SELECT password_hash, salt FROM users WHERE username = ?').bind(owner.username).first()
  const old = credentials()
  await recordBest(env.DB, 1, before.communities[0].alias, 'party', 113)
  const next = ' ' + creationCode().repeat(3).slice(0, 125) + '🦊 '
  const change = { currentPassword: password, newPassword: next }
  assert.deepEqual(await passwordForm(a)(change), { ok: true })
  assert.ok(a.getCookie() !== oldCookie && a.getContext() && a.getContext() !== marker)
  const current = { 'X-Treehole-Context': a.getContext() }
  assert.deepEqual(await a('/me', undefined, 200, 'GET', current), before)
  const updated = credentials()
  assert.ok(
    updated.salt !== old.salt && updated.password_hash !== old.password_hash && updated.password_hash !== next,
  )
  await a(posts, undefined, 401, 'GET', { 'X-Treehole-Context': marker })
  await a(posts, undefined, 401, 'GET', { cookie: oldCookie })
  await other(posts, undefined, 401)
  await changeElsewhere(change, 401)
  const seat = (account) =>
    authorize(
      new Request(origin + '/api' + base + '/play/party/1', {
        headers: { cookie: account.getCookie(), origin },
      }),
      env.DB,
    )
  assert.equal(await seat(other), null)
  assert.equal((await seat(a)).best, 113)
  assert.equal((await b('/me')).user.username, guest.username)
  const fresh = client(env)
  await fresh('/login', login, 401)
  await fresh('/login', { ...login, password: next.trim() }, 401)
  assert.deepEqual(await fresh('/login', { ...login, password: next }), before)
  assert.deepEqual((await fresh(posts)).posts[0], post)
})

test('password verification limits follow the account across sessions and expire after one minute', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const other = client(env)
  await other('/login', { username: owner.username, password })
  await a('/me')
  const changes = [passwordForm(a), passwordForm(other)]
  const body = { currentPassword: password, newPassword: creationCode().slice(0, 8) }
  for (let i = 0; i < 5; i++) await changes[i % 2]({ ...body, currentPassword: creationCode() }, 403)
  await changes[1](body, 429)
  await passwordForm(b)(body)
  t.mock.timers.tick(60_001)
  await changes[0](body)
})

test('only one concurrent password change wins and its session remains valid', async (t) => {
  const env = setup(t)
  const members = [client(env), client(env)]
  await members[0]('/register', owner)
  await members[1]('/login', { username: owner.username, password })
  const next = [creationCode(), creationCode()]
  const results = await Promise.all(
    members.map((member, i) =>
      passwordForm(member)({ currentPassword: password, newPassword: next[i] }, [200, 401, 403]),
    ),
  )
  assert.equal(results.filter((result) => result.ok).length, 1)
  const winner = results.findIndex((result) => result.ok)
  await members[winner](posts)
  await members[1 - winner](posts, undefined, 401)
  await client(env)('/login', { username: owner.username, password: next[1 - winner] }, 401)
  await client(env)('/login', { username: owner.username, password: next[winner] })
})

test('an in-flight login verified against the old password cannot issue a session after rotation', async (t) => {
  const env = setup(t)
  const a = client(env)
  const other = client(env)
  await a('/register', owner)
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle)
  t.mock.method(
    crypto.subtle,
    'deriveBits',
    async (...args) => {
      const result = await derive(...args)
      started.resolve()
      await resume.promise
      return result
    },
    { times: 1 },
  )
  const attempt = other('/login', { username: owner.username, password }, 401)
  await started.promise
  try {
    await passwordForm(a)({ currentPassword: password, newPassword: creationCode() })
  } finally {
    resume.resolve()
  }
  await attempt
  assert.ok(!other.getCookie())
  await a(posts)
})

test('members can share an invitation but cannot use it or an existing account to found a community', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const changes = () => env.DB.prepare('SELECT total_changes() AS n').first().n
  const before = changes()
  const invite = await b(invites)
  assert.deepEqual(Object.keys(invite).sort(), ['code', 'expiresAt'])
  assert.deepEqual(invite, await a(invites))
  assert.equal(changes(), before)
  const { code } = invite
  for (const request of [a, b]) {
    await request('/communities', { name: '新树洞' }, 403)
    await request('/communities/join', { code, name: '新树洞' }, 400)
  }
  const c = client(env)
  const signup = { ...guest, username: '受邀成员', inviteCode: code }
  await c('/register', { ...signup, communityName: '新树洞' }, 400)
  const { communities } = await c('/register', signup)
  assert.equal(communities.length, 1)
  assert.equal(communities[0].id, 1)
  assert.equal(communities[0].isOwner, false)
  assert.deepEqual(await c(invites), invite)
  await c(invites, {}, 403)
  assert.deepEqual(await b(invites), invite)
  assert.equal(env.DB.prepare('SELECT count(*) AS n FROM communities').first().n, 1)
  // Concurrent opens by two different members should write one new code in total.
  env.DB.prepare('UPDATE communities SET invite_expires = ? WHERE id = 1')
    .bind(Date.now() - 1)
    .run()
  const expired = changes()
  const [next, parallel] = await Promise.all([b(invites), c(invites)])
  assert.notEqual(next.code, code)
  assert.deepEqual(next, parallel)
  assert.deepEqual(await a(invites), next)
  assert.equal(changes(), expired + 1)
})

test('only the founder can rotate a live invite but members can renew it after expiry', async (t) => {
  const env = setup(t)
  const { a, b, code } = await twoMembers(env)
  assert.match(code, /^[\w-]{43}$/)
  const initial = await a(invites)
  assert.equal(code, initial.code)
  assert.ok(initial.expiresAt <= Date.now() + 86_400_000)
  assert.ok(initial.expiresAt > Date.now() + 86_390_000)
  assert.deepEqual(await b(invites), initial)
  await b(invites, {}, 403)
  assert.deepEqual(await a(invites), initial)
  const joined = await b('/communities/join', { code })
  assert.equal(joined.community.memberCount, 2)
  const { post } = await b(posts, { category: '心事', content: '只留在露营地' })
  const refreshed = await a(invites, {})
  assert.notEqual(refreshed.code, code)
  assert.deepEqual(await b(invites), refreshed)
  const c = client(env)
  const signup = { ...guest, username: '新来的' }
  await c('/invites/check', { code }, 400)
  await c('/register', { ...signup, inviteCode: code }, 400)
  assert.equal(env.DB.prepare('SELECT count(*) AS n FROM users').first().n, 2)

  // The old code must fail even before a member opens the share dialog.
  const overdue = Date.now() - 36 * 60 * 60 * 1000
  env.DB.prepare('UPDATE communities SET invite_expires = ?').bind(overdue).run()
  await c('/invites/check', { code: refreshed.code }, 400)
  await c('/register', { ...signup, inviteCode: refreshed.code }, 400)
  await b(invites, {}, 403)
  const [next, parallel] = await Promise.all([b(invites), a(invites)])
  assert.deepEqual(next, parallel)
  assert.deepEqual(await a(invites), next)
  assert.notEqual(next.code, refreshed.code)
  assert.equal(next.expiresAt, overdue + 2 * 86_400_000)
  assert.deepEqual(await c('/invites/check', { code: next.code }), { creating: false })
  const third = await c('/register', { ...signup, inviteCode: next.code })
  assert.equal(third.communities[0].id, joined.community.id)
  assert.equal(third.communities[0].memberCount, 3)
  assert.equal((await c(posts)).posts[0].id, post.id)
  await b('/logout', {})
  const oldMember = await b('/login', { username: guest.username, password })
  assert.equal(oldMember.communities[0].alias, post.alias)
  assert.equal((await b(posts)).posts[0].mine, true)
})

test('an invite revoked during registration leaves no account or session behind', async (t) => {
  const env = setup(t)
  const a = client(env)
  await a('/register', owner)
  const { code } = await a(invites)
  const batch = env.DB.batch
  env.DB.batch = (statements) => {
    env.DB.prepare('UPDATE communities SET invite_expires = 0').run()
    return batch(statements)
  }
  const b = client(env)
  await b('/register', { ...guest, inviteCode: code }, 400)
  for (const table of ['users', 'sessions', 'members']) {
    assert.equal(env.DB.prepare('SELECT count(*) AS n FROM ' + table).first().n, 1)
  }
})

test('different communities stay isolated even for a user belonging to both', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const { post } = await b(posts, { category: '日常', content: '第一社区' })
  const founder = client(env)
  const community = await joinOtherCommunity(env, founder, a, '第二社区')
  const other = '/communities/' + community.id
  const items = other + '/posts'
  const wrongPath = items + '/' + post.id
  await b(items, undefined, 403)
  await b(items, { category: '分享', content: '无权限发帖' }, 403)
  await b(other + '/scores', undefined, 403)
  await b(other + '/invite', undefined, 403)
  await b(other + '/invite', {}, 403)
  await founder(invites, undefined, 403)
  await a(other + '/invite', {}, 403)
  await a(wrongPath, undefined, 404)
  await a(wrongPath + '/like', { liked: true }, 404)
  await a(wrongPath + '/comments', { content: '无权限评论' }, 404)
  await a(wrongPath, {}, 404, 'DELETE')
  assert.equal((await a(items)).total, 0)
  const invite = await a(other + '/invite')
  assert.deepEqual(invite, await founder(other + '/invite'))
  const result = await b('/communities/join', { code: invite.code })
  assert.equal(result.community.name, '第二社区')
  assert.equal(result.community.isOwner, false)
  assert.deepEqual(await b(other + '/invite'), invite)
  assert.equal((await b('/me')).communities.length, 2)
  await b(items, { category: '分享', content: '第二社区' })
  assert.equal((await b(items)).total, 1)
  assert.equal((await b(posts)).total, 1)
  assert.equal((await b(items + '?q=第一社区')).posts.length, 0)
  assert.equal((await a(posts)).posts[0].likes, 0)
})

test('anonymous posts, replies, idempotent likes/saves, filters, search and deletion', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const plain = '日常 #100%\n<em>这是纯文本</em>\nhttps://example.test/pic.png'
  const { post } = await a(posts, { category: '分享', content: plain })
  const path = posts + '/' + post.id
  const newer = await b(posts, { category: '提问', content: '第二篇' })
  for (const liked of [true, true, false, false, true]) {
    const result = await b(path + '/like', { liked })
    assert.equal(result.post.likes, Number(liked))
    assert.equal(result.post.liked, liked)
  }
  for (const saved of [true, true, false, false, true]) {
    await b(path + '/save', { saved })
    assert.equal((await b(posts + '?filter=saved')).posts.length, Number(saved))
  }
  assert.equal((await a(posts + '?filter=saved')).posts.length, 0)
  assert.equal((await b(posts + '?filter=mine')).posts[0].id, newer.post.id)
  const latest = await a(posts + '?limit=1')
  assert.equal(latest.hasMore, true)
  assert.equal(latest.posts[0].id, newer.post.id)
  assert.equal((await a(posts + '?offset=1&limit=1')).hasMore, false)
  assert.equal((await a(posts + '?sort=hot')).posts[0].id, post.id)
  assert.equal((await b(posts + '?q=%25&category=分享')).posts.length, 1)
  assert.equal((await b(posts + '?q=第二篇&category=分享')).posts.length, 0)
  assert.equal((await b(posts + '?category=提问')).total, 2)
  const { comment } = await b(path + '/comments', { content: '第一条' })
  await a(path + '/comments', { content: '第二条' })
  await b('/avatar', { avatar: 6 })
  const details = await a(path)
  assert.equal(details.post.content, plain)
  assert.equal(details.post.commentCount, 2)
  assert.equal(details.comments[0].mine, false)
  assert.equal(details.comments[1].mine, true)
  assert.equal(details.comments[0].avatar, 6)
  assert.equal(details.comments[0].alias, comment.alias)
  assert.equal(details.comments[1].alias, post.alias)
  assert.equal((await b(path)).post.mine, false)
  const serialized = JSON.stringify(details)
  for (const secret of [guest.username, owner.username, 'username', 'userId', 'user_id', password]) {
    assert.ok(!serialized.includes(secret))
  }
  await b(path, {}, 403, 'DELETE')
  const commentPath = path + '/comments/' + comment.id
  await a(commentPath, {}, 403, 'DELETE')
  await b(commentPath, {}, 200, 'DELETE')
  assert.equal((await b(path)).comments.length, 1)
  await a(path, {}, 200, 'DELETE')
  await b(path, undefined, 404)
  for (const table of ['comments', 'likes', 'saves']) {
    assert.equal(env.DB.prepare('SELECT count(*) AS n FROM ' + table).first().n, 0)
  }
})

test('only valid text payloads are accepted, including limits on Unicode length', async (t) => {
  const env = setup(t)
  const a = client(env)
  await a('/register', owner)
  const valid = { content: '普通发言', category: '吐槽' }
  for (const invalid of [
    { content: ' ' },
    { content: 'x\0y' },
    { content: [] },
    { content: 3 },
    { content: '😀'.repeat(2001) },
    { category: '其它' },
    { image: 'data:...' },
  ])
    await a(posts, { ...valid, ...invalid }, 400)
  await a(posts, { ...valid, content: 'x'.repeat(33000) }, 413)
  await a(posts, valid, 415, 'POST', { 'Content-Type': 'multipart/form-data' })
  await a(posts, valid, 403, 'POST', { origin: 'https://other.test' })
  await a(posts, valid, 403, 'POST', { 'sec-fetch-site': 'cross-site' })
  const path = posts + '/' + (await a(posts, { ...valid, content: '😀'.repeat(2000) })).post.id
  await a(path + '/comments', { content: '字'.repeat(500) })
  await a(path + '/comments', { content: '字'.repeat(501) }, 400)
  for (const q of ['limit=0', 'limit=51', 'offset=-1', 'category=其他', 'sort=0', 'filter=0']) {
    await a(posts + '?' + q, undefined, 400)
  }
})

test('throttled account attempts expire without disabling successful future logins', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const env = setup(t)
  const a = client(env)
  await a('/register', owner)
  const credentials = { username: owner.username, password }
  for (let i = 0; i < 9; i++) await a('/login', credentials)
  await a('/login', credentials, 429)
  t.mock.timers.tick(60_001)
  await a('/login', credentials)
})

test('account, session, community, content and server-only game records persist on disk', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-api-'))
  const file = join(dir, 'test.sqlite')
  const env = { DB: openDatabase(file), CREATION_INVITES: inviteSpec(owner.inviteCode) }
  t.after(() => {
    env.DB.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { a, b } = await twoMembers(env)
  const { alias } = (await a('/me')).communities[0]
  await a(posts, { category: '分享', content: '重启后仍然存在' })
  for (const score of [1, 32, 8]) await recordBest(env.DB, 1, alias, 'party', score)
  await assert.rejects(recordBest(env.DB, 1, alias, 'party', -1))
  await a(base + '/scores', { party: 999 }, 404)
  env.DB.close()
  env.DB = openDatabase(file)
  await client(env)('/invites/check', { code: owner.inviteCode }, 400)
  assert.equal((await b(posts)).posts[0].content, '重启后仍然存在')
  assert.deepEqual(await a(base + '/scores'), { party: 32 })
  assert.deepEqual(await b(base + '/scores'), { party: 0 })
})

test('invite checks and rejected enrollments share bounded store windows without writing SQL counters', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const env = setup(t)
  env.CREATION_INVITES = inviteSpec(owner.inviteCode, Date.now() + 120_000)
  const changes = () => env.DB.prepare('SELECT total_changes() AS n').first().n
  const before = changes()
  const visitor = client(env)
  const bad = creationCode()
  const headers = (i) => ({ 'cf-connecting-ip': '192.0.2.' + (1 + i) })
  const attempt = (i) =>
    Promise.all([
      visitor('/invites/check', { code: bad }, 400, 'POST', headers(i)),
      visitor('/register', { ...owner, inviteCode: bad }, [400, 429], 'POST', headers(i)),
    ])
  const results = await Promise.all(Array.from({ length: 60 }, (_, i) => attempt(i)))
  assert.equal(results.filter(([, r]) => r.error.includes('操作太快')).length, 12)
  const other = headers(61)
  await visitor('/invites/check', { code: owner.inviteCode }, 429, 'POST', other)
  await visitor('/register', owner, 429, 'POST', other)
  assert.equal(changes(), before)
  t.mock.timers.tick(59_999)
  await visitor('/invites/check', { code: owner.inviteCode }, 429, 'POST', other)
  t.mock.timers.tick(1)
  await visitor('/invites/check', { code: owner.inviteCode }, 200, 'POST', other)
  assert.equal(changes(), before)
  await visitor('/register', owner, 200, 'POST', other)
  assert.equal(env.DB.prepare('SELECT count(*) n FROM rate_limits').first().n, 2)
})

test('account protection survives a fresh store instance even if the short-lived windows are empty', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-account-budget-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.sqlite')
  const env = { DB: openDatabase(path), CREATION_INVITES: inviteSpec(owner.inviteCode) }
  t.after(() => env.DB.close())
  const member = client(env)
  await member('/register', owner)
  const key = { username: owner.username, password }
  env.DB.prepare('UPDATE rate_limits SET attempts=10').run()
  env.DB.close()
  env.DB = openDatabase(path)
  await member('/login', key, 429)
  assert.equal((await member('/me')).user.username, owner.username)
})

test('a wave of stale signup requests leaves working sign-in capacity for existing members', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const env = setup(t)
  const ownerClient = client(env)
  await ownerClient('/register', owner)
  const validLogin = { username: owner.username, password }
  const stale = { ...owner, inviteCode: creationCode() }
  for (let i = 0; i < 7; i++) await client(env)('/register', stale, 400)
  await client(env)('/register', stale, 429)
  await client(env)('/login', validLogin)
  t.mock.timers.tick(60_001)
  for (let i = 0; i < 30; i++) await client(env)('/register', { ...stale, username: 'guest' + i }, 400)
  await client(env)('/register', { ...stale, username: 'guest-31' }, 429)
  await client(env)('/login', validLogin)
  t.mock.timers.tick(60_001)
  for (let i = 0; i < 48; i++)
    await client(env)('/register', stale, 400, 'POST', { 'cf-connecting-ip': '192.0.2.' + (i + 1) })
  await client(env)('/register', stale, 429)
  const after = await client(env)('/login', validLogin)
  assert.deepEqual(after, await ownerClient('/me'))
})

test('expired throttles and sessions drain in bounded batches without affecting active sessions', async (t) => {
  const env = setup(t)
  const a = client(env)
  const b = client(env)
  const original = await a('/register', owner)
  const db = env.DB
  const insert = db.prepare('INSERT INTO rate_limits (bucket,attempts,expires_at) VALUES (?,1,0)')
  const session = db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,1,0)')
  db.atomic(() => {
    for (let i = 0; i < 80; i++) {
      insert.bind('expired-' + i).run()
      session.bind('session-' + i).run()
    }
  })
  const sizes = () =>
    ['rate_limits', 'sessions'].map(
      (name) => db.prepare('SELECT count(*) n FROM ' + name + ' WHERE expires_at=0').first().n,
    )
  const login = { username: owner.username, password }
  assert.deepEqual(sizes(), [80, 80])
  // An unsuccessful sign-in opens two new counters. No expired sessions
  // are removed here, and an active user's membership still resolves.
  const address = { 'cf-connecting-ip': '192.0.2.123' }
  await b('/login', { ...login, username: 'unused-local-name' }, 401, 'POST', address)
  assert.deepEqual(sizes(), [72, 80])
  assert.deepEqual(await a('/me'), original)
  assert.deepEqual(await b('/login', login, 200, 'POST', address), original)
  assert.deepEqual(sizes(), [68, 72])
  assert.deepEqual(await a('/me'), original)
  assert.deepEqual(await b('/me'), original)
  await b('/logout', {})
  assert.deepEqual(await a('/me'), original)
})

test('a game lease reads only its own membership and score, with fresh expiry on each check', async (t) => {
  const env = setup(t)
  const { a, b } = await twoMembers(env)
  const db = env.DB
  const alpha = (await a('/me')).communities[0]
  const peer = (await b('/me')).communities[0]
  const beta = await joinOtherCommunity(env, client(env), a, '小溪')
  for (const [who, game, points] of [
    [alpha, 'party', 120],
    [peer, 'party', 320],
    [beta, 'party', 450],
  ])
    await recordBest(db, who.id, who.alias, game, points)
  let reads = 0
  const measured = {
    prepare(sql) {
      reads++
      const plan = db
        .prepare('EXPLAIN QUERY PLAN ' + sql)
        .bind(1, 'party', 'test', Date.now())
        .all()
      for (const step of plan.results) assert.doesNotMatch(step.detail, /\bSCAN\b/)
      assert.ok(plan.results.some((s) => /SEARCH a .*game=\?/.test(s.detail)))
      return db.prepare(sql)
    },
  }
  async function seat(account, id, game) {
    reads = 0
    const request = new Request(origin + '/api/communities/' + id + '/play/' + game + '/7', {
      headers: { cookie: account.getCookie(), origin },
    })
    const result = await authorize(request, measured)
    assert.equal(reads, game === 'party' ? 1 : 0)
    if (result) {
      assert.equal('username' in result, false)
      assert.deepEqual(Object.keys(result.player).sort(), ['alias', 'avatar', 'nickname'])
    }
    return result
  }
  assert.equal((await seat(a, alpha.id, 'party')).best, 120)
  assert.equal(await seat(a, alpha.id, 'memory'), null)
  assert.equal((await seat(a, beta.id, 'party')).best, 450)
  assert.equal((await seat(b, alpha.id, 'party')).best, 320)
  assert.equal(await seat(b, beta.id, 'party'), null)
  await a('/avatar', { avatar: 4 })
  assert.equal((await seat(a, beta.id, 'party')).player.avatar, 4)
  db.prepare('UPDATE sessions SET expires_at = 0').run()
  assert.equal(await seat(a, alpha.id, 'party'), null)
})
