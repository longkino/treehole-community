import { submitOnce } from './receipts.js'
import { check, HttpError, only, text } from './http.js'
import { adminField, withBadge } from './moderation.js'
import { commentEmojiFields, postEmojiFields, setEmoji, withEmojis } from './emojis.js'

const categories = new Set(['日常', '吐槽', '心事', '提问', '分享'])
const missing = '这条树洞已不存在'

// The public projection deliberately omits the login name and global user id.
const fields = `
  SELECT p.id, p.content, p.category, p.created_at AS createdAt, m.alias, m.nickname, u.avatar, ${adminField},
    p.user_id = ? AS mine, ${postEmojiFields},
    p.like_count AS likes, p.reply_count AS commentCount,
    EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = ?) AS liked,`
const author = `JOIN users u ON u.id = p.user_id
  JOIN members m ON m.community_id = p.community_id AND m.user_id = p.user_id`
function postSelect(index = '') {
  return (
    fields +
    `
    EXISTS(SELECT 1 FROM saves WHERE post_id = p.id AND user_id = ?) AS saved
  FROM posts p ${index}${author}
  WHERE p.community_id = ?`
  )
}
const SELECT_POST = postSelect()
// Pre-upgrade SQLite statistics can otherwise prefer a new filter index for
// the entire community, sorting every post before returning the first page.
const latest = postSelect('INDEXED BY posts_latest ')
const popular = postSelect('INDEXED BY posts_hot ')
// Keep the bookmark index as the outer loop even when the list is empty.
const SELECT_BOOKMARKS =
  fields +
  `
    1 AS saved
  FROM saves f CROSS JOIN posts p ON p.id = f.post_id AND p.community_id = f.community_id
  ${author}
  WHERE f.user_id = ? AND f.community_id = ?`

function publicPost(row) {
  return withBadge(withEmojis({ ...row, mine: !!row.mine, liked: !!row.liked, saved: !!row.saved }))
}

function pagination(params, name, fallback, min, max) {
  const value = params.get(name)
  if (value === null) return fallback
  check(/^\d+$/.test(value) && +value >= min && +value <= max, 400, '分页参数无效')
  return Number(value)
}

async function listPosts(db, userId, communityId, params) {
  const sort = params.get('sort') ?? 'latest'
  const filter = params.get('filter') ?? 'all'
  const category = params.get('category')
  const query = params.get('q')?.trim()
  const limit = pagination(params, 'limit', 40, 1, 50)
  const offset = pagination(params, 'offset', 0, 0, Number.MAX_SAFE_INTEGER)
  const beforeAt = pagination(params, 'beforeAt', null, 0, Number.MAX_SAFE_INTEGER)
  const beforeId = pagination(params, 'beforeId', null, 1, Number.MAX_SAFE_INTEGER)
  check(['latest', 'hot'].includes(sort), 400, '排序方式无效')
  check(['all', 'mine', 'saved'].includes(filter), 400, '筛选方式无效')

  const saved = filter === 'saved'
  let sql = saved ? SELECT_BOOKMARKS : SELECT_POST
  if (filter === 'all' && !category) sql = sort === 'hot' ? popular : latest
  const args = [userId, userId, userId, userId, communityId]
  if (beforeAt !== null || beforeId !== null) {
    check(beforeAt !== null && beforeId !== null && sort === 'latest' && offset === 0, 400, '分页参数无效')
    // Keep the full ordering key even when the previous page's last post has since been deleted.
    sql += saved ? ' AND (f.posted_at, f.post_id) < (?, ?)' : ' AND (p.created_at, p.id) < (?, ?)'
    args.push(beforeAt, beforeId)
  }
  if (category) {
    check(categories.has(category), 400, '分类不存在')
    sql += ' AND p.category = ?'
    args.push(category)
  }
  if (query) {
    sql += ' AND instr(lower(p.content), lower(?)) > 0'
    args.push(text(query, '搜索词', 100))
  }
  if (filter === 'mine') {
    sql += ' AND p.user_id = ?'
    args.push(userId)
  }
  if (sort === 'hot') sql += ' ORDER BY p.like_count DESC, p.reply_count DESC, p.created_at DESC, p.id DESC'
  else if (saved) sql += ' ORDER BY f.posted_at DESC, f.post_id DESC'
  else sql += ' ORDER BY p.created_at DESC, p.id DESC'

  const [list, counts] = await db.batch([
    db.prepare(sql + ' LIMIT ? OFFSET ?').bind(...args, limit + 1, offset),
    db.prepare('SELECT post_count AS total FROM communities WHERE id = ?').bind(communityId),
  ])
  return {
    posts: list.results.slice(0, limit).map(publicPost),
    hasMore: list.results.length > limit,
    total: counts.results[0].total,
  }
}

