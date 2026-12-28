-- Only existing accounts can be appointed. Reuse of a login name cannot
-- confer privileges, even if account deletion is introduced later.
CREATE TABLE post_admins (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
);
