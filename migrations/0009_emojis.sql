-- One choice per account and target. The two target types have independent
-- keys so an equal post id and comment id can never collide.
CREATE TABLE post_emojis (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (emoji IN ('👍','😂','🤗','😢','😮','🎉')),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX post_emojis_by_user ON post_emojis(user_id);
CREATE TABLE comment_emojis (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (emoji IN ('👍','😂','🤗','😢','😮','🎉')),
  PRIMARY KEY (comment_id, user_id)
) WITHOUT ROWID;
CREATE INDEX comment_emojis_by_user ON comment_emojis(user_id);

-- Cache at most six counters on each target. A feed or thread never has to
-- enumerate other users' choices. Zero counts are omitted from the response.
ALTER TABLE posts ADD COLUMN emoji_counts TEXT NOT NULL DEFAULT '{}';
ALTER TABLE comments ADD COLUMN emoji_counts TEXT NOT NULL DEFAULT '{}';
ALTER TABLE posts ADD COLUMN comment_emoji_version INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER add_post_emoji AFTER INSERT ON post_emojis BEGIN
  UPDATE posts SET emoji_counts = json_set(emoji_counts,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.post_id;
END;
CREATE TRIGGER change_post_emoji AFTER UPDATE OF emoji ON post_emojis WHEN OLD.emoji <> NEW.emoji BEGIN
  UPDATE posts SET emoji_counts = json_set(emoji_counts,
    '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.post_id;
END;
CREATE TRIGGER remove_post_emoji AFTER DELETE ON post_emojis BEGIN
  UPDATE posts SET emoji_counts = json_set(emoji_counts,
    '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1)
  WHERE id = OLD.post_id;
END;

-- Reply content and ids are immutable, but reaction changes must invalidate
-- the knownCount/knownLast optimization even when a total stays the same.
CREATE TRIGGER add_comment_emoji AFTER INSERT ON comment_emojis BEGIN
  UPDATE comments SET emoji_counts = json_set(emoji_counts,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = NEW.comment_id);
END;
CREATE TRIGGER change_comment_emoji AFTER UPDATE OF emoji ON comment_emojis WHEN OLD.emoji <> NEW.emoji BEGIN
  UPDATE comments SET emoji_counts = json_set(emoji_counts,
    '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1,
    '$.' || NEW.emoji, coalesce(json_extract(emoji_counts, '$.' || NEW.emoji), 0) + 1)
  WHERE id = NEW.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = NEW.comment_id);
END;
CREATE TRIGGER remove_comment_emoji AFTER DELETE ON comment_emojis BEGIN
  UPDATE comments SET emoji_counts = json_set(emoji_counts,
    '$.' || OLD.emoji, json_extract(emoji_counts, '$.' || OLD.emoji) - 1)
  WHERE id = OLD.comment_id;
  UPDATE posts SET comment_emoji_version = comment_emoji_version + 1
  WHERE id = (SELECT post_id FROM comments WHERE id = OLD.comment_id);
END;
