import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/sqlite.js'
import { handlePosts } from '../server/posts.js'

function migratedDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-feed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'app.db')
  const old = new DatabaseSync(path)
  old.exec('CREATE TABLE local_migrations (name TEXT PRIMARY KEY)')
  for (const name of [
    '0001_initial.sql',
    '0002_notifications.sql',
    '0003_arcade.sql',
    '0004_creation_invites.sql',
    '0005_submission_receipts.sql',
  ]) {
    old.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'))
    old.prepare('INSERT INTO local_migrations VALUES (?)').run(name)
  }
  old.exec(`
    INSERT INTO users VALUES (1,'a','s','h',1),(2,'b','s','h',2);
    INSERT INTO communities VALUES (1,'one',1,'one',0),(2,'two',2,'two',0),(3,'empty',1,'empty',0);
    INSERT INTO members VALUES (1,1,111111),(1,2,222222),(2,2,333333),(3,1,444444);
    INSERT INTO posts VALUES (1,1,1,'first','心事',8),(2,1,2,'second','心事',8),(3,2,2,'third','日常',8),(4,1,1,'fourth','日常',8);
    INSERT INTO comments VALUES (1,1,2,'hello',1),(2,3,2,'second community',2);
    INSERT INTO likes VALUES (1,2),(2,1),(3,2);
    INSERT INTO saves VALUES (1,2);
  `)
  old.close()
  openDatabase(path).close()
  const db = openDatabase(path)
  t.after(() => db.close())
  return db
}

async function feed(db, communityId, query = 'sort=hot', userId = communityId === 2 ? 2 : 1) {
  return handlePosts({
    db,
    user: { id: userId },
    communityId,
    path: 'posts',
    method: 'GET',
    params: new URLSearchParams(query),
  })
}

function counts(result) {
  return [result.total, ...result.posts.map((p) => [p.id, p.likes, p.commentCount])]
}

test('existing likes, comments, saves and empty communities survive the feed migration and reopen', async (t) => {
  const db = migratedDatabase(t)
  assert.deepEqual(counts(await feed(db, 1)), [3, [1, 1, 1], [2, 1, 0], [4, 0, 0]])
  assert.deepEqual(counts(await feed(db, 1, 'sort=hot&category=心事&filter=mine')), [3, [1, 1, 1]])
  assert.deepEqual(counts(await feed(db, 2)), [1, [3, 1, 1]])
  assert.deepEqual(counts(await feed(db, 3)), [0])
  assert.equal(db.prepare('SELECT count(*) n FROM saves').first().n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM notifications').first().n, 4)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [])
})

test('real feed queries use the ordering index and a point lookup for the community total', async (t) => {
  const db = migratedDatabase(t)
  const plans = []
  const prepare = db.prepare
  db.prepare = (sql) => ({
    bind(...args) {
      plans.push(
        prepare('EXPLAIN QUERY PLAN ' + sql)
          .bind(...args)
          .all()
          .results.map((row) => row.detail)
          .join('\n'),
      )
      return prepare(sql).bind(...args)
    },
  })
  for (const sort of ['latest', 'hot']) {
    plans.length = 0
    await feed(db, 1, 'sort=' + sort)
    assert.equal(plans.length, 2)
    assert.match(plans[0], new RegExp('SEARCH p USING INDEX posts_' + sort))
    assert.doesNotMatch(plans[0], /TEMP B-TREE|\bSCAN\b|comments/)
    assert.match(plans[1], /SEARCH communities USING INTEGER PRIMARY KEY/)
  }
  for (const [filter, index] of [
    ['filter=mine', 'posts_by_author'],
    ['category=日常', 'posts_by_category'],
    ['filter=saved', 'saves_feed'],
  ]) {
    plans.length = 0
    await feed(db, 1, filter + '&beforeId=4&beforeAt=8')
    assert.match(plans[0], new RegExp('SEARCH [pf] USING (?:COVERING )?INDEX ' + index))
    assert.doesNotMatch(plans[0], /TEMP B-TREE|\bSCAN\b/)
  }
})

test('bookmark migration, legacy writes, tie-breaks and cache maintenance respect community boundaries', async (t) => {
  const db = migratedDatabase(t)
  const run = (sql) => db.prepare(sql).run()
  const bookmarks = async (communityId = 1, suffix = '') => {
    const result = await feed(db, communityId, 'filter=saved' + suffix, 2)
    assert.ok(result.posts.every((p) => p.saved && !('userId' in p)))
    return result.posts.map((p) => p.id)
  }
  assert.deepEqual(await bookmarks(), [1])
  run('INSERT INTO saves(post_id,user_id) VALUES (4,2),(2,2),(3,2)')
  assert.deepEqual(await bookmarks(), [4, 2, 1])
  assert.deepEqual(await bookmarks(1, '&limit=2'), [4, 2])
  assert.deepEqual(await bookmarks(1, '&beforeAt=8&beforeId=2'), [1])
  assert.deepEqual(await bookmarks(1, '&category=心事&sort=hot'), [1, 2])
  assert.deepEqual(await bookmarks(2), [3])
  assert.deepEqual((await feed(db, 1, 'filter=saved')).posts, [])
  run('UPDATE posts SET created_at=9 WHERE id=1')
  assert.deepEqual(await bookmarks(), [1, 4, 2])
  run('UPDATE posts SET community_id=2 WHERE id=2')
  assert.deepEqual(await bookmarks(), [1, 4])
  assert.deepEqual(await bookmarks(2), [3, 2])
  // Stale metadata must never leak the contents of a post in another community.
  run('UPDATE saves SET community_id=1 WHERE post_id=2')
  assert.deepEqual(await bookmarks(), [1, 4])
  run('DELETE FROM posts WHERE id=4')
  assert.equal(db.prepare('SELECT count(*) n FROM saves WHERE post_id=4').first().n, 0)
  assert.deepEqual(await bookmarks(), [1])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [])
})

