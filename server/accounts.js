import { INVALID_CODE, validCodeShape } from '../src/invite.js'
import { nicknameIssue, nicknameKey, passwordIssue } from '../src/fieldRules.js'
import { check, HttpError, only, text } from './http.js'
import { adminField, withBadge } from './moderation.js'

const DAY = 86_400_000
const SESSION_TTL = 30 * DAY
const encoder = new TextEncoder()

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

function randomToken(size = 32) {
  return encode(crypto.getRandomValues(new Uint8Array(size)))
}

async function digest(input) {
  return encode(await crypto.subtle.digest('SHA-256', encoder.encode(input)))
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const hash = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-512',
      iterations: 100_000,
      salt: encoder.encode(salt),
    },
    key,
    256,
  )
  return encode(hash)
}

function sameHash(a, b) {
  let mismatch = a.length ^ b.length
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}

// One shared store receives requests from all edge locations. Bound both
// sliding windows to 60 entries, without writing a row for every invalid code.
// Eviction resets these windows. Login throttles below also survive restarts.
const guestWindows = new WeakMap()
async function admitGuest(db, address, username, registering = false) {
  let windows = guestWindows.get(db)
  if (!windows) {
    windows = { checks: [], accounts: [] }
    guestWindows.set(db, windows)
  }
  const queue = username === undefined ? windows.checks : windows.accounts
  const source = await digest(address)
  const pair = username === undefined ? null : await digest(source + ':' + username)
  const now = Date.now()
  while (queue.length && queue[0].time <= now - 60_000) queue.shift()
  // Reserve some of each shared window for existing members. A stale code
  // must not exhaust login capacity across communities or on a shared Wi-Fi.
  check(
    queue.length < (registering ? 48 : 60) &&
      queue.filter((entry) => entry.source === source).length < (registering ? 30 : 40) &&
      (!pair || queue.filter((entry) => entry.pair === pair).length < (registering ? 8 : 10)),
    429,
    '操作太快了，请稍后再试',
  )
  queue.push({ source, pair, time: now })
}

export async function throttle(db, key, limit) {
  const now = Date.now()
  const row = await db
    .prepare(
      `
    INSERT INTO rate_limits (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(bucket) DO UPDATE SET
      attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END,
      expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
    WHERE expires_at <= ? OR attempts < ?
    RETURNING attempts
  `,
    )
    .bind(await digest(key), now + 60_000, now, now, now, limit)
    .first()
  check(row && row.attempts <= limit, 429, '操作太快了，请稍后再试')
  // Reclaim small batches as new windows open, even if no login succeeds.
  // Avoid charging the next successful login for an entire backlog.
  if (row.attempts === 1)
    await db
      .prepare(
        'DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at <= ? ORDER BY expires_at LIMIT 4)',
      )
      .bind(now)
      .run()
}

function setCookie(request, headers, token) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  const seconds = token ? SESSION_TTL / 1000 : 0
  headers.set('Set-Cookie', `treehole=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure}`)
}

function sessionToken(request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)treehole=([\w-]{43})(?:;|$)/)?.[1]
}

// A page can outlive its login cookie. This opaque, per-login marker
// cannot authenticate a request and is distinct from the database key.
async function contextFor(token) {
  return (await digest('treehole-page-v1:' + token)).slice(0, 22)
}
export async function sessionContext(request) {
  const token = sessionToken(request)
  return token ? contextFor(token) : null
}

export async function sessionKey(request) {
  const token = sessionToken(request)
  return token ? digest(token) : null
}

export async function currentUser(db, request) {
  const key = await sessionKey(request)
  if (!key) return null
  return db
    .prepare(
      `
    SELECT u.id, u.username, u.avatar, ${adminField} FROM users u JOIN sessions s ON s.user_id = u.id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `,
    )
    .bind(key, Date.now())
    .first()
}

export async function logout(db, request, headers) {
  const key = await sessionKey(request)
  if (key) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(key).run()
  setCookie(request, headers, '')
  return { ok: true }
}

