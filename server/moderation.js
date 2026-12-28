// Run only inside migration 0008. A missing match never reserves a future login.
export function appointInitialAdmin(db, username) {
  if (!username) return
  const assigned = db
    .prepare(
      'INSERT INTO post_admins (user_id) SELECT id FROM users WHERE username = ? COLLATE BINARY RETURNING 1 AS ok',
    )
    .bind(username)
    .first()
  console.info(assigned ? 'Treehole moderation v8 assigned' : 'Treehole moderation v8 no match')
}

// All public author projections join users as u. Never project the global id
// or login name, including in a moderator's view of other people's posts.
export const adminField = 'EXISTS(SELECT 1 FROM post_admins WHERE user_id = u.id) AS isAdmin'

export function withBadge({ isAdmin, ...fields }) {
  return isAdmin ? { ...fields, isAdmin: true } : fields
}
