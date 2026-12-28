import arcade from '../migrations/0003_arcade.sql'
import creationInvites from '../migrations/0004_creation_invites.sql'
import receipts from '../migrations/0005_submission_receipts.sql'
import feedCounts from '../migrations/0006_feed_counts.sql'
import feedFilters from '../migrations/0007_feed_filters.sql'
import postAdmins from '../migrations/0008_post_admins.sql'
import emojis from '../migrations/0009_emojis.sql'
import emojiNotifications from '../migrations/0010_emoji_notifications.sql'
import systemEmoji from '../migrations/0011_system_emoji.sql'
import nicknames from '../migrations/0012_member_nicknames.sql'
import sessionUsers from '../migrations/0013_sessions_by_user.sql'
import { appointInitialAdmin } from './moderation.js'
import initial from '../migrations/0001_initial.sql'
import notifications from '../migrations/0002_notifications.sql'

// Keep schema upgrades and the prepare/bind interface aligned with Node's SQLite adapter.
export function openCloudDatabase(storage, initialAdmin) {
  const sql = storage.sql
  const migrations = [
    initial,
    notifications,
    arcade,
    creationInvites,
    receipts,
    feedCounts,
    feedFilters,
    postAdmins,
    emojis,
    emojiNotifications,
    systemEmoji,
    nicknames,
    sessionUsers,
  ]
  storage.transactionSync(() => {
    sql.exec('CREATE TABLE IF NOT EXISTS schema_versions (version INTEGER PRIMARY KEY)')
    const current = sql.exec('SELECT coalesce(max(version), 0) AS version FROM schema_versions').one().version
    for (let index = current; index < migrations.length; index++) {
      sql.exec(migrations[index])
      if (index + 1 === 8) appointInitialAdmin({ prepare: statement }, initialAdmin)
      sql.exec('INSERT INTO schema_versions (version) VALUES (?)', index + 1)
    }
  })
  function statement(query, args = []) {
    const execute = () => sql.exec(query, ...args)
    return {
      bind: (...bindings) => statement(query, bindings),
      first: () => execute().toArray()[0] ?? null,
      all: () => ({ results: execute().toArray() }),
      run: () => {
        execute().toArray()
      },
    }
  }
  return {
    atomic: (run) => storage.transactionSync(run),
    prepare: (query) => statement(query),
    batch: (statements) => storage.transactionSync(() => statements.map((s) => s.all())),
  }
}