const COMMUNITY_SELECT = `
  SELECT c.id, c.name, c.owner_id = m.user_id AS isOwner, m.alias, m.nickname,
    (SELECT count(*) FROM members WHERE community_id = c.id) AS memberCount
  FROM communities c JOIN members m ON c.id = m.community_id
  WHERE m.user_id = ?`

export async function profile(db, user) {
  if (!user) return { user: null, communities: [] }
  const { results } = await db
    .prepare(COMMUNITY_SELECT + ' ORDER BY c.id')
    .bind(user.id)
    .all()
  return {
    user: withBadge({ username: user.username, avatar: user.avatar, isAdmin: user.isAdmin }),
    communities: results.map((row) => ({ ...row, isOwner: !!row.isOwner })),
  }
}

export function changeNickname(db, userId, communityId, body) {
  only(body, 'nickname')
  const issue = nicknameIssue(body.nickname)
  if (issue) throw new HttpError(400, issue)
  const nickname = body.nickname.trim().normalize('NFC').replace(/\s+/gu, ' ')
  // The unique index decides concurrent claims. Never look up login names,
  // including for a conflict, or disclose who already has this nickname.
  const saved = db
    .prepare(
      `
    UPDATE OR IGNORE members SET nickname = ?, nickname_key = ?
    WHERE community_id = ? AND user_id = ? RETURNING nickname
  `,
    )
    .bind(nickname, nicknameKey(nickname), communityId, userId)
    .first()
  check(saved, 409, '这个昵称在本社区已被使用')
  return { nickname: saved.nickname }
}

function avatarNumber(value) {
  check(Number.isInteger(value) && value >= 0 && value < 12, 400, '请选择一个预设头像')
  return value
}

export async function changeAvatar(db, user, body) {
  only(body, 'avatar')
  const avatar = avatarNumber(body.avatar)
  await db.prepare('UPDATE users SET avatar = ? WHERE id = ?').bind(avatar, user.id).run()
  return profile(db, { ...user, avatar })
}

async function readInvite(db, value, creationInvites) {
  const code = typeof value === 'string' ? value.trim() : ''
  check(validCodeShape(code), 400, INVALID_CODE)
  // Creation codes are configured as SHA-256 digests and absolute expiry times.
  // A code can be checked repeatedly until a registration commits its redemption.
  if (typeof creationInvites === 'string' && creationInvites) {
    const hash = await digest(code)
    for (const entry of creationInvites.split(',')) {
      const match = /^([\w-]{43}):(\d+)$/.exec(entry.trim())
      if (!match || !sameHash(match[1], hash)) continue
      const expiresAt = Number(match[2])
      check(Number.isSafeInteger(expiresAt) && expiresAt > Date.now(), 400, INVALID_CODE)
      const used = await db
        .prepare('SELECT 1 FROM used_creation_invites WHERE code_hash = ?')
        .bind(hash)
        .first()
      check(!used, 400, INVALID_CODE)
      return { grant: { hash, expiresAt } }
    }
  }
  const target = await db
    .prepare('SELECT id FROM communities WHERE invite_code = ? AND invite_expires > ?')
    .bind(code, Date.now())
    .first()
  check(target, 400, INVALID_CODE)
  return { code, id: target.id }
}

export async function checkInvite(db, request, body, creationInvites) {
  only(body, 'code')
  const address = request.headers.get('cf-connecting-ip') || 'local'
  await admitGuest(db, address)
  const invite = await readInvite(db, body.code, creationInvites)
  return { creating: !!invite.grant }
}

function newCommunity(name) {
  return { name: text(name, '社区名称', 24), code: randomToken() }
}

