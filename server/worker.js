import { DurableObject } from 'cloudflare:workers'
import { protect } from './edge.js'
import { checkSeats, groupRoomTraffic, groupScores, saveBests } from './room-batches.js'
import { GameSeats } from './seats.js'
import api from './api.js'
import { Room, authorize, resolveSeat } from './room.js'
import { isLive, liveChannel, subscription } from './live.js'
import { sessionKey } from './accounts.js'
import { Lobby } from './lobby.js'
import { recordBest } from './records.js'
import { openCloudDatabase } from './cloud-db.js'

function store(env) {
  return env.STORE.getByName('treehole')
}

function upgraded(request, client) {
  const protocol = request.headers.get('Sec-WebSocket-Protocol')
  const headers = protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined
  return new Response(null, { status: 101, headers, webSocket: client })
}

export default {
  async fetch(request, env) {
    const early = await protect(request, env)
    if (early) return early
    const db = store(env)
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || isLive(new URL(request.url).pathname))
      return db.fetch(request)
    const info = await db.seat(
      request.url,
      request.headers.get('cookie'),
      request.headers.get('origin'),
      undefined,
      request.headers.get('Sec-WebSocket-Protocol'),
    )
    if (!info) return new Response('Forbidden', { status: 403 })
    if (info.code) {
      // An HTTP error hides the reason behind a generic 1006 in browsers.
      // Give the user a manual close reason without starting a GameRoom DO.
      const [client, server] = Object.values(new WebSocketPair())
      server.accept()
      server.close(info.code, info.reason)
      return upgraded(request, client)
    }
    const headers = new Headers(request.headers)
    // Never accept player identities or scores supplied by a browser.
    headers.set('x-treehole-seat', JSON.stringify(info))
    try {
      const response = await env.ROOMS.getByName(info.key).fetch(new Request(request, { headers }))
      if (response.status !== 101) await db.releaseSeat(info.ticket)
      return response
    } catch (error) {
      await store(env)
        .releaseSeat(info.ticket)
        .catch(() => {})
      throw error
    }
  },
}

// Only the application and its game rooms can invoke these RPC methods.
export class CommunityStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.db = openCloudDatabase(ctx.storage, env.INITIAL_POST_ADMIN)
    this.lobby = new Lobby()
    this.seats = new GameSeats()
    this.live = liveChannel(
      this.db,
      (tag) => ctx.getWebSockets(tag),
      (ws) => ws.deserializeAttachment(),
    )
  }
  async fetch(request) {
    if (isLive(new URL(request.url).pathname)) {
      const sub = await subscription(request, this.db)
      if (!sub) return new Response('Forbidden', { status: 403 })
      const [client, server] = Object.values(new WebSocketPair())
      const accepted = this.live.attach(server, sub, (ws, tags, attachment) => {
        this.ctx.acceptWebSocket(ws, tags)
        ws.serializeAttachment(attachment)
      })
      if (!accepted) return new Response('Too many connections', { status: 429 })
      return upgraded(request, client)
    }
    return api.fetch(request, {
      DB: this.db,
      CREATION_INVITES: this.env.CREATION_INVITES,
      LOBBY: this.lobby,
      LIVE: this.live,
    })
  }
  webSocketMessage(ws) {
    ws.close(1008)
  }
  webSocketClose(ws, code) {
    if (ws.readyState < 2) ws.close(code === 1000 ? code : 1001)
  }
  webSocketError(ws) {
    ws.close(1011)
  }
  updateRoom(community, game, room, count) {
    this.lobby.update(community, game, room, count)
  }
  seat(url, cookie, origin, ticket, protocol) {
    if (!origin || !cookie) return null
    const headers = new Headers({ cookie, origin })
    if (protocol !== undefined && protocol !== null) headers.set('Sec-WebSocket-Protocol', protocol)
    return authorize(new Request(url, { headers }), this.db, this.seats, ticket)
  }
  renewSeats(entries, refreshUntil = 0) {
    const seats = checkSeats(entries, (entry) => resolveSeat(this.db, this.seats, entry))
    if (refreshUntil > Date.now()) {
      try {
        const { community, game, room } = entries[0]
        this.updateRoom(community, game, room, entries.length)
      } catch {
        // The next heartbeat can repair the directory. Preserve valid seats.
      }
    }
    return seats
  }
  releaseSeat(ticket, report) {
    this.seats.release(ticket)
    if (report?.deadline > Date.now()) {
      this.lobby.update(...report.args)
      return true
    }
  }
  saveScore(community, alias, game, score) {
    return recordBest(this.db, community, alias, game, score)
  }
  saveScores(entries) {
    return saveBests(entries, (...args) => this.saveScore(...args))
  }
}

// Directory updates are in memory. Only session checks and new highs access SQLite.
export class GameRoom extends DurableObject {
  traffic = groupRoomTraffic(
    (...args) => store(this.env).updateRoom(...args),
    (entries, deadline) => store(this.env).renewSeats(entries, deadline),
    (ticket, report) => store(this.env).releaseSeat(ticket, report),
  )
  save = groupScores((entries) => {
    const recorded = store(this.env).saveScores(entries)
    this.ctx.waitUntil(recorded.catch(() => {}))
    return recorded
  })

  async fetch(request) {
    const info = JSON.parse(request.headers.get('x-treehole-seat'))
    if (!info) return new Response('Forbidden', { status: 403 })
    // Retain only the session lookup key. Never hold the entire Cookie header
    // or send it back to the store every 30 seconds.
    const token = await sessionKey(request)
    if (!token) return new Response('Forbidden', { status: 403 })
    const { community, game, room: number, ticket } = info
    const renewal = { community, game, room: number, ticket, token }
    const [client, server] = Object.values(new WebSocketPair())
    this.room ??= Room.open(
      this.save,
      info,
      () => {
        this.room = null
      },
      (...args) => this.ctx.waitUntil(this.traffic.publish(...args)),
    )
    const room = await this.room
    server.accept()
    room.connect(
      server,
      info,
      () => this.traffic.renew(renewal),
      () => this.ctx.waitUntil(this.traffic.release(renewal).catch(() => {})),
    )
    return upgraded(request, client)
  }
}