function postQuery(db, userId, communityId, postId) {
  return db.prepare(SELECT_POST + ' AND p.id = ?').bind(userId, userId, userId, userId, communityId, postId)
}

async function getPost(db, userId, communityId, postId) {
  const row = await postQuery(db, userId, communityId, postId).first()
  check(row, 404, missing)
  return publicPost(row)
}

async function detail(db, userId, communityId, postId, params = new URLSearchParams()) {
  const keys = [
    'beforeComment',
    'afterComment',
    'targetComment',
    'knownCount',
    'knownLast',
    'knownEmojiVersion',
  ]
  const before = pagination(params, 'beforeComment', null, 1, Number.MAX_SAFE_INTEGER)
  const after = pagination(params, 'afterComment', null, 1, Number.MAX_SAFE_INTEGER)
  const target = pagination(params, 'targetComment', null, 1, Number.MAX_SAFE_INTEGER)
  const count = pagination(params, 'knownCount', null, 0, Number.MAX_SAFE_INTEGER)
  const latestId = pagination(params, 'knownLast', null, 0, Number.MAX_SAFE_INTEGER)
  const version = pagination(params, 'knownEmojiVersion', 0, 0, Number.MAX_SAFE_INTEGER)
  check(
    keys.every((key) => params.getAll(key).length <= 1) &&
      [before, after, target].filter(Boolean).length <= 1 &&
      (count === null) === (latestId === null) &&
      (count !== null || !params.has('knownEmojiVersion')) &&
      (count === 0) === (latestId === 0),
    400,
    '评论分页参数无效',
  )

  // Comments are immutable with AUTOINCREMENT ids. A delete plus a new
  // comment can keep the count unchanged, but always changes the last id.
  const last = 'SELECT coalesce(max(id), 0) FROM comments WHERE post_id = ?'
  const bounds = db
    .prepare(
      `SELECT
    (SELECT min(id) FROM comments WHERE post_id = ?) AS firstComment,
    (${last}) AS lastComment, comment_emoji_version AS emojiVersion
    FROM posts WHERE id = ? AND community_id = ?`,
    )
    .bind(postId, postId, postId, communityId)
  const args = [userId, userId, communityId, postId]
  let range = ''
  if (target) {
    // Include context on both sides of a notification whenever possible.
    range =
      'AND c.id <= coalesce((SELECT id FROM comments WHERE post_id = ? AND id >= ? ORDER BY id LIMIT 1 OFFSET 10), 9223372036854775807)'
    args.push(postId, target)
  } else if (before || after) {
    range = before ? 'AND c.id < ?' : 'AND c.id > ?'
    args.push(before || after)
  }
  let limit = '40'
  if (count !== null) {
    limit = `CASE WHEN EXISTS(
      SELECT 1 FROM posts WHERE id = ? AND community_id = ? AND reply_count = ? AND comment_emoji_version = ?
    ) AND ? = (${last}) THEN 0 ELSE 40 END`
    args.push(postId, communityId, count, version, latestId, postId)
  }
  const comments = db
    .prepare(
      `
    SELECT c.id, c.content, c.created_at AS createdAt, u.avatar, m.alias, m.nickname, ${adminField},
      c.user_id = ? AS mine, ${commentEmojiFields}
    FROM comments c JOIN users u ON c.user_id = u.id
    JOIN posts p ON p.id = c.post_id
    JOIN members m ON m.user_id = c.user_id AND m.community_id = p.community_id
    WHERE p.community_id = ? AND c.post_id = ? ${range}
    ORDER BY c.id ${after ? 'ASC' : 'DESC'} LIMIT ${limit}
  `,
    )
    .bind(...args)
  const [item, edges, replies] = await db.batch([postQuery(db, userId, communityId, postId), bounds, comments])
  check(item.results[0], 404, missing)
  const post = publicPost(item.results[0])
  const { firstComment, lastComment, emojiVersion } = edges.results[0]
  const unchanged = post.commentCount === count && lastComment === latestId && version === emojiVersion
  const ordered = after ? replies.results : replies.results.reverse()
  return {
    post,
    firstComment,
    lastComment,
    ...(emojiVersion ? { emojiVersion } : {}),
    unchanged,
    comments: ordered.map((row) => withBadge(withEmojis({ ...row, mine: !!row.mine }))),
  }
}

