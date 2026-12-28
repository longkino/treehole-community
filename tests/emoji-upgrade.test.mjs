import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { openDatabase } from '../server/sqlite.js'

function seedV10(path) {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys = ON; CREATE TABLE local_migrations (name TEXT PRIMARY KEY)')
    const dir = new URL('../migrations/', import.meta.url)
    for (const name of readdirSync(dir)
      .filter((n) => n.endsWith('.sql') && n < '0011')
      .sort()) {
      db.exec(readFileSync(new URL(name, dir), 'utf8'))
      db.prepare('INSERT INTO local_migrations VALUES (?)').run(name)
    }
    // Two communities, reactions on both kinds of target, and a withdrawn
    // reaction whose old notification is still present but no longer visible.
    db.exec(`
      INSERT INTO users VALUES (1,'private0','s','h',1),(2,'private1','s','h',2);
      INSERT INTO post_admins VALUES (2);
      INSERT INTO sessions VALUES ('token',1,9999999999999);
      INSERT INTO communities(id,name,owner_id,invite_code,invite_expires)
        VALUES (1,'山',1,'first',123),(2,'海',2,'second',456);
      INSERT INTO members VALUES (1,1,111111),(1,2,222222),(2,1,333333),(2,2,444444);
      INSERT INTO arcade_scores VALUES (1,222222,'party',87);
      INSERT INTO posts(id,community_id,user_id,content,category,created_at)
        VALUES (1,1,1,'保留正文👍','日常',10),(2,2,2,'🎉','分享',20);
      INSERT INTO comments(id,post_id,user_id,content,created_at)
        VALUES (1,1,2,'🤗留在评论里',15),(2,2,1,'😂',25);
      INSERT INTO likes VALUES (1,2);
      INSERT INTO saves(post_id,user_id) VALUES (2,1);
      INSERT INTO post_emojis VALUES (1,2,'👍'),(2,1,'🎉');
      INSERT INTO comment_emojis VALUES (1,1,'🤗'),(2,2,'😂');
      UPDATE notifications SET is_read=1 WHERE kind='like' OR (is_emoji=1 AND post_id=1);
      DELETE FROM comment_emojis WHERE comment_id=2;
    `)
    const read = (sql) => db.prepare(sql).all()
    assert.equal(read('SELECT * FROM notifications WHERE is_emoji=1').length, 4)
    assert.equal(read('SELECT * FROM notifications WHERE is_emoji=1 AND visible=0').length, 1)
    return {
      preserved: snapshot(read),
      version: read('SELECT comment_emoji_version AS v FROM posts WHERE id=1')[0].v,
    }
  } finally {
    db.close()
  }
}

function snapshot(read) {
  return [
    ...['users', 'post_admins', 'sessions', 'communities', 'arcade_scores', 'likes', 'saves'].map((table) =>
      read('SELECT * FROM ' + table + ' ORDER BY rowid'),
    ),
    read('SELECT community_id,user_id,alias FROM members ORDER BY community_id,user_id'),
    read(
      'SELECT id,community_id,user_id,content,category,created_at,like_count,reply_count FROM posts ORDER BY id',
    ),
    read('SELECT id,post_id,user_id,content,created_at FROM comments ORDER BY id'),
    read('SELECT * FROM notifications WHERE is_emoji=0 ORDER BY id'),
  ]
}

test('upgrade clears only historical reaction data, assigns local nicknames and never clears new reactions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-emoji-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'v10.sqlite')
  const { preserved, version } = seedV10(path)
  let db = openDatabase(path)
  t.after(() => db.close())
  const read = (sql) => db.prepare(sql).all().results
  assert.deepEqual(snapshot(read), preserved)
  assert.deepEqual(read('SELECT * FROM notifications WHERE is_emoji=1'), [])
  for (const table of ['post_emojis', 'comment_emojis']) {
    assert.deepEqual(read('SELECT * FROM ' + table), [])
  }
  for (const table of ['posts', 'comments']) {
    for (const row of read('SELECT emoji_counts FROM ' + table))
      assert.deepEqual(JSON.parse(row.emoji_counts), {})
  }
  assert.ok(read('SELECT comment_emoji_version AS v FROM posts WHERE id=1')[0].v > version)
  const names = 'SELECT community_id,nickname,nickname_key FROM members ORDER BY community_id,user_id'
  const assigned = read(names)
  for (const { nickname, nickname_key } of assigned) {
    assert.match(nickname, /^\p{Script=Han}{4}\d{3}$/u)
    assert.equal(nickname_key, nickname)
  }
  assert.equal(
    new Set(assigned.map(({ community_id, nickname }) => [community_id, nickname].join('/'))).size,
    4,
  )

  db.prepare('INSERT INTO post_emojis(post_id,user_id,emoji) VALUES (1,2,?)').bind('👩🏽‍🎨').run()
  db.prepare('INSERT INTO comment_emojis(comment_id,user_id,emoji) VALUES (1,1,?)').bind('1️⃣').run()
  db.close()
  db = openDatabase(path)
  assert.deepEqual(read(names), assigned)
  assert.deepEqual(snapshot(read), preserved)
  assert.equal(read('SELECT * FROM notifications WHERE is_emoji=1 AND visible=1 AND is_read=0').length, 2)
  assert.deepEqual(JSON.parse(read('SELECT emoji_counts FROM posts WHERE id=1')[0].emoji_counts), { '👩🏽‍🎨': 1 })
  assert.deepEqual(JSON.parse(read('SELECT emoji_counts FROM comments WHERE id=1')[0].emoji_counts), {
    '1️⃣': 1,
  })
  assert.deepEqual(read('PRAGMA foreign_key_check'), [])
})
