CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id INTEGER NOT NULL,
  recipient_id INTEGER NOT NULL,
  actor_id INTEGER NOT NULL CHECK (actor_id <> recipient_id),
  kind TEXT NOT NULL CHECK (kind IN ('join', 'comment', 'like')),
  post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)),
  is_read INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (community_id, recipient_id) REFERENCES members(community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, actor_id) REFERENCES members(community_id, user_id) ON DELETE CASCADE
);
CREATE INDEX notifications_inbox ON notifications(community_id, recipient_id, visible, id DESC);
CREATE INDEX notifications_unread ON notifications(community_id, recipient_id) WHERE is_read = 0 AND visible = 1;
CREATE INDEX notifications_by_actor ON notifications(community_id, actor_id);
CREATE INDEX notifications_by_post ON notifications(post_id);
CREATE INDEX notifications_by_comment ON notifications(comment_id);
CREATE UNIQUE INDEX notifications_one_like ON notifications(post_id, actor_id) WHERE kind = 'like';

CREATE TRIGGER notify_owner_after_join AFTER INSERT ON members
BEGIN
  INSERT INTO notifications (community_id, recipient_id, actor_id, kind)
  SELECT id, owner_id, NEW.user_id, 'join' FROM communities
  WHERE id = NEW.community_id AND owner_id <> NEW.user_id;
END;

CREATE TRIGGER notify_author_after_comment AFTER INSERT ON comments
BEGIN
  INSERT INTO notifications (community_id, recipient_id, actor_id, kind, post_id, comment_id, created_at)
  SELECT community_id, user_id, NEW.user_id, 'comment', id, NEW.id, NEW.created_at FROM posts
  WHERE id = NEW.post_id AND user_id <> NEW.user_id;
END;

-- Re-liking restores the original row without changing its date, position or read status.
CREATE TRIGGER notify_author_after_like AFTER INSERT ON likes
BEGIN
  INSERT INTO notifications (community_id, recipient_id, actor_id, kind, post_id)
  SELECT community_id, user_id, NEW.user_id, 'like', id FROM posts
  WHERE id = NEW.post_id AND user_id <> NEW.user_id
  ON CONFLICT (post_id, actor_id) WHERE kind = 'like' DO UPDATE SET visible = 1;
END;

CREATE TRIGGER hide_notification_after_unlike AFTER DELETE ON likes
BEGIN
  UPDATE notifications SET visible = 0
  WHERE kind = 'like' AND post_id = OLD.post_id AND actor_id = OLD.user_id;
END;