// Registration, community creation, membership and session issuance share a single
// transaction. Recheck the invite inside it in case it rotated during password hashing.
// A missing code yields a NULL community_id, rolling back the whole batch.
async function withMembership(db, username, target, statements = []) {
  if (!target) return db.batch(statements)
  for (let attempt = 0; attempt < 5; attempt++) {
    const batch = statements.slice()
    const now = Date.now()
    if (target.grant) {
      // The primary key prevents concurrent redemptions. A failed registration
      // rolls this statement back too, leaving the code available for another try.
      batch.unshift(
        db
          .prepare(
            `
          INSERT INTO used_creation_invites (code_hash, used_at)
          VALUES (?, CASE WHEN ? > ? THEN ? END)
        `,
          )
          .bind(target.grant.hash, target.grant.expiresAt, now, now),
      )
      // A community can only be created in the same transaction as
      // redemption of a server-issued, single-use registration grant.
      batch.push(
        db
          .prepare(
            `
        INSERT INTO communities (owner_id, name, invite_code, invite_expires)
        VALUES ((SELECT id FROM users WHERE username = ?), ?, ?, ?)
      `,
          )
          .bind(username, target.name, target.code, now + DAY),
      )
    }
    batch.push(
      db
        .prepare(
          `
      INSERT INTO members (community_id, user_id, alias) VALUES (
        (SELECT id FROM communities WHERE invite_code = ? AND invite_expires > ?),
        (SELECT id FROM users WHERE username = ?),
        100000 + abs(random() % 900000)
      ) ON CONFLICT(community_id, user_id) DO NOTHING
    `,
        )
        .bind(target.code, now, username),
    )
    try {
      return await db.batch(batch)
    } catch (error) {
      const cause = String(error) + String(error.cause)
      if (/UNIQUE constraint failed: members\.community_id, members\.(alias|nickname_key)/.test(cause)) continue
      check(!cause.includes('constraint failed: used_creation_invites.'), 400, INVALID_CODE)
      check(!cause.includes('NOT NULL constraint failed: members.community_id'), 400, INVALID_CODE)
      check(!cause.includes('UNIQUE constraint failed: users.username'), 409, '这个用户名已被使用')
      throw error
    }
  }
  throw new HttpError(503, '暂时无法分配匿名编号，请稍后再试')
}

export async function changePassword(db, request, headers, userId, body) {
  only(body, 'currentPassword', 'newPassword')
  const { currentPassword, newPassword } = body
  check(!passwordIssue(currentPassword), 400, '请输入有效的当前密码')
  const issue = passwordIssue(newPassword)
  if (issue) throw new HttpError(400, issue)
  check(currentPassword !== newPassword, 400, '新密码不能与当前密码相同')
  await throttle(db, 'password:' + userId, 5)

  const account = db.prepare('SELECT salt, password_hash FROM users WHERE id = ?').bind(userId).first()
  check(account, 401, '请先登录')
  const actual = await passwordHash(currentPassword, account.salt)
  check(sameHash(actual, account.password_hash), 403, '当前密码不正确')

  // Derive outside the transaction. Recheck the session and verified password
  // at commit so a concurrent logout or password change always wins the race.
  const salt = randomToken(16)
  const next = await passwordHash(newPassword, salt)
  const token = randomToken()
  const [key, previous, context] = await Promise.all([digest(token), sessionKey(request), contextFor(token)])
  db.atomic(() => {
    const now = Date.now()
    const changed = db
      .prepare(
        `UPDATE users SET salt = ?, password_hash = ?
       WHERE id = ? AND password_hash = ?
         AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = users.id AND expires_at > ?)
       RETURNING id`,
      )
      .bind(salt, next, userId, account.password_hash, previous, now)
      .first()
    check(changed, 401, '登录已失效，请重新登录')
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(key, userId, now + SESSION_TTL)
      .run()
  })
  headers.set('X-Treehole-Context', context)
  setCookie(request, headers, token)
  return { ok: true }
}

