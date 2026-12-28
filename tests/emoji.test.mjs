import test from 'node:test'
import assert from 'node:assert/strict'
import api from '../server/api.js'
import { protect } from '../server/edge.js'
import { openDatabase } from '../server/sqlite.js'
import { emojiGroups, emojiOptions, parseEmoji } from '../src/emoji.js'
import { creationCode, inviteSpec, joinOtherCommunity } from './invite-fixtures.mjs'

const origin = 'https://treehole.test'
const base = '/communities/1'
const feed = base + '/posts'
const thread = feed + '/1'
const reply = thread + '/comments/1'
const react = thread + '/emoji'
const respond = reply + '/emoji'
const badge = (emoji, count = 1, mine = true) => ({ emoji, count, mine })
const allow = { limit: () => ({ success: true }) }

async function setup(t) {
  const DB = openDatabase(':memory:')
  t.after(() => DB.close())
  const inviteCode = creationCode()
  const env = { DB, CREATION_INVITES: inviteSpec(inviteCode), NETWORK_RATE: allow, SESSION_RATE: allow }
  function client() {
    let cookie = ''
    return async (path, data, expected = 200, method = data ? 'POST' : 'GET') => {
      const request = new Request(origin + '/api' + path, {
        method,
        headers: { origin, cookie, 'Content-Type': 'application/json' },
        body: data && JSON.stringify(data),
      })
      // Exercise the real Workers route allowlist in addition to the SQLite API.
      const edge = path.endsWith('/emoji') && (await protect(request, env))
      const response = edge || (await api.fetch(request, env))
      if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
      assert.equal(response.status, expected, method + ' ' + path)
      const result = await response.json()
      if (expected !== 200) assert.deepEqual(Object.keys(result), ['error'])
      return result
    }
  }
  const owner = client()
  const peer = client()
  const password = creationCode()
  await owner('/register', { username: 'owner', password, avatar: 0, communityName: '溪流', inviteCode })
  const { code } = await owner(base + '/invite')
  await peer('/register', { username: 'peer', password, avatar: 2, inviteCode: code })
  await owner(feed, { category: '日常', content: '周末踏青' })
  await peer(thread + '/comments', { content: '我也想去' })
  return { owner, peer, guest: client(), DB, env, client }
}

test('every picker option is a complete canonical emoji accepted by the API validator', () => {
  const shortcuts = emojiOptions.map(({ emoji }) => emoji)
  assert.ok(emojiGroups.length > 1)
  for (const { name, emojis } of emojiGroups) {
    assert.ok(emojis.length > 0)
    assert.equal(new Set(emojis).size, emojis.length, name)
    for (const emoji of emojis) assert.equal(parseEmoji(emoji), emoji, name)
  }
  for (const emoji of shortcuts) assert.equal(parseEmoji(emoji), emoji)
})

test('post emoji counts are anonymous, replaceable and idempotent in every feed', async (t) => {
  const { owner, peer } = await setup(t)
  const duplicate = await Promise.all([peer(react, { emoji: '🤗' }), peer(react, { emoji: '🤗' })])
  for (const result of duplicate) assert.deepEqual(result, { emojis: [badge('🤗')] })
  assert.deepEqual((await owner(thread)).post.emojis, [badge('🤗', 1, false)])
  assert.deepEqual(await owner(react, { emoji: '🤗' }), { emojis: [badge('🤗', 2)] })
  const changed = await peer(react, { emoji: '🎉' })
  assert.deepEqual(new Set(changed.emojis), new Set([badge('🤗', 1, false), badge('🎉')]))
  assert.deepEqual((await peer(thread + '/save', { saved: true })).post.emojis, changed.emojis)
  assert.deepEqual((await peer(thread + '/like', { liked: true })).post.emojis, changed.emojis)
  for (const suffix of ['', '?sort=hot', '?filter=saved', '?q=踏青&category=日常']) {
    const { posts } = await peer(feed + suffix)
    assert.deepEqual(posts[0].emojis, changed.emojis)
    assert.equal(posts[0].mine, false)
    assert.equal(posts[0].likes, 1)
    assert.equal(posts[0].commentCount, 1)
  }
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await peer(react, { emoji: null }), { emojis: [badge('🤗', 1, false)] })
  }
  assert.deepEqual((await owner(feed + '?filter=mine')).posts[0].emojis, [badge('🤗')])
  assert.deepEqual(await owner(react, { emoji: null }), { emojis: [] })
  const { post } = await peer(thread)
  assert.deepEqual(post.emojis ?? [], [])
  assert.ok(post.liked && post.saved)
})

