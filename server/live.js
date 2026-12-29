import { sessionContext, sessionKey } from './accounts.js'

const live = /^\/api\/communities\/([1-9]\d{0,15})\/live$/
export const isLive = (pathname) => live.test(pathname)

// Validate the immutable browser context before accepting a read-only socket.
// No account, session or post contents travel in the event payload.
export async function subscription(request, db) {
  const { pathname, origin, search } = new URL(request.url)
  const community = Number(live.exec(pathname)?.[1])
  if (
    !Number.isSafeInteger(community) ||
    search ||
    request.method !== 'GET' ||
    request.headers.get('origin') !== origin ||
    request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
  )
    return
  const [key, context] = await Promise.all([sessionKey(request), sessionContext(request)])
  if (!key || !context || request.headers.get('sec-websocket-protocol') !== 'treehole.' + context) return
  const row = db
    .prepare(
      'SELECT s.user_id AS user, s.expires_at AS expires FROM sessions s JOIN members m ON m.user_id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND m.community_id = ?',
    )
    .bind(key, Date.now(), community)
    .first()
  if (row) return { ...row, community, key }
}

export function feedHeads(db, community) {
  // An indexed head for every category closes the gap between the initial
  // feed read and subscription, including after a network interruption.
  const heads = {}
  for (const category of ['日常', '吐槽', '心事', '提问', '分享']) {
    const row = db
      .prepare(
        'SELECT id FROM posts WHERE community_id = ? AND category = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      )
      .bind(community, category)
      .first()
    if (row) heads[category] = row.id
  }
  return heads
}

// Both adapters expose the same tagged connections. The Worker restores
// tags and attachments from the hibernation API after an idle period.
export function liveChannel(db, tagged, attachment) {
  function send(socket, data) {
    try {
      if (socket.readyState === 1) socket.send(data)
    } catch {
      // A disconnected recipient cannot change a committed write's result.
    }
  }
  return {
    attach(socket, sub, accept) {
      const tags = ['community:' + sub.community, 'session:' + sub.key, 'user:' + sub.user]
      if (tagged(tags[1]).length >= 6) return false
      accept(socket, tags, { expires: sub.expires, user: sub.user })
      send(socket, JSON.stringify({ type: 'heads', heads: feedHeads(db, sub.community) }))
      return true
    },
    revoke(tag) {
      for (const ws of tagged(tag)) if (ws.readyState === 1) ws.close(4005, '登录已失效')
    },
    publish(community, user, event) {
      const message = JSON.stringify(event)
      for (const ws of tagged('community:' + community)) {
        if (ws.readyState !== 1) continue
        const sub = attachment(ws)
        if (!sub || sub.expires <= Date.now()) ws.close(4005, '登录已失效')
        else if (event.type === 'post' || user !== sub.user) send(ws, message)
      }
    },
  }
}

export function nodeChannel(db) {
  const clients = new Map()
  const channel = liveChannel(
    db,
    (tag) => [...clients.keys()].filter((ws) => clients.get(ws).tags.includes(tag)),
    (ws) => clients.get(ws).attachment,
  )
  return {
    ...channel,
    connect(ws, sub) {
      const accepted = channel.attach(ws, sub, (socket, tags, attachment) => {
        clients.set(socket, { tags, attachment })
        socket.once('close', () => clients.delete(socket))
        socket.once('message', () => socket.close(1008))
      })
      if (!accepted) ws.close(4008)
    },
  }
}
