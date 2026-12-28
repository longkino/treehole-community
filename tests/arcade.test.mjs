import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/sqlite.js'
import { recordBest, getScores } from '../server/records.js'
import { games } from '../src/games/catalog.js'

test('existing community migrates once, archives retired records and accepts only active games', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'treehole-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'app.db')
  const old = new DatabaseSync(path)
  old.exec('CREATE TABLE local_migrations (name TEXT PRIMARY KEY)')
  for (const name of ['0001_initial.sql', '0002_notifications.sql']) {
    old.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'))
    old.prepare('INSERT INTO local_migrations VALUES (?)').run(name)
  }
  old.exec(`
   INSERT INTO users VALUES (1,'tester','salt','hash',0);
   INSERT INTO communities VALUES (1,'a',1,'abc',0);
   INSERT INTO members VALUES (1,1,123456);
   INSERT INTO scores VALUES (1,123456,'tank',200),(1,123456,'forest',55),(1,123456,'memory',60);
 `)
  old.close()
  const db = openDatabase(path)
  const measured = {
    prepare(sql) {
      const plan = db
        .prepare('EXPLAIN QUERY PLAN ' + sql)
        .bind(1, 123456, 'party')
        .all()
      assert.ok(plan.results.some(({ detail }) => /SEARCH arcade_scores .*game=\?/.test(detail)))
      return db.prepare(sql)
    },
  }
  const prior = await getScores(measured, 1, 123456)
  assert.deepEqual(prior, { party: 0 })
  assert.equal(db.prepare("SELECT best FROM arcade_scores WHERE game='tank'").first().best, 200)
  await assert.rejects(recordBest(db, 1, 123456, 'tank', 222))
  for (const { id } of games) await recordBest(db, 1, 123456, id, 100)
  await assert.rejects(recordBest(db, 1, 123456, 'bogus', 9))
  await assert.rejects(recordBest(db, 1, 123456, 'party', -2))
  db.close()
  const updated = openDatabase(path)
  const scores = await getScores(updated, 1, 123456)
  assert.deepEqual(scores, { party: 100 })
  assert.equal(updated.prepare("SELECT best FROM arcade_scores WHERE game='memory'").first().best, 60)
  assert.equal(updated.prepare("SELECT best FROM scores WHERE game='forest'").first().best, 55)
  updated.close()
})
