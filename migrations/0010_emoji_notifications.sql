-- A quick reply is a subtype of a comment notification. Existing clients
-- still know how to open the destination, and no thread text is copied.
ALTER TABLE notifications ADD COLUMN is_emoji INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX one_post_emoji_notice ON notifications(post_id, actor_id)
  WHERE is_emoji = 1 AND comment_id IS NULL;
CREATE UNIQUE INDEX one_comment_emoji_notice ON notifications(comment_id, actor_id)
  WHERE is_emoji = 1 AND comment_id IS NOT NULL;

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
