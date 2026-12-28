import { parseEmoji } from '../src/emoji.js'
import { check, only } from './http.js'

// Only fetch the current viewer's choice, and skip that lookup for untouched rows.
export const postEmojiFields = `p.emoji_counts AS emojiCounts,
  CASE WHEN p.emoji_counts <> '{}' THEN
    (SELECT emoji FROM post_emojis WHERE post_id = p.id AND user_id = ?)
  END AS myEmoji`
export const commentEmojiFields = `c.emoji_counts AS emojiCounts,
  CASE WHEN c.emoji_counts <> '{}' THEN
    (SELECT emoji FROM comment_emojis WHERE comment_id = c.id AND user_id = ?)
  END AS myEmoji`

function summary(emojiCounts, myEmoji) {
  if (!emojiCounts || emojiCounts === '{}') return []
  return Object.entries(JSON.parse(emojiCounts))
    .map(([emoji, count]) => ({ emoji, count, mine: myEmoji === emoji }))
    .sort((a, b) => b.count - a.count)
}

export function withEmojis({ emojiCounts, myEmoji, ...item }) {
  const emojis = summary(emojiCounts, myEmoji)
  return emojis.length ? { ...item, emojis } : item
}

export function setEmoji(db, userId, communityId, postId, commentId, body) {
  only(body, 'emoji')
  const emoji = parseEmoji(body.emoji)
  check(body.emoji === null || emoji, 400, '请选择一个有效的表情')
  const target = commentId ? 'comment' : 'post'
  const id = commentId ?? postId
  // The scope check, change, notification triggers and returned counts share
  // one snapshot. A retry never toggles a previous successful choice back off.
  return db.atomic(() => {
    const post = db
      .prepare(
        commentId
          ? `SELECT c.id FROM posts p LEFT JOIN comments c ON c.id = ? AND c.post_id = p.id
             WHERE p.id = ? AND p.community_id = ?`
          : 'SELECT id FROM posts WHERE id = ? AND community_id = ?',
      )
      .bind(...(commentId ? [commentId, postId, communityId] : [postId, communityId]))
      .first()
    check(post, 404, '这条树洞已不存在')
    check(post.id, 404, '这条评论已不存在')
    if (emoji === null) {
      db.prepare(`DELETE FROM ${target}_emojis WHERE ${target}_id = ? AND user_id = ?`).bind(id, userId).run()
    } else {
      db.prepare(
        `INSERT INTO ${target}_emojis (${target}_id, user_id, emoji) VALUES (?, ?, ?)
         ON CONFLICT (${target}_id, user_id) DO UPDATE SET emoji = excluded.emoji
         WHERE emoji <> excluded.emoji`,
      )
        .bind(id, userId, emoji)
        .run()
    }
    const row = db.prepare(`SELECT emoji_counts FROM ${target}s WHERE id = ?`).bind(id).first()
    return { emojis: summary(row.emoji_counts, emoji) }
  })
}
