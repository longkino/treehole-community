-- Latest filtered feeds can seek to the next page without walking the community.
CREATE INDEX posts_by_author ON posts(community_id, user_id, created_at DESC, id DESC);
CREATE INDEX posts_by_category ON posts(community_id, category, created_at DESC, id DESC);

-- Bookmarks are ordered by publication time, not the time of bookmarking.
-- Cache only the two index fields. The feed still joins the original post
-- and checks its community before projecting any content.
ALTER TABLE saves ADD COLUMN community_id INTEGER;
ALTER TABLE saves ADD COLUMN posted_at INTEGER;
UPDATE saves SET (community_id, posted_at) = (
  SELECT community_id, created_at FROM posts WHERE id = saves.post_id
);
CREATE INDEX saves_feed ON saves(user_id, community_id, posted_at DESC, post_id DESC);

-- Old application versions may still use a two-column INSERT during rollout.
CREATE TRIGGER index_legacy_save AFTER INSERT ON saves
WHEN NEW.posted_at IS NULL OR NEW.community_id IS NULL
BEGIN
  UPDATE saves SET (community_id, posted_at) = (
    SELECT community_id, created_at FROM posts WHERE id = NEW.post_id
  ) WHERE post_id = NEW.post_id AND user_id = NEW.user_id;
END;
CREATE TRIGGER reindex_saved_post AFTER UPDATE OF created_at, community_id ON posts
WHEN OLD.created_at <> NEW.created_at OR OLD.community_id <> NEW.community_id
BEGIN
  UPDATE saves SET community_id = NEW.community_id, posted_at = NEW.created_at
    WHERE post_id = NEW.id;
END;
