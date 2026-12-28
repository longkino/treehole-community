-- Keep only the result id, even when the author removes the original text.
-- A retry must not accidentally publish a post that was already deleted.
CREATE TABLE submission_receipts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  request_id TEXT NOT NULL,
  result_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, scope, request_id)
) WITHOUT ROWID;
CREATE INDEX receipt_expiry ON submission_receipts(expires_at);
