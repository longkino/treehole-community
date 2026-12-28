-- Preserve records from the original three games. The server checks new keys
-- against the shared catalog, so adding games no longer requires a table rewrite.
CREATE TABLE arcade_scores (
  community_id INTEGER NOT NULL,
  alias INTEGER NOT NULL,
  game TEXT NOT NULL,
  best INTEGER NOT NULL CHECK (best >= 0),
  PRIMARY KEY (community_id, alias, game),
  FOREIGN KEY (community_id, alias) REFERENCES members(community_id, alias) ON DELETE CASCADE
);
INSERT INTO arcade_scores (community_id, alias, game, best)
  SELECT community_id, alias, game, best FROM scores;