test('rollback, duplicate likes, reply removal and cascades keep counts and hot ranking consistent', async (t) => {
  const db = migratedDatabase(t)
  const run = (sql) => db.prepare(sql).run()
  assert.throws(
    () =>
      db.atomic(() => {
        run('DELETE FROM posts WHERE id=1')
        run('INSERT INTO likes VALUES (4,2)')
        run("INSERT INTO comments(post_id,user_id,content,created_at) VALUES (4,2,'ok',4)")
        run("INSERT INTO posts(community_id,user_id,category,content,created_at) VALUES(3,1,'日常','test',12)")
        throw new Error('abort')
      }),
    /abort/,
  )
  assert.deepEqual(counts(await feed(db, 1)), [3, [1, 1, 1], [2, 1, 0], [4, 0, 0]])
  assert.deepEqual(counts(await feed(db, 3)), [0])
  run('INSERT OR IGNORE INTO likes VALUES(1,2)')
  run('DELETE FROM comments WHERE id=1')
  assert.deepEqual(counts(await feed(db, 1)), [3, [2, 1, 0], [1, 1, 0], [4, 0, 0]])
  run('DELETE FROM likes WHERE post_id=1')
  run('DELETE FROM likes WHERE post_id=1')
  run('INSERT INTO likes VALUES (4,2)')
  run("INSERT INTO comments(post_id,user_id,content,created_at) VALUES (4,2,'ok',4)")
  assert.deepEqual(counts(await feed(db, 1)), [3, [4, 1, 1], [2, 1, 0], [1, 0, 0]])
  run('DELETE FROM posts WHERE id=4')
  run('DELETE FROM members WHERE community_id=1 AND user_id=2')
  assert.deepEqual(counts(await feed(db, 1)), [1, [1, 0, 0]])
  assert.deepEqual(counts(await feed(db, 2)), [1, [3, 1, 1]])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().results, [])
})
