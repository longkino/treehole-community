-- List polling should cost a page of reads, even in an old community.
-- Backfill once, before installing the triggers, in the migration transaction.
ALTER TABLE communities ADD COLUMN post_count INTEGER NOT NULL DEFAULT 0 CHECK (post_count >= 0);
ALTER TABLE posts ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0);
ALTER TABLE posts ADD COLUMN reply_count INTEGER NOT NULL DEFAULT 0 CHECK (reply_count >= 0);

UPDATE communities SET post_count = (SELECT count(*) FROM posts WHERE community_id = communities.id);
UPDATE posts SET
  like_count = (SELECT count(*) FROM likes WHERE post_id = posts.id),
  reply_count = (SELECT count(*) FROM comments WHERE post_id = posts.id)
WHERE id IN (SELECT post_id FROM likes UNION SELECT post_id FROM comments);
CREATE INDEX posts_hot ON posts(community_id, like_count DESC, reply_count DESC, created_at DESC, id DESC);

-- Post ownership and the parent of a reaction/reply are immutable in the API.
-- Count real changes only. An ignored duplicate or rolled-back receipt adds nothing.
CREATE TRIGGER count_new_post AFTER INSERT ON posts BEGIN
  UPDATE communities SET post_count = post_count + 1 WHERE id = NEW.community_id;
END;
CREATE TRIGGER count_deleted_post AFTER DELETE ON posts BEGIN
  UPDATE communities SET post_count = post_count - 1 WHERE id = OLD.community_id;
END;
CREATE TRIGGER count_new_like AFTER INSERT ON likes BEGIN
  UPDATE posts SET like_count = like_count + 1 WHERE id = NEW.post_id;
END;
CREATE TRIGGER count_deleted_like AFTER DELETE ON likes BEGIN
  UPDATE posts SET like_count = like_count - 1 WHERE id = OLD.post_id;
END;
CREATE TRIGGER count_new_reply AFTER INSERT ON comments BEGIN
  UPDATE posts SET reply_count = reply_count + 1 WHERE id = NEW.post_id;
END;
CREATE TRIGGER count_deleted_reply AFTER DELETE ON comments BEGIN
  UPDATE posts SET reply_count = reply_count - 1 WHERE id = OLD.post_id;
END;
