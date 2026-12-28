CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar INTEGER NOT NULL CHECK (avatar BETWEEN 0 AND 11)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX limits_expiry ON rate_limits(expires_at);

CREATE TABLE communities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  invite_code TEXT NOT NULL UNIQUE,
  invite_expires INTEGER NOT NULL
);

-- Membership never references a rotating invite. Aliases are scoped to a community.
CREATE TABLE members (
  community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias INTEGER NOT NULL CHECK (alias BETWEEN 100000 AND 999999),
  PRIMARY KEY (community_id, user_id),
  UNIQUE (community_id, alias)
);
CREATE INDEX members_by_user ON members(user_id);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  category TEXT NOT NULL CHECK (category IN ('日常','吐槽','心事','提问','分享')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (community_id, user_id) REFERENCES members(community_id, user_id) ON DELETE CASCADE
);
CREATE INDEX posts_latest ON posts(community_id, created_at DESC, id DESC);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_by_post ON comments(post_id, id);

CREATE TABLE likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE saves (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE scores (
  community_id INTEGER NOT NULL,
  alias INTEGER NOT NULL,
  game TEXT NOT NULL CHECK (game IN ('forest','tank','memory')),
  best INTEGER NOT NULL CHECK (best >= 0),
  PRIMARY KEY (community_id, alias, game),
  FOREIGN KEY (community_id, alias) REFERENCES members(community_id, alias) ON DELETE CASCADE
);
