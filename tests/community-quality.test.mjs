import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/sqlite.js'
import api from '../server/api.js'
import { creationCode, inviteSpec, joinOtherCommunity, registerFounder } from './invite-fixtures.mjs'

const base = '/communities/1'
const feed = base + '/posts'
const inbox = base + '/notifications'

async function createCommunity(t) {
  const inviteCode = creationCode()
  const db = openDatabase(':memory:')
  const env = { DB: db, CREATION_INVITES: inviteSpec(inviteCode) }
  t.after(() => db.close())
  function account() {
    let cookie = ''
    return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
      const request = new Request('https://treehole.test/api' + path, {
        method,
        headers: { cookie, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const response = await api.fetch(request, env)
      if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
      assert.equal(response.status, status, method + ' ' + path)
      return response.json()
    }
  }
  const owner = account()
  const member = account()
  const password = '测试用的八个汉字'
  await owner('/register', {
    username: 'private-owner',
    password,
    avatar: 2,
    inviteCode,
    communityName: '树下',
  })
  const { code } = await owner(base + '/invite')
  const joined = await member('/register', {
    username: 'private-member',
    password,
    avatar: 1,
    inviteCode: code,
  })
  const publish = async (content) => (await owner(feed, { category: '日常', content })).post
  return { db, env, owner, member, publish, account, alias: joined.communities[0].alias }
}

test('default feed returns 40 posts, then just the remaining rows', async (t) => {
  const { db, member } = await createCommunity(t)
  db.prepare(
    `
    WITH RECURSIVE rows(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM rows WHERE i<41)
    INSERT INTO posts(community_id,user_id,category,content,created_at)
    SELECT 1,1,'日常','树洞'||i,100 FROM rows
  `,
  ).run()
  const first = await member(feed)
  assert.equal(first.posts.length, 40)
  assert.equal(first.hasMore, true)
  const last = first.posts.at(-1)
  const next = await member(feed + '?beforeAt=' + last.createdAt + '&beforeId=' + last.id)
  assert.deepEqual(
    next.posts.map(({ content }) => content),
    ['树洞1'],
  )
  assert.equal(next.hasMore, false)
})

test('latest pages keep ties in order when new posts arrive and the last seen post is deleted', async (t) => {
  const { db, owner, member, publish } = await createCommunity(t)
  for (let i = 1; i <= 7; i++) {
    const post = await publish(i === 2 ? '排除' : '目标' + i)
    if (i !== 3) await member(feed + '/' + post.id + '/save', { saved: true })
  }
  // Two ties and a later commit with an earlier clock value.
  db.prepare('UPDATE posts SET created_at = CASE WHEN id=7 THEN 99 ELSE 100 END').run()
  const filter = feed + '?limit=2&sort=latest&category=日常&q=目标&filter=saved'
  const older = (last) => filter + '&beforeId=' + last.id + '&beforeAt=' + last.createdAt
  const first = await member(filter)
  assert.deepEqual(
    first.posts.map((p) => p.id),
    [6, 5],
  )
  assert.ok(first.hasMore)
  const extra = await publish('目标8')
  await member(feed + '/' + extra.id + '/save', { saved: true })
  await owner(feed + '/5', {}, 200, 'DELETE')
  await owner(feed + '/6', {}, 200, 'DELETE')
  const next = await member(older(first.posts.at(-1)))
  assert.deepEqual(
    next.posts.map((p) => p.id),
    [4, 1],
  )
  assert.equal(next.total, 6)
  assert.ok(next.hasMore)
  const end = await member(older(next.posts.at(-1)))
  assert.deepEqual(
    end.posts.map((p) => p.id),
    [7],
  )
  assert.equal(end.hasMore, false)
  for (const params of [
    'beforeId=4',
    'beforeAt=100',
    'beforeId=0&beforeAt=1',
    'beforeId=1&beforeAt=-1',
    'beforeId=1&beforeAt=10&offset=1',
    'beforeId=1&beforeAt=10&sort=hot',
  ]) {
    await member(feed + '?' + params, undefined, 400)
  }
})

test('a reply arriving while a detail page loads cannot split its count from its comment list', async (t) => {
  const { db, member, publish, alias } = await createCommunity(t)
  const { id } = await publish('原文')
  const prepare = db.prepare
  const batch = db.batch
  let fired = false
  const reply = () => {
    if (fired) return
    fired = true
    prepare("INSERT INTO comments(post_id,user_id,content,created_at) VALUES (?,2,'刚刚到达',?)")
      .bind(id, Date.now())
      .run()
  }
  // Let another write commit right after the first read transaction ends.
  db.prepare = (sql) => {
    const stmt = prepare(sql)
    if (!sql.includes('FROM posts p JOIN users')) return stmt
    return {
      bind(...args) {
        const bound = stmt.bind(...args)
        return {
          ...bound,
          first() {
            const result = bound.first()
            reply()
            return result
          },
        }
      },
    }
  }
  db.batch = (statements) => {
    const results = batch(statements)
    reply()
    return results
  }
  const initial = await member(feed + '/' + id)
  assert.ok(fired)
  assert.equal(initial.post.commentCount, initial.comments.length)
  const updated = await member(feed + '/' + id)
  assert.equal(updated.post.commentCount, 1)
  assert.equal(updated.comments[0].alias, alias)
  assert.equal(updated.comments[0].content, '刚刚到达')
  assert.ok(!JSON.stringify(updated).includes('private-'))
})

test('parallel duplicate joins, reactions and removals keep private notifications consistent', async (t) => {
  const { env, account, owner, member, publish, db } = await createCommunity(t)
  const founder = account()
  const other = await registerFounder(env, founder, '另一片树荫')
  const second = '/communities/' + other.id
  const { code } = await founder(second + '/invite')
  const joins = await Promise.all(Array.from({ length: 6 }, () => member('/communities/join', { code })))
  assert.equal(new Set(joins.map((j) => j.community.alias)).size, 1)
  assert.equal((await founder(second + '/notifications')).unread, 1)
  await owner(inbox + '/read', {})
  const path = feed + '/' + (await publish('测试清理')).id
  await Promise.all(
    Array.from({ length: 6 }, () =>
      Promise.all([
        member(path + '/save', { saved: true }),
        member(path + '/like', { liked: true }),
        member(path + '/comments', { content: '一句留言' }),
      ]),
    ),
  )
  const detail = await member(path)
  assert.equal(detail.post.likes, 1)
  assert.equal(detail.comments.length, 6)
  const wrongPath = second + '/posts/' + detail.post.id
  await member(wrongPath, undefined, 404)
  await member(wrongPath + '/like', { liked: false }, 404)
  await member(wrongPath + '/save', { saved: false }, 404)
  await member(wrongPath + '/comments', { content: '不属于该社区' }, 404)
  const refreshed = await member(path)
  assert.deepEqual(refreshed, detail)
  assert.equal(refreshed.post.saved, true)
  assert.equal(refreshed.post.liked, true)
  const pending = await owner(inbox)
  assert.equal(pending.unread, 7)
  assert.equal(pending.items.filter((n) => n.kind === 'like').length, 1)
  await owner(path, {}, 200, 'DELETE')
  assert.equal((await member(feed + '?filter=saved')).posts.length, 0)
  assert.equal((await owner(inbox)).unread, 0)
  assert.equal((await founder(second + '/notifications')).unread, 1)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [])
})

test('rotating one of two same-name communities preserves membership and only revokes the old code', async (t) => {
  const { env, account, owner, member, publish } = await createCommunity(t)
  const founder = account()
  const community = await joinOtherCommunity(env, founder, owner, '树下')
  const second = '/communities/' + community.id
  const firstCode = await owner(base + '/invite')
  const old = await owner(second + '/invite')
  await publish('留在第一组的内容')
  await owner(second + '/invite', {}, 403)
  const update = await founder(second + '/invite', {})
  assert.deepEqual(await owner(second + '/invite'), update)
  await member('/communities/join', { code: old.code }, 400)
  await member(second + '/posts', undefined, 403)
  assert.deepEqual(await owner(base + '/invite'), firstCode)
  const joined = await member('/communities/join', { code: update.code })
  assert.equal(joined.community.id, community.id)
  const context = await member('/me')
  assert.equal(context.communities.length, 2)
  assert.equal((await member(second + '/posts')).total, 0)
  await member('/logout', {})
  assert.deepEqual(await member('/me'), { user: null, communities: [] })
  await member(feed, undefined, 401)
  await member(second + '/posts', undefined, 401)
  const after = await member('/login', { username: 'private-member', password: '测试用的八个汉字' })
  assert.deepEqual(after, context)
})

test('retries after lost responses publish one post and one comment notification, never reviving deleted text', async (t) => {
  const { db, owner, member } = await createCommunity(t)
  const requestId = crypto.randomUUID()
  const body = { category: '日常', content: '一起玩', requestId }
  const posts = await Promise.all(Array.from({ length: 5 }, () => owner(feed, body)))
  const { post } = posts[0]
  for (const result of posts) assert.deepEqual(result.post, post)
  assert.equal((await owner(feed)).posts.length, 1)
  assert.equal(JSON.stringify(await member(feed)).includes(requestId), false)
  await owner(feed, { ...body, content: '内容不同' }, 409)
  await owner(feed, { ...body, category: '心事' }, 409)
  const path = feed + '/' + post.id
  const reply = { content: '出发', requestId }
  const comments = await Promise.all(Array.from({ length: 6 }, () => member(path + '/comments', reply)))
  const { comment } = comments[0]
  for (const result of comments) assert.deepEqual(result.comment, comment)
  assert.equal((await owner(path)).comments.length, 1)
  assert.equal((await owner(inbox)).items.filter((n) => n.kind === 'comment').length, 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM submission_receipts').first().n, 2)
  await member(path + '/comments', { ...reply, content: '另一条' }, 409)
  await member(path + '/comments/' + comment.id, {}, 200, 'DELETE')
  await member(path + '/comments', reply, 404)
  assert.equal((await owner(path)).comments.length, 0)
  await owner(path, {}, 200, 'DELETE')
  await owner(feed, body, 404)
  assert.equal((await owner(feed)).posts.length, 0)
})

test('receipt ids are private to the author and target. Expiry lets intentional new submissions proceed', async (t) => {
  const { db, env, account, owner, member } = await createCommunity(t)
  const body = { category: '分享', content: '晚风', requestId: crypto.randomUUID() }
  const a = await owner(feed, body)
  const b = await member(feed, body)
  assert.notEqual(a.post.id, b.post.id)
  const second = await joinOtherCommunity(env, account(), owner, '第二个树洞')
  const c = await owner('/communities/' + second.id + '/posts', body)
  assert.notEqual(a.post.id, c.post.id)
  const msg = { content: '你也来啦', requestId: body.requestId }
  const x = await member(feed + '/' + a.post.id + '/comments', msg)
  const y = await member(feed + '/' + b.post.id + '/comments', msg)
  assert.notEqual(x.comment.id, y.comment.id)
  for (const requestId of [1, null, '', 'not-a-request', {}, ['test']])
    await owner(feed, { ...body, requestId }, 400)
  db.prepare('UPDATE submission_receipts SET expires_at = 0').run()
  const fresh = await owner(feed, body)
  assert.notEqual(fresh.post.id, a.post.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM submission_receipts').first().n, 1)
  const again = await owner(feed, { ...body, requestId: crypto.randomUUID() })
  assert.notEqual(again.post.id, fresh.post.id)
})
