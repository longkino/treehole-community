import test from 'node:test'
import assert from 'node:assert/strict'
import api from '../server/api.js'
import { openDatabase } from '../server/sqlite.js'
import { creationCode, inviteSpec, joinOtherCommunity } from './invite-fixtures.mjs'

const base = '/communities/1'
const inbox = base + '/notifications'
const read = inbox + '/read'
const empty = { items: [], unread: 0 }
const post = base + '/posts/1'

function client(env) {
  let cookie = ''
  return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
    const request = new Request('https://treehole.test/api' + path, {
      method,
      headers: { cookie, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const response = await api.fetch(request, env)
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
    const data = await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data))
    return data
  }
}

async function community(t) {
  const inviteCode = creationCode()
  const env = { DB: openDatabase(':memory:'), CREATION_INVITES: inviteSpec(inviteCode) }
  t.after(() => env.DB.close())
  const owner = client(env)
  const member = client(env)
  const password = 'only-for-tests'
  await owner('/register', {
    username: 'private_owner',
    password,
    avatar: 0,
    communityName: '露营地',
    inviteCode,
  })
  assert.deepEqual(await owner(inbox), empty)
  const { code } = await owner(base + '/invite')
  const me = await member('/register', { username: 'private_guest', password, avatar: 11, inviteCode: code })
  await owner(base + '/posts', { category: '分享', content: '😀'.repeat(100) })
  return { env, owner, member, code, alias: me.communities[0].alias }
}

test('notifications use only the actor’s local alias and current preset avatar', async (t) => {
  const { owner, member, code, alias } = await community(t)
  await member('/communities/join', { code })
  await member(post + '/save', { saved: true })
  await owner(post + '/like', { liked: true })
  await owner(post + '/comments', { content: '自己的评论' })
  await member(post + '/like', { liked: true })
  await member(post + '/comments', { content: '对方的评论' })
  await member('/avatar', { avatar: 3 })
  const { unread, items } = await owner(inbox)
  assert.equal(unread, 3)
  assert.deepEqual(
    items.map((item) => item.kind),
    ['comment', 'like', 'join'],
  )
  assert.deepEqual(
    items.map((item) => item.preview),
    ['对方的评论', '😀'.repeat(80), '露营地'],
  )
  assert.deepEqual(
    items.map((item) => item.postId),
    [1, 1, null],
  )
  assert.deepEqual(
    items.map((item) => item.commentId),
    [2, null, null],
  )
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), [
      'alias',
      'avatar',
      'commentId',
      'createdAt',
      'id',
      'kind',
      'nickname',
      'postId',
      'preview',
      'read',
    ])
    assert.equal(item.alias, alias)
    assert.equal(item.avatar, 3)
    assert.equal(item.read, false)
    assert.ok(Number.isInteger(item.createdAt) && Math.abs(item.createdAt - Date.now()) < 60_000)
  }
  assert.deepEqual(await member(inbox), empty)
})

test('emoji replies notify only the target author, stay anonymous and do not bump on change or retry', async (t) => {
  const { owner, member, alias } = await community(t)
  await owner(read, {})
  await owner(post + '/emoji', { emoji: '👍' })
  assert.equal((await owner(inbox)).unread, 0)
  await member(post + '/emoji', { emoji: '🤗' })
  const first = await owner(inbox + '?unread=1')
  assert.equal(first.unread, 1)
  const [item] = first.items
  assert.equal(item.alias, alias)
  assert.equal(item.emoji, '🤗')
  assert.equal(item.commentId, null)
  assert.equal(item.postId, 1)
  assert.equal(item.preview, '😀'.repeat(80))
  assert.doesNotMatch(JSON.stringify(item), /private_guest|username|actor_id|userId/)
  await member(post + '/emoji', { emoji: '😂' })
  await member(post + '/emoji', { emoji: '😂' })
  assert.deepEqual((await owner(inbox + '?unread=1')).items, [{ ...item, emoji: '😂' }])
  await owner(read, { id: item.id })
  await member(post + '/emoji', { emoji: null })
  assert.ok(!(await owner(inbox)).items.some((i) => i.id === item.id))
  await member(post + '/emoji', { emoji: '🎉' })
  const restored = await owner(inbox)
  assert.equal(restored.unread, 0)
  assert.deepEqual(restored.items[0], { ...item, read: true, emoji: '🎉' })
  const { comment } = await member(post + '/comments', { content: '我也试一下' })
  const reply = post + '/comments/' + comment.id
  await member(reply + '/emoji', { emoji: '😮' })
  assert.deepEqual(await member(inbox), empty)
  await owner(reply + '/emoji', { emoji: '🤗' })
  const response = await member(inbox)
  assert.equal(response.unread, 1)
  assert.equal(response.items[0].commentId, comment.id)
  assert.equal(response.items[0].emoji, '🤗')
  assert.equal(response.items[0].preview, comment.content)
  assert.deepEqual(await owner(inbox + '?badge=1'), { unread: 1 })
  await owner(reply + '/emoji', { emoji: null })
  assert.deepEqual(await member(inbox), empty)
  await owner(reply + '/emoji', { emoji: '😢' })
  assert.equal((await member(inbox)).items[0].id, response.items[0].id)
  await member(reply, {}, 200, 'DELETE')
  assert.deepEqual(await member(inbox), empty)
  assert.deepEqual(await owner(inbox), restored)
  await owner(post, {}, 200, 'DELETE')
  assert.equal((await owner(inbox)).items.filter((i) => i.emoji).length, 0)
})