async function react(db, userId, communityId, postId, action, body) {
  const [table, field] = action === 'like' ? ['likes', 'liked'] : ['saves', 'saved']
  only(body, field)
  check(typeof body[field] === 'boolean', 400, '操作参数无效')
  const target = 'FROM posts WHERE id = ? AND community_id = ?'
  let sql
  if (!body[field]) sql = `DELETE FROM ${table} WHERE user_id = ? AND post_id = (SELECT id ${target})`
  else if (table === 'saves')
    sql = `INSERT OR IGNORE INTO saves (post_id,user_id,community_id,posted_at) SELECT id,?,community_id,created_at ${target}`
  else sql = `INSERT OR IGNORE INTO likes (post_id, user_id) SELECT id, ? ${target}`
  const [, item] = await db.batch([
    db.prepare(sql).bind(userId, postId, communityId),
    postQuery(db, userId, communityId, postId),
  ])
  check(item.results[0], 404, missing)
  return { post: publicPost(item.results[0]) }
}

export async function handlePosts({ db, method, user, membership, communityId, path, params, body, live }) {
  const publish = (event) => live?.publish(communityId, user.id, event)
  function replyChanged(id) {
    if (!live) return
    const row = db
      .prepare('SELECT reply_count AS commentCount FROM posts WHERE id=? AND community_id=?')
      .bind(id, communityId)
      .first()
    if (row) publish({ type: 'thread', id, commentCount: row.commentCount })
  }
  if (path === 'posts' && method === 'GET') return listPosts(db, user.id, communityId, params)
  if (path === 'posts' && method === 'POST') {
    only(body, 'category', 'content', 'requestId')
    check(categories.has(body.category), 400, '请选择分类')
    const content = text(body.content, '正文', 2000, true)
    const { id, reused } = submitOnce(db, user.id, 'community/' + communityId, body.requestId, () =>
      db
        .prepare(
          `
      INSERT INTO posts (community_id, user_id, category, content, created_at)
      VALUES (?, ?, ?, ?, ?) RETURNING id
    `,
        )
        .bind(communityId, user.id, body.category, content, Date.now())
        .first(),
    )
    const published = await getPost(db, user.id, communityId, id)
    check(
      published.mine && published.content === content && published.category === body.category,
      409,
      '这次提交的内容已经改变，请重新编辑后发送',
    )
    if (!reused) publish({ type: 'post', id, category: published.category })
    return { post: published }
  }

  if (method === 'POST' && path.endsWith('/emoji')) {
    const match = /^posts\/([1-9]\d{0,15})(?:\/comments\/([1-9]\d{0,15}))?\/emoji$/.exec(path)
    check(match, 404, '地址不存在')
    const postId = Number(match[1])
    const commentId = match[2] ? Number(match[2]) : null
    check(Number.isSafeInteger(postId), 404, missing)
    check(!commentId || Number.isSafeInteger(commentId), 404, '这条评论已不存在')
    const result = setEmoji(db, user.id, communityId, postId, commentId, body)
    publish({ type: 'thread', id: postId })
    return result
  }

  const item = /^posts\/(\d+)(?:\/(like|save|comments|comments\/\d+))?$/.exec(path)
  check(item, 404, '地址不存在')
  const postId = Number(item[1])
  const action = item[2]
  check(Number.isSafeInteger(postId), 404, missing)
  if (!action && method === 'GET') return detail(db, user.id, communityId, postId, params)
  if (method === 'POST' && ['like', 'save'].includes(action)) {
    const result = await react(db, user.id, communityId, postId, action, body)
    if (action === 'like') publish({ type: 'thread', id: postId, likes: result.post.likes })
    return result
  }
  if (!action && method === 'DELETE') {
    const deleted = await db
      .prepare(
        `DELETE FROM posts WHERE id = ? AND community_id = ?
          AND (user_id = ? OR EXISTS (SELECT 1 FROM post_admins WHERE user_id = ?))
          RETURNING id`,
      )
      .bind(postId, communityId, user.id, user.id)
      .first()
    if (!deleted) {
      const exists = await db
        .prepare('SELECT 1 FROM posts WHERE id = ? AND community_id = ?')
        .bind(postId, communityId)
        .first()
      check(exists, 404, missing)
      throw new HttpError(403, '只能删除自己的树洞')
    }
    publish({ type: 'removed', id: postId })
    return { ok: true }
  }
  await getPost(db, user.id, communityId, postId)
  if (method === 'POST' && action === 'comments') {
    only(body, 'content', 'requestId')
    const content = text(body.content, '评论', 500, true)
    const createdAt = Date.now()
    const inserted = submitOnce(db, user.id, 'post/' + postId, body.requestId, () =>
      db
        .prepare(
          `
      INSERT INTO comments (post_id, user_id, content, created_at)
      SELECT id, ?, ?, ? FROM posts WHERE id = ? RETURNING id
    `,
        )
        .bind(user.id, content, createdAt, postId)
        .first(),
    )
    check(inserted, 404, missing)
    let original
    if (!inserted.reused) replyChanged(postId)
    if (inserted.reused) {
      original = await db
        .prepare(
          `SELECT content, created_at AS createdAt, ${commentEmojiFields}
           FROM comments c WHERE c.post_id=? AND c.user_id=? AND c.id=?`,
        )
        .bind(user.id, postId, user.id, inserted.id)
        .first()
      check(original, 404, '这条评论已不存在')
      check(original.content === content, 409, '这次提交的内容已经改变，请重新编辑后发送')
    }
    return {
      comment: withBadge({
        ...(original && withEmojis(original)),
        id: inserted.id,
        content,
        createdAt: original?.createdAt ?? createdAt,
        avatar: user.avatar,
        alias: membership.alias,
        nickname: membership.nickname,
        isAdmin: user.isAdmin,
        mine: true,
      }),
    }
  }
  if (method === 'DELETE' && action?.startsWith('comments/')) {
    const commentId = Number(action.split('/')[1])
    check(Number.isSafeInteger(commentId), 404, '这条评论已不存在')
    const removed = await db
      .prepare('DELETE FROM comments WHERE post_id = ? AND id = ? AND user_id = ? RETURNING id')
      .bind(postId, commentId, user.id)
      .first()
    // If the first response was lost, an already absent reply is success.
    // Keep the ownership check for replies still attached to this post.
    if (removed) replyChanged(postId)
    if (!removed) {
      const exists = await db
        .prepare('SELECT 1 FROM comments WHERE post_id = ? AND id = ?')
        .bind(postId, commentId)
        .first()
      check(!exists, 403, '只能删除自己的评论')
    }
    return { ok: true }
  }
  throw new HttpError(405, '操作不支持')
}
