import { check } from './http.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const keep = 24 * 60 * 60 * 1000

// One synchronous transaction for the insert (including notification triggers)
// and the receipt. Both database adapters expose the same SQLite semantics.
export function submitOnce(db, user, scope, requestId, insert) {
  if (requestId === undefined) return insert()
  check(typeof requestId === 'string' && uuid.test(requestId), 400, '提交编号无效')
  const keys = [user, scope, requestId.toLowerCase()]
  return db.atomic(() => {
    const now = Date.now()
    const existing = db
      .prepare(
        'SELECT result_id AS id, expires_at FROM submission_receipts WHERE user_id=? AND scope=? AND request_id=?',
      )
      .bind(...keys)
      .first()
    if (existing?.expires_at > now) return { id: existing.id, reused: true }
    const row = insert()
    if (!row) return null
    db.prepare(
      `
      INSERT INTO submission_receipts(user_id, scope, request_id, result_id, expires_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, scope, request_id) DO UPDATE SET
      result_id=excluded.result_id, expires_at=excluded.expires_at
    `,
    )
      .bind(...keys, row.id, now + keep)
      .run()
    // Bound cleanup work after a quiet period, without any scheduled requests.
    db.prepare(
      `
      DELETE FROM submission_receipts WHERE (user_id,scope,request_id) IN (
        SELECT user_id,scope,request_id FROM submission_receipts WHERE expires_at <= ? ORDER BY expires_at LIMIT 8
      )
    `,
    )
      .bind(now)
      .run()
    return row
  })
}
