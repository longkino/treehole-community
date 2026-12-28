import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appointInitialAdmin } from './moderation.js'

const migrations = new URL('../migrations/', import.meta.url)
const defaultPath = fileURLToPath(new URL('../.data/treehole.sqlite', import.meta.url))

// Use the same migration files and statement API locally and on D1.
export function openDatabase(
  path = process.env.DB_PATH || defaultPath,
  initialAdmin = process.env.INITIAL_POST_ADMIN,
) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')

  function transaction(run) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)')
    for (const name of readdirSync(migrations)
      .filter((n) => n.endsWith('.sql'))
      .sort()) {
      if (db.prepare('SELECT name FROM local_migrations WHERE name = ?').get(name)) continue
      db.exec(readFileSync(new URL(name, migrations), 'utf8'))
      if (name === '0008_post_admins.sql') {
        appointInitialAdmin({ prepare: (sql) => boundStatement(db.prepare(sql)) }, initialAdmin)
      }
      db.prepare('INSERT INTO local_migrations VALUES (?)').run(name)
    }
  })

  function boundStatement(statement, args = []) {
    return {
      bind: (...values) => boundStatement(statement, values),
      first: () => statement.get(...args) ?? null,
      all: () => ({ results: statement.all(...args) }),
      run: () => statement.run(...args),
    }
  }

  return {
    atomic: transaction,
    prepare: (sql) => boundStatement(db.prepare(sql)),
    batch: (statements) => transaction(() => statements.map((statement) => statement.all())),
    close: () => db.close(),
  }
}
