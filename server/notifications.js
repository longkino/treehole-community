import { check, only } from './http.js'
import { adminField, withBadge } from './moderation.js'

// The closed menu shows at most “99+”. Read only that many entries from the
// partial unread index. No actor, post, preview or comment is needed here.
export function notificationBadge(db, communityId, userId) {
  return db
    .prepare(
      `
    SELECT count(*) AS unread FROM (
      SELECT 1 FROM notifications INDEXED BY notifications_unread
      WHERE community_id = ? AND recipient_id = ? AND is_read = 0 AND visible = 1
      LIMIT 100
    )
  `,
    )
    .bind(communityId, userId)
    .first()
}

export async function notifications(db, communityId, userId, unreadOnly = false) {
  // Resolve the anonymous face and preview at read time. We keep no copies of post or comment text.
  const [count, recent] = await db.batch([
    db
      .prepare(
        `
      SELECT count(*) AS unread FROM notifications
      WHERE community_id = ? AND recipient_id = ? AND is_read = 0 AND visible = 1
    `,
      )
      .bind(communityId, userId),
    db
      .prepare(
        `
      SELECT n.id, n.kind, u.avatar, m.alias, m.nickname, ${adminField}, n.post_id AS postId, n.comment_id AS commentId,
        CASE WHEN n.is_emoji AND n.comment_id IS NULL THEN
          (SELECT emoji FROM post_emojis WHERE post_id = n.post_id AND user_id = n.actor_id)
        WHEN n.is_emoji THEN
          (SELECT emoji FROM comment_emojis WHERE comment_id = n.comment_id AND user_id = n.actor_id)
        END AS emoji,
        substr(coalesce(c.content, p.content, g.name), 1, 80) AS preview,
        n.created_at AS createdAt, n.is_read AS read
      FROM notifications n ${unreadOnly ? 'INDEXED BY notifications_unread' : ''}
      JOIN members m ON m.community_id = n.community_id AND m.user_id = n.actor_id
      JOIN users u ON u.id = n.actor_id
      JOIN communities g ON g.id = n.community_id
      LEFT JOIN posts p ON p.id = n.post_id
      LEFT JOIN comments c ON c.id = n.comment_id
      WHERE n.community_id = ? AND n.recipient_id = ? AND n.visible = 1
      ${unreadOnly ? 'AND n.is_read = 0' : ''}
      ORDER BY n.id DESC LIMIT 40
    `,
      )
      .bind(communityId, userId),
  ])
  return {
    unread: count.results[0].unread,
    items: recent.results.map(({ emoji, ...row }) =>
      withBadge({ ...row, read: !!row.read, ...(emoji ? { emoji } : {}) }),
    ),
  }
}

export async function markRead(db, communityId, userId, body) {
  only(body, 'id')
  if ('id' in body) {
    check(Number.isSafeInteger(body.id) && body.id > 0, 400, '通知编号无效')
    const result = await db
      .prepare(
        `
      UPDATE notifications SET is_read = 1
      WHERE id = ? AND community_id = ? AND recipient_id = ? AND visible = 1 RETURNING id
    `,
      )
      .bind(body.id, communityId, userId)
      .first()
    check(result, 404, '这条通知已不存在')
  } else {
    await db
      .prepare(
        `
      UPDATE notifications SET is_read = 1
      WHERE community_id = ? AND recipient_id = ? AND is_read = 0 AND visible = 1
    `,
      )
      .bind(communityId, userId)
      .run()
  }
  return notifications(db, communityId, userId)
}