export async function authenticate(db, request, headers, body, registering, creationInvites) {
  const fields = registering ? ['avatar', 'communityName', 'inviteCode'] : []
  only(body, 'username', 'password', ...fields)
  const username = text(typeof body.username === 'string' ? body.username.normalize('NFC') : null, '用户名', 32)
  const password = body.password
  const issue = passwordIssue(password)
  if (issue) throw new HttpError(400, issue)
  const address = request.headers.get('cf-connecting-ip') || 'local'
  await admitGuest(db, address, username, registering)
  // Validate enrollment before durable counters or password hashing. Ordinary
  // login, including unknown usernames, always keeps the durable protection.
  const invite = registering ? await readInvite(db, body.inviteCode, creationInvites) : null
  await throttle(db, `auth:${address}`, 40)
  await throttle(db, `login:${address}:${username}`, 10)

  const batch = []
  let target
  let verifiedHash
  if (invite) {
    const avatar = avatarNumber(body.avatar)
    check(!!invite.grant === Object.hasOwn(body, 'communityName'), 400, INVALID_CODE)
    target = invite.grant ? { ...newCommunity(body.communityName), grant: invite.grant } : invite
    const salt = randomToken(16)
    verifiedHash = await passwordHash(password, salt)
    batch.push(
      db
        .prepare('INSERT INTO users (username, avatar, salt, password_hash) VALUES (?, ?, ?, ?)')
        .bind(username, avatar, salt, verifiedHash),
    )
  } else {
    const account = await db
      .prepare('SELECT salt, password_hash FROM users WHERE username = ?')
      .bind(username)
      .first()
    const actual = await passwordHash(password, account?.salt || randomToken(16))
    check(account && sameHash(actual, account.password_hash), 401, '用户名或密码不正确')
    verifiedHash = account.password_hash
  }

  const token = randomToken()
  const now = Date.now()
  batch.push(
    db
      .prepare(
        'DELETE FROM sessions WHERE rowid IN (SELECT rowid FROM sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 8)',
      )
      .bind(now),
    db
      .prepare(
        `
      INSERT INTO sessions (token_hash, user_id, expires_at)
      SELECT ?, id, ? FROM users WHERE username = ? AND password_hash = ?
      RETURNING user_id
    `,
      )
      .bind(await digest(token), now + SESSION_TTL, username, verifiedHash),
  )
  // A login that validated the previous hash must not mint a new session
  // after a password change. For login the session insert is the final statement.
  const results = await withMembership(db, username, target, batch)
  if (!registering) check(results.at(-1).results.length === 1, 401, '用户名或密码不正确')
  const user = await db
    .prepare(`SELECT u.id, u.username, u.avatar, ${adminField} FROM users u WHERE u.username = ?`)
    .bind(username)
    .first()
  const me = await profile(db, user)
  headers.set('X-Treehole-Context', await contextFor(token))
  setCookie(request, headers, token)
  return me
}

export async function joinCommunity(db, user, body) {
  only(body, 'code')
  const target = await readInvite(db, body.code)
  await withMembership(db, user.username, target)
  const row = await db
    .prepare(COMMUNITY_SELECT + ' AND c.id = ?')
    .bind(user.id, target.id)
    .first()
  return { community: { ...row, isOwner: !!row.isOwner } }
}

export function communityInvite(db, user, communityId, rotate) {
  // Only a member may see the code. Hold the membership check and any
  // renewal together so simultaneous reads share a single new code.
  return db.atomic(() => {
    const current = db
      .prepare(
        `SELECT c.invite_code AS code, c.invite_expires AS expiresAt, c.owner_id = m.user_id AS isOwner
         FROM communities c JOIN members m ON m.community_id = c.id
         WHERE c.id = ? AND m.user_id = ?`,
      )
      .bind(communityId, user.id)
      .first()
    check(current, 403, '你还没有加入这个社区')
    check(!rotate || current.isOwner, 403, '只有社区创建者能立即更换邀请码')
    const now = Date.now()
    if (!rotate && current.expiresAt > now) return { code: current.code, expiresAt: current.expiresAt }

    // Keep the original 24h cadence even if nobody checked for several days.
    const periods = Math.floor((now - current.expiresAt) / DAY) + 1
    const expiresAt = rotate ? now + DAY : current.expiresAt + periods * DAY
    const code = randomToken()
    db.prepare('UPDATE communities SET invite_code = ?, invite_expires = ? WHERE id = ?')
      .bind(code, expiresAt, communityId)
      .run()
    return { code, expiresAt }
  })
}
