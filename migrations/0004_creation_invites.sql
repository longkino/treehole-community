-- Keep redemptions even after a deployment removes or replaces its configured codes.
CREATE TABLE used_creation_invites (
  code_hash TEXT NOT NULL PRIMARY KEY,
  used_at INTEGER NOT NULL
);
