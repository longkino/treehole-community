-- Discard reactions from the former six-icon palette exactly once.
-- Never delete text comments, including those which contain emoji.
DELETE FROM notifications WHERE is_emoji = 1;
UPDATE posts SET comment_emoji_version = comment_emoji_version + 1 WHERE comment_emoji_version > 0;
UPDATE posts SET emoji_counts = '{}' WHERE emoji_counts <> '{}';
UPDATE comments SET emoji_counts = '{}' WHERE emoji_counts <> '{}';

-- These two child tables own all reaction-count and notification triggers.
DROP TABLE post_emojis;
DROP TABLE comment_emojis;
-- One choice per account and target. The two target types have independent
-- keys so an equal post id and comment id can never collide.
CREATE TABLE post_emojis (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 32),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX post_emojis_by_user ON post_emojis(user_id);
CREATE TABLE comment_emojis (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 32),
  PRIMARY KEY (comment_id, user_id)
) WITHOUT ROWID;
CREATE INDEX comment_emojis_by_user ON comment_emojis(user_id);

-- Remove empty counters so switching symbols cannot grow a row forever.
CREATE TRIGGER add_post_emoji AFTER INSERT ON post_emojis BEGIN
  UPDATE posts SET emoji_counts = json_set(emoji_counts,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.post_id;
END;
CREATE TRIGGER change_post_emoji AFTER UPDATE OF emoji ON post_emojis WHEN OLD.emoji <> NEW.emoji BEGIN
  UPDATE posts SET emoji_counts = json_set(
    CASE WHEN json_extract(emoji_counts, '$.' || OLD.emoji) = 1 THEN json_remove(emoji_counts, '$.' || OLD.emoji)
         ELSE json_set(emoji_counts, '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1) END,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.post_id;
END;
CREATE TRIGGER remove_post_emoji AFTER DELETE ON post_emojis BEGIN
  UPDATE posts SET emoji_counts =
    CASE WHEN json_extract(emoji_counts, '$.' || OLD.emoji) = 1 THEN json_remove(emoji_counts, '$.' || OLD.emoji)
         ELSE json_set(emoji_counts, '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1) END
  WHERE id = OLD.post_id;
END;

CREATE TRIGGER add_comment_emoji AFTER INSERT ON comment_emojis BEGIN
  UPDATE comments SET emoji_counts = json_set(emoji_counts,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = NEW.comment_id);
END;
CREATE TRIGGER change_comment_emoji AFTER UPDATE OF emoji ON comment_emojis WHEN OLD.emoji <> NEW.emoji BEGIN
  UPDATE comments SET emoji_counts = json_set(
    CASE WHEN json_extract(emoji_counts, '$.' || OLD.emoji) = 1 THEN json_remove(emoji_counts, '$.' || OLD.emoji)
         ELSE json_set(emoji_counts, '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1) END,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = NEW.comment_id);
END;
CREATE TRIGGER remove_comment_emoji AFTER DELETE ON comment_emojis BEGIN
  UPDATE comments SET emoji_counts =
    CASE WHEN json_extract(emoji_counts, '$.' || OLD.emoji) = 1 THEN json_remove(emoji_counts, '$.' || OLD.emoji)
         ELSE json_set(emoji_counts, '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1) END
  WHERE id = OLD.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = OLD.comment_id);
END;

-- The inbox looks up the current symbol at read time. Switching a reaction
-- will not bump it, and restoring a withdrawn reaction retains read status.
CREATE TRIGGER notify_post_emoji AFTER INSERT ON post_emojis BEGIN
  INSERT INTO notifications (community_id, recipient_id, actor_id, kind, post_id, is_emoji)
  SELECT community_id, user_id, NEW.user_id, 'comment', id, 1 FROM posts
  WHERE id = NEW.post_id AND user_id <> NEW.user_id
  ON CONFLICT (post_id, actor_id) WHERE is_emoji = 1 AND comment_id IS NULL
  DO UPDATE SET visible = 1;
END;
CREATE TRIGGER hide_post_emoji AFTER DELETE ON post_emojis BEGIN
  UPDATE notifications SET visible = 0 WHERE is_emoji = 1 AND comment_id IS NULL
    AND post_id = OLD.post_id AND actor_id = OLD.user_id;
END;

CREATE TRIGGER notify_comment_emoji AFTER INSERT ON comment_emojis BEGIN
  INSERT INTO notifications (community_id, recipient_id, actor_id, kind, post_id, comment_id, is_emoji)
  SELECT p.community_id, c.user_id, NEW.user_id, 'comment', p.id, c.id, 1
  FROM comments c JOIN posts p ON p.id = c.post_id
  WHERE c.id = NEW.comment_id AND c.user_id <> NEW.user_id
  ON CONFLICT (comment_id, actor_id) WHERE is_emoji = 1 AND comment_id IS NOT NULL
  DO UPDATE SET visible = 1;
END;
CREATE TRIGGER hide_comment_emoji AFTER DELETE ON comment_emojis BEGIN
  UPDATE notifications SET visible = 0 WHERE is_emoji = 1 AND comment_id IS NOT NULL
    AND comment_id = OLD.comment_id AND actor_id = OLD.user_id;
END;
