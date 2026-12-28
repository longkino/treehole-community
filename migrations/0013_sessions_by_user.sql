-- Revoke an account’s previous sessions without scanning every other account.
CREATE INDEX sessions_by_user ON sessions(user_id);