test('repeated likes never bump an existing notification and deleted content disappears', async (t) => {
  const { owner, member } = await community(t)
  await owner(read, {})
  await member(post + '/like', { liked: true })
  const { comment } = await member(post + '/comments', { content: '一条评论' })
  const like = (await owner(inbox)).items[1]
  const previous = await owner(read, { id: like.id })
  assert.equal(previous.unread, 1)
  assert.deepEqual(await owner(read, { id: like.id }), previous)
  for (let i = 0; i < 2; i++) {
    await member(post + '/like', { liked: false })
    assert.equal((await owner(inbox)).items.length, 2)
    await owner(read, { id: like.id }, 404)
    await member(post + '/like', { liked: true })
    await member(post + '/like', { liked: true })
    assert.deepEqual(await owner(inbox), previous)
  }
  await member(post + '/comments/' + comment.id, {}, 200, 'DELETE')
  assert.equal((await owner(inbox)).unread, 0)
  await member(post + '/comments', { content: '与树洞一起消失' })
  await owner(post, {}, 200, 'DELETE')
  assert.deepEqual(await owner(inbox), { unread: 0, items: [previous.items[2]] })
})

test('read marks are restricted to the current account and community', async (t) => {
  const { env, owner, member } = await community(t)
  const guest = client(env)
  await guest(inbox, undefined, 401)
  await guest(read, {}, 401)
  const { items } = await owner(inbox)
  const id = items[0].id
  await member(read, { id }, 404)
  for (const body of [{ id: 0 }, { id: '1' }, { id: null }, { id: 1.5 }, { to: id }]) {
    await owner(read, body, 400)
  }
  const founder = client(env)
  await joinOtherCommunity(env, founder, owner, '另一个社区')
  const second = '/communities/2/notifications'
  await member(second, undefined, 403)
  await member(second + '/read', {}, 403)
  await owner(second + '/read', { id }, 404)
  const { code } = await owner('/communities/2/invite')
  const { community: joined } = await member('/communities/join', { code })
  const joins = await founder(second)
  assert.equal(joins.items[0].alias, joined.alias)
  assert.equal(joins.unread, 2)
  assert.deepEqual(await owner(second), empty)
  const { post: otherPost } = await owner('/communities/2/posts', { category: '分享', content: '第二个社区' })
  await member('/communities/2/posts/' + otherPost.id + '/like', { liked: true })
  const other = await owner(second)
  assert.equal(other.items[0].alias, joined.alias)
  assert.equal(other.unread, 1)
  assert.equal((await owner(read, {})).unread, 0)
  assert.deepEqual(await owner(second), other)
  const { post: local } = await member(base + '/posts', { category: '分享', content: '普通成员发的树洞' })
  await owner(base + '/posts/' + local.id + '/comments', { content: '普通成员也能收到通知' })
  assert.equal((await member(inbox)).unread, 1)
  assert.equal((await owner(inbox)).unread, 0)
})

test('recent list is bounded while mark-all covers older unread notifications', async (t) => {
  const { owner, member } = await community(t)
  for (let i = 0; i < 42; i++) await member(post + '/comments', { content: String(i) })
  const { unread, items } = await owner(inbox)
  assert.equal(unread, 43)
  assert.equal(items.length, 40)
  assert.equal(items[0].preview, '41')
  assert.equal(items.at(-1).preview, '2')
  const result = await owner(read, {})
  assert.equal(result.unread, 0)
  assert.ok(result.items.every((item) => item.read))
})

test('badge polls are bounded, and older unread items are reachable without exposing another inbox', async (t) => {
  const { env, owner, member } = await community(t)
  const { DB: db } = env
  const badge = inbox + '?badge=1'
  const unread = inbox + '?unread=1'
  db.prepare(
    `WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM r WHERE i<500)
    INSERT INTO comments(post_id,user_id,content,created_at) SELECT 1,2,'回复'||i,i FROM r`,
  ).run()
  assert.deepEqual(await owner(badge), { unread: 100 })
  assert.deepEqual(await member(badge), { unread: 0 })
  assert.equal((await owner(inbox)).unread, 501)
  assert.equal((await owner(unread)).items.length, 40)
  db.prepare('UPDATE notifications SET is_read=1 WHERE id<>4').run()
  assert.ok((await owner(inbox)).items.every((item) => item.read))
  assert.deepEqual(await owner(badge), { unread: 1 })
  const focus = await owner(unread)
  assert.equal(focus.items.length, 1)
  assert.equal(focus.items[0].commentId, 3)
  assert.deepEqual(await member(unread), empty)
  await member('/communities/2/notifications?badge=1', undefined, 403)
  await client(env)(badge, undefined, 401)
  await owner(read, { id: focus.items[0].id })
  assert.deepEqual(await owner(badge), { unread: 0 })
})