test('comment emoji changes invalidate only the appropriate thread snapshot', async (t) => {
  const { owner, peer } = await setup(t)
  const check = (version) => thread + '?knownCount=1&knownLast=1&knownEmojiVersion=' + version
  const initial = (await owner(thread)).emojiVersion ?? 0
  assert.equal((await owner(check(initial))).unchanged, true)
  await peer(react, { emoji: '😢' })
  assert.deepEqual(await owner(respond, { emoji: '😂' }), { emojis: [badge('😂')] })
  const fresh = await peer(check(initial))
  assert.equal(fresh.unchanged, false)
  assert.deepEqual(fresh.comments[0].emojis, [badge('😂', 1, false)])
  assert.deepEqual(fresh.post.emojis, [badge('😢')])
  const known = check(fresh.emojiVersion)
  await owner(respond, { emoji: '😂' })
  assert.equal((await peer(known)).unchanged, true)
  await owner(respond, { emoji: '😮' })
  const newer = await peer(known)
  assert.equal(newer.unchanged, false)
  assert.deepEqual(newer.comments[0].emojis, [badge('😮', 1, false)])
  assert.deepEqual(await peer(respond, { emoji: '😮' }), { emojis: [badge('😮', 2)] })
  assert.deepEqual((await owner(thread + '?targetComment=1')).comments[0].emojis, [badge('😮', 2)])
  assert.deepEqual(await peer(respond, { emoji: null }), { emojis: [badge('😮', 1, false)] })
  const before = await owner(thread)
  assert.deepEqual(await owner(respond, { emoji: null }), { emojis: [] })
  const cleared = await peer(check(before.emojiVersion))
  assert.equal(cleared.unchanged, false)
  assert.deepEqual(cleared.comments[0].emojis ?? [], [])
  assert.equal(cleared.post.commentCount, 1)
  await peer(check(-1), undefined, 400)
  await peer(known + '&knownEmojiVersion=1', undefined, 400)
})

test('system emoji survive switches, thread reads and anonymous inbox deep links as whole sequences', async (t) => {
  const { owner, peer } = await setup(t)
  const inbox = base + '/notifications'
  const examples = ['😡', '👋🏽', '👨‍👩‍👧‍👦', '👩🏾‍💻', '🏳️‍🌈', '🇨🇳', '#️⃣', '2️⃣', '❤️‍🔥', '🫱🏼‍🫲🏿']
  for (const emoji of examples) {
    assert.deepEqual(await peer(react, { emoji }), { emojis: [badge(emoji)] })
    assert.deepEqual(await owner(respond, { emoji }), { emojis: [badge(emoji)] })
    const post = (await owner(feed)).posts[0]
    assert.deepEqual(post.emojis, [badge(emoji, 1, false)])
    const notices = (await owner(inbox)).items.filter((row) => row.emoji)
    assert.equal(notices.length, 1)
    assert.equal(notices[0].emoji, emoji)
    assert.equal(notices[0].commentId, null)
    const { items } = await peer(inbox)
    assert.equal(items.length, 1)
    assert.equal(items[0].commentId, 1)
    assert.equal(items[0].emoji, emoji)
    assert.doesNotMatch(JSON.stringify([...items, ...notices]), /username|userId|user_id|actor_id|owner|peer/)
    const page = await peer(thread + '?targetComment=' + items[0].commentId)
    assert.deepEqual(page.comments[0].emojis, [badge(emoji, 1, false)])
  }
  assert.deepEqual(await peer(react, { emoji: '❤' }), { emojis: [badge('❤️')] })
  assert.deepEqual(await owner(react, { emoji: '❤️' }), { emojis: [badge('❤️', 2)] })
  assert.deepEqual(await peer(react, { emoji: '❤️' }), { emojis: [badge('❤️', 2)] })
  assert.deepEqual(await owner(respond, { emoji: null }), { emojis: [] })
  assert.deepEqual((await peer(inbox)).items, [])
})

test('only members can react with one valid emoji on the exact post and comment', async (t) => {
  const { owner, peer, guest, DB, env, client } = await setup(t)
  const data = { emoji: '👍' }
  await joinOtherCommunity(env, client(), owner, '别处')
  await owner(feed, { category: '日常', content: '另一篇' })
  for (const path of [react, respond]) {
    await guest(path, data, 401)
    const wrong = path.replace('/communities/1', '/communities/2')
    await peer(wrong, data, 403)
    await owner(wrong, data, 404)
    await peer(path, undefined, 404)
    for (const bad of [
      {},
      { ...data, userId: 1 },
      { ...data, count: 7 },
      ...[
        '👍👍',
        '🏽',
        '🏽️',
        '❤️️',
        'a',
        '👍好',
        '5',
        '#',
        '👍\u0000',
        '👍\u200b',
        '👍\u200d',
        '👨‍👩‍👧‍👦🎉',
        '👩🏾\u0001‍💻',
        '👍\u202e',
        '\uFE0F',
        '\ud800',
        '😀'.repeat(100),
        '',
        1,
        ['👍'],
      ].map((emoji) => ({ emoji })),
    ]) {
      await peer(path, bad, 400)
    }
    assert.deepEqual(await peer(path, data), { emojis: [badge('👍')] })
    await owner(wrong, { emoji: null }, 404)
  }
  await peer(feed + '/2/comments/1/emoji', data, 404)
  await peer(feed + '/2/comments/1/emoji', { emoji: null }, 404)
  const before = await peer(thread)
  assert.deepEqual(before.post.emojis, [badge('👍')])
  assert.deepEqual(before.comments[0].emojis, [badge('👍')])
  await peer(reply, {}, 200, 'DELETE')
  await owner(respond, data, 404)
  assert.deepEqual((await peer(thread)).post.emojis, [badge('👍')])
  await owner(thread, {}, 200, 'DELETE')
  await peer(react, data, 404)
  assert.deepEqual(DB.prepare('PRAGMA foreign_key_check').all().results, [])
})
