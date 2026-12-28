import test from 'node:test'
import assert from 'node:assert/strict'
import api from '../server/api.js'
import { openDatabase } from '../server/sqlite.js'
import { creationCode, inviteSpec, joinOtherCommunity } from './invite-fixtures.mjs'

const base = '/communities/1'
const thread = base + '/posts/1'
const inbox = base + '/notifications'
const unread = inbox + '?unread=1'
const read = inbox + '/read'
const ids = (page) => page.comments.map((c) => c.id)
const known = (page) => 'knownCount=' + page.post.commentCount + '&knownLast=' + page.lastComment

function client(env) {
  let cookie = ''
  return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
    const request = new Request('https://treehole.test/api' + path, {
      method,
      headers: { cookie, origin: 'https://treehole.test', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const response = await api.fetch(request, env)
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    const data = await response.json()
    assert.equal(response.status, status, path + ' returned ' + response.status)
    if (status !== 200) assert.deepEqual(Object.keys(data), ['error'])
    return data
  }
}

async function setup(t, n = 0) {
  const inviteCode = creationCode()
  const DB = openDatabase(':memory:')
  t.after(() => DB.close())
  const env = { DB, CREATION_INVITES: inviteSpec(inviteCode) }
  const owner = client(env),
    member = client(env),
    guest = client(env)
  const password = 'thread-fixture-123'
  await owner('/register', { username: 'thread_owner', password, avatar: 0, communityName: '溪流', inviteCode })
  const { code } = await owner(base + '/invite')
  const {
    communities: [{ alias }],
  } = await member('/register', { username: 'thread_reply', password, avatar: 3, inviteCode: code })
  await owner(read, {})
  await owner(base + '/posts', { category: '分享', content: '开个话题' })
  // Seed a long thread without bypassing the real SQLite count/notification triggers.
  // Equal timestamps and large holes in the ID sequence rule out positional pagination.
  const all = Array.from({ length: n }, (_, i) => 19 + 101 * i)
  if (n)
    DB.prepare(
      `
    WITH RECURSIVE r(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM r WHERE i+1 < ?)
    INSERT INTO comments(id,post_id,user_id,content,created_at)
    SELECT 19+101*i,1,m.user_id,'回声'||i,1700000000000 FROM r
    JOIN members m ON m.community_id=1 AND m.alias=?
    ORDER BY i
  `,
    )
      .bind(n, alias)
      .run()
  return { owner, member, guest, alias, all, env }
}

test('comment pages walk both ways without duplicates or skipped replies, even across a deleted cursor', async (t) => {
  const { owner, member, all, alias } = await setup(t, 103)
  const newest = await owner(thread)
  const middle = await owner(thread + '?beforeComment=' + ids(newest)[0])
  const oldest = await owner(thread + '?beforeComment=' + ids(middle)[0])
  for (const page of [oldest, middle, newest]) {
    assert.equal(page.firstComment, all[0])
    assert.equal(page.lastComment, all.at(-1))
    assert.equal(page.post.commentCount, all.length)
    assert.equal(page.unchanged, false)
    assert.ok(page.comments.every((c) => !c.mine && c.alias === alias && c.avatar === 3))
  }
  assert.deepEqual(
    [oldest, middle, newest].map((p) => p.comments.length),
    [23, 40, 40],
  )
  assert.deepEqual([...ids(oldest), ...ids(middle), ...ids(newest)], all)
  assert.deepEqual(ids(await owner(thread + '?afterComment=' + all[22])), ids(middle))
  assert.deepEqual(ids(await owner(thread + '?afterComment=' + all[62])), ids(newest))
  assert.deepEqual(ids(await owner(thread + '?beforeComment=' + all[0])), [])
  assert.deepEqual(ids(await owner(thread + '?afterComment=' + all.at(-1))), [])
  for (const cursor of ['beforeComment=' + all[63], 'afterComment=' + all[22]]) {
    const unchanged = await owner(thread + '?' + cursor + '&' + known(middle))
    assert.equal(unchanged.unchanged, true)
    assert.deepEqual(unchanged.comments, [])
  }
  const cursor = all[50]
  await member(thread + '/comments/' + cursor, {}, 200, 'DELETE')
  const stale = '&' + known(middle)
  assert.deepEqual(ids(await owner(thread + '?beforeComment=' + cursor + stale)), all.slice(10, 50))
  assert.deepEqual(ids(await owner(thread + '?afterComment=' + cursor + stale)), all.slice(51, 91))
  assert.ok((await member(thread)).comments.every((c) => c.mine))
})

test('an unread item outside the recent list opens its own reply with context in sparse IDs', async (t) => {
  const { owner, member, all, alias } = await setup(t, 93)
  const recent = await owner(inbox)
  for (const item of recent.items) await owner(read, { id: item.id })
  assert.equal(
    (await owner(inbox)).items.some((item) => !item.read),
    false,
  )
  const hidden = await owner(unread)
  assert.equal(hidden.unread, 53)
  assert.deepEqual(
    hidden.items.map((item) => item.commentId),
    all.slice(13, 53).reverse(),
  )
  assert.ok(hidden.items.every((item) => !item.read && item.alias === alias && item.postId === 1))
  const hit = hidden.items[0]
  const cursor = '?targetComment=' + hit.commentId
  const page = await owner(thread + cursor)
  assert.deepEqual(ids(page), all.slice(23, 63))
  assert.equal(page.comments.find((c) => c.id === hit.commentId).content, hit.preview)
  assert.deepEqual(ids(await owner(thread + '?targetComment=' + all.at(-1))), all.slice(-40))
  assert.equal(ids(await owner(thread + '?targetComment=' + all[0]))[0], all[0])
  assert.equal((await owner(thread + cursor + '&' + known(page))).unchanged, true)
  assert.deepEqual(await owner(inbox + '?badge=1'), { unread: 53 })
  await owner(read, { id: hit.id })
  assert.equal((await owner(unread)).unread, 52)
  await member(thread + '/comments/' + hit.commentId, {}, 200, 'DELETE')
  const stale = await owner(thread + cursor + '&' + known(page))
  assert.equal(stale.unchanged, false)
  assert.equal(stale.lastComment, page.lastComment)
  assert.ok(!ids(stale).includes(hit.commentId) && ids(stale).includes(all[53]))
  await owner(read, { id: hit.id }, 404)
  assert.deepEqual(await member(unread), { items: [], unread: 0 })
})

test('unchanged checks distinguish same-count replacements, preserve fresh post metadata and handle emptiness', async (t) => {
  const { owner, member } = await setup(t)
  const empty = await owner(thread)
  assert.deepEqual(
    [empty.firstComment, empty.lastComment, empty.post.commentCount, empty.unchanged],
    [null, 0, 0, false],
  )
  assert.equal((await owner(thread + '?' + known(empty))).unchanged, true)
  const add = async (content) => (await member(thread + '/comments', { content })).comment.id
  const first = await add('第一条'),
    second = await add('第二条')
  const original = await owner(thread + '?' + known(empty))
  assert.equal(original.unchanged, false)
  assert.deepEqual(ids(original), [first, second])
  await member(thread + '/like', { liked: true })
  const unchanged = await owner(thread + '?' + known(original))
  assert.equal(unchanged.unchanged, true)
  assert.deepEqual(unchanged.comments, [])
  assert.equal(unchanged.post.likes, 1)
  assert.deepEqual([unchanged.firstComment, unchanged.lastComment], [first, second])
  await member(thread + '/comments/' + first, {}, 200, 'DELETE')
  const third = await add('替代评论')
  const replaced = await owner(thread + '?' + known(original))
  assert.equal(replaced.post.commentCount, original.post.commentCount)
  assert.ok(third > second)
  assert.equal(replaced.unchanged, false)
  assert.deepEqual(ids(replaced), [second, third])
  assert.deepEqual((await owner(unread)).items.map((item) => item.commentId).filter(Boolean), [third, second])
  await member(thread + '/comments/' + third, {}, 200, 'DELETE')
  const newLast = await add('重新追加')
  const lastReplaced = await owner(thread + '?' + known(replaced))
  assert.ok(newLast > third)
  assert.equal(lastReplaced.unchanged, false)
  assert.deepEqual(ids(lastReplaced), [second, newLast])
  for (const id of [second, newLast]) await member(thread + '/comments/' + id, {}, 200, 'DELETE')
  const cleared = await owner(thread + '?' + known(replaced))
  assert.deepEqual(
    [cleared.firstComment, cleared.lastComment, cleared.post.commentCount, cleared.unchanged],
    [null, 0, 0, false],
  )
  assert.deepEqual(cleared.comments, [])
  const fourth = await add('清空后重发')
  assert.ok(fourth > newLast)
  await owner(thread, {}, 200, 'DELETE')
  await owner(thread + '?targetComment=' + fourth + '&' + known(cleared), undefined, 404)
  assert.deepEqual(await owner(unread), { items: [], unread: 0 })
})

test('membership and parent post scope apply to every cursor, unread list and read marker', async (t) => {
  const { owner, member, guest, all, alias, env } = await setup(t, 2)
  await joinOtherCommunity(env, client(env), owner, '山川')
  const second = '/communities/2'
  await owner(second + '/posts', { category: '分享', content: '另一个社区的树洞' })
  const foreign = second + '/posts/2'
  for (const suffix of [
    '?targetComment=19',
    '?afterComment=19',
    '?beforeComment=120',
    '?knownCount=2&knownLast=120',
  ]) {
    await guest(thread + suffix, undefined, 401)
    await member(foreign + suffix, undefined, 403)
    await owner(base + '/posts/2' + suffix, undefined, 404)
    await owner(second + '/posts/1' + suffix, undefined, 404)
  }
  await guest(unread, undefined, 401)
  await member(second + '/notifications?unread=1', undefined, 403)
  const { code } = await owner(second + '/invite')
  const { community } = await member('/communities/join', { code })
  const { comment } = await member(foreign + '/comments', { content: '只在第二个社区可见' })
  const { comment: local } = await member(thread + '/comments', { content: '只在第一个社区可见' })
  const localPage = await owner(thread + '?targetComment=' + comment.id)
  assert.deepEqual(ids(localPage), [...all, local.id])
  assert.ok(localPage.comments.every((c) => c.alias === alias && !c.mine))
  assert.deepEqual(Object.keys(localPage.comments[0]).sort(), [
    'alias',
    'avatar',
    'content',
    'createdAt',
    'id',
    'mine',
    'nickname',
  ])
  const foreignPage = await owner(foreign + '?targetComment=' + local.id)
  assert.deepEqual(ids(foreignPage), [comment.id])
  assert.equal(foreignPage.comments[0].alias, community.alias)
  const hit = (await owner(second + '/notifications?unread=1')).items[0]
  assert.equal(hit.commentId, comment.id)
  assert.equal(hit.alias, community.alias)
  await owner(read, { id: hit.id }, 404)
  await member(second + '/notifications/read', { id: hit.id }, 404)
  await owner(second + '/notifications/read', { id: hit.id })
  assert.deepEqual(
    (await owner(unread)).items.map((n) => n.commentId),
    [local.id, ...all.toReversed()],
  )
})

test('malformed and conflicting comment cursors or incomplete known pairs fail before reading the thread', async (t) => {
  const { owner } = await setup(t, 1)
  const invalid = [
    'beforeComment=1&afterComment=2',
    'afterComment=1&targetComment=2',
    'beforeComment=1&targetComment=2',
    'knownCount=1',
    'knownLast=19',
    'knownCount=0&knownLast=19',
    'knownCount=1&knownLast=0',
  ]
  for (const key of ['beforeComment', 'afterComment', 'targetComment', 'knownCount', 'knownLast']) {
    const pair = key === 'knownCount' ? '&knownLast=19' : key === 'knownLast' ? '&knownCount=1' : ''
    invalid.push(key + '=1&' + key + '=1' + pair, key + '=1&' + key + '=-1' + pair)
    for (const value of ['', '-1', '1.5', '1e3', '9007199254740992', ...(!pair ? ['0'] : [])])
      invalid.push(key + '=' + value + pair)
  }
  for (const query of invalid) await owner(thread + '?' + query, undefined, 400)
  assert.deepEqual(ids(await owner(thread + '?beforeComment=' + Number.MAX_SAFE_INTEGER)), [19])
})

test('notification modes reject invalid values, repeated switches and contradictory modes after authentication', async (t) => {
  const { owner, guest, member } = await setup(t, 1)
  for (const suffix of ['badge=1&unread=1', 'unread=1&badge=1', 'badge=1&unread=0'])
    await owner(inbox + '?' + suffix, undefined, 400)
  for (const key of ['badge', 'unread']) {
    for (const value of ['', '0', '-1', '2', '01', 'true', '1&' + key + '=1', '1&' + key + '=0'])
      await owner(inbox + '?' + key + '=' + value, undefined, 400)
  }
  await guest(inbox + '?badge=invalid', undefined, 401)
  await member('/communities/2/notifications?unread=1&unread=1', undefined, 403)
  assert.deepEqual(await owner(inbox + '?badge=1'), { unread: 1 })
  const latest = await owner(inbox)
  assert.equal(latest.items.length, 2)
  const filtered = await owner(unread)
  assert.deepEqual(
    filtered.items,
    latest.items.filter((item) => !item.read),
  )
  assert.equal(filtered.unread, 1)
})
