import { sessionKey, sessionContext } from './accounts.js'
import { duplicateSeat } from './seats.js'
import * as party from '../src/games/party/logic.js'

const idleMs = 5 * 60_000
const renewalMs = 10_000
const scoreTimeoutMs = 5_000
const scoreBackoffMs = 30_000
const burst = 80

// The room roster contains only actual online members. Keep their in-game
// tokens up to date even when the board is waiting or has finished.
function refreshAvatar(state, { alias, avatar }) {
  const current = state.players.find((p) => p.alias === alias)
  if (current) current.avatar = avatar
  // A finishing pilot may have vacated their seat by the end of the animation.
  // Match by account alias, never by the seat another player may now occupy.
  const winner = state.champion ?? state.landing
  if (winner?.alias === alias) winner.avatar = avatar
}

export async function authorize(request, db, seats, ticket) {
  const url = new URL(request.url)
  const match = /^\/api\/communities\/(\d+)\/play\/([a-z]+)\/([1-9]|1[0-2])$/.exec(url.pathname)
  if (!match || match[2] !== 'party' || request.headers.get('origin') !== url.origin) return null
  const protocol = request.headers.get('Sec-WebSocket-Protocol')
  if (protocol !== null) {
    if (!/^treehole\.[\w-]{22}$/.test(protocol)) return null
    if (protocol !== 'treehole.' + (await sessionContext(request)))
      return { code: 4005, reason: '账号已切换，请刷新页面。' }
  }
  const [, id, game, num] = match
  const community = Number(id)
  if (!Number.isSafeInteger(community)) return null
  const token = await sessionKey(request)
  if (!token) return null
  return resolveSeat(db, seats, { community, game, room: Number(num), ticket, token })
}

// Request origin, route and protocol are immutable after the handshake.
// Both SQLite adapters execute the following single indexed read synchronously.
export function resolveSeat(db, seats, { community, game, room, ticket, token }) {
  if (!token || game !== 'party') return null
  // A handshake and every renewal need the current membership, avatar and
  // one game's best. Read them together, without loading the login name.
  const user = db
    .prepare(
      `
    SELECT u.id, u.avatar, m.alias, m.nickname, coalesce(a.best, 0) AS best
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN members m ON m.community_id = ? AND m.user_id = s.user_id
    LEFT JOIN arcade_scores a ON a.community_id = m.community_id AND a.alias = m.alias AND a.game = ?
    WHERE s.token_hash = ? AND s.expires_at > ?
  `,
    )
    .bind(community, game, token, Date.now())
    .first()
  if (!user) return null
  const key = [community, game, room].join('-')
  const seat = seats?.claim(user.id, key, ticket)
  if (seat?.code) return seat
  return {
    ...seat,
    key,
    community,
    game,
    room,
    best: user.best,
    player: { alias: user.alias, avatar: user.avatar, nickname: user.nickname },
  }
}

// Both runtimes use this exact simulation. Sockets never send identities, positions or scores.
export class Room {
  static async open(saveScore, info, onEmpty, report) {
    if (info.game !== 'party') throw new RangeError('未知游戏')
    return new Room(saveScore, info, party, onEmpty, report)
  }
  constructor(saveScore, { game, community, room }, logic, onEmpty, report) {
    this.saveScore = saveScore
    this.game = game
    this.community = community
    this.room = room
    this.report = report
    this.logic = logic
    this.state = logic.create()
    this.members = new Map()
    this.onEmpty = onEmpty
    this.frame = 0
  }
  async publish() {
    try {
      await this.report?.(this.community, this.game, this.room, this.members.size)
    } catch {
      // Membership and gameplay must continue even when the directory is unavailable.
    }
  }
  connect(socket, { player, best }, revalidate, release = () => {}) {
    const { alias } = player
    // A closing transport may wait for a peer acknowledgement for many seconds.
    // Release stale seats first so a quick return doesn't count as a second tab.
    const previousSize = this.members.size
    for (const client of this.members.values()) {
      if (client.socket.readyState !== 1) client.releaseForJoin()
    }
    if (previousSize && !this.members.size) {
      // The final stale transport was removed by this join, before its close
      // event. Keep the registered room and timer, but start an empty match.
      this.state = this.logic.create()
      this.started = this.dirty = false
    }
    if (this.members.has(alias)) {
      if (this.members.size !== previousSize) {
        this.publish()
        this.sync(true)
      }
      release()
      return socket.close(duplicateSeat.code, duplicateSeat.reason)
    }
    if (this.members.size >= 6) {
      release()
      return socket.close(4001, '房间已满，请换一个房间')
    }
    const now = Date.now()
    const client = {
      socket,
      player,
      best,
      saved: best,
      budget: burst,
      updated: now,
      last: now,
      input: now,
      ping: -Infinity,
      revalidate,
      release,
    }
    this.members.set(alias, client)
    this.logic.join(this.state, player)
    refreshAvatar(this.state, player)
    const cleanup = (deferRoster = false) => {
      if (this.members.get(alias) !== client) return
      clearTimeout(client.checking)
      client.checking = null
      this.save(client, true)
      this.members.delete(alias)
      release()
      this.logic.leave(this.state, alias)
      if (!deferRoster) this.afterLeave()
    }
    client.releaseForJoin = () => cleanup(true)
    client.disconnect = (code, reason, deferRoster = false) => {
      if (this.members.get(alias) !== client) return
      cleanup(deferRoster)
      if (socket.readyState === 1) socket.close(code, reason)
    }
    socket.addEventListener('close', () => cleanup())
    socket.addEventListener('error', () => cleanup())
    socket.addEventListener('message', (event) => {
      if (this.members.get(alias) !== client || socket.readyState !== 1) return
      const raw = event.data
      const now = Date.now()
      // 40 messages/s sustained, with room for touch bursts and network jitter.
      client.budget = Math.min(burst, client.budget + Math.max(0, now - client.updated) * 0.04) - 1
      client.updated = now
      if (typeof raw !== 'string' || raw.length > 1024 || client.budget < 0)
        return client.disconnect(4003, '操作太快，请重新加入')
      if (raw === 'ping') {
        // A rapid hide/show can land inside the ping cooldown. Resume delivery
        // even then, without forcing repeated snapshots of an unchanged board.
        if (client.hidden) {
          client.hidden = false
          if (client.skipped) {
            this.dirty = true
            this.wake()
          }
        }
        if (now - client.ping < 5000) return
        client.last = client.ping = now
        // Return one ordinary frame even for an idle board, as a liveness signal.
        client.prev = undefined
        this.dirty = true
        this.wake()
        return
      }
      let action
      try {
        action = JSON.parse(raw)
      } catch {
        return
      }
      // Visibility is transport state, never a game action or an idle-time renewal.
      if (action?.type === 'hidden') {
        if (!client.hidden) client.last = now
        client.hidden = true
        return
      }
      // The engine checks the authenticated actor, stage and step number.
      // Stale, duplicate or out-of-turn input must never keep a seat alive.
      if (!Number.isSafeInteger(action?.step) || action.step !== this.state.step) return
      // Catch up before judging a gesture if the event loop delayed the timer.
      // Only a regular frame flushes the scoreboard to the sockets.
      if (this.state.phase === 'mini' && this.miniAt !== undefined && now - this.miniAt >= 50) this.advance(now)
      if (!this.logic.input(this.state, alias, action)) return
      client.last = client.input = now
      this.started = true
      if (this.state.phase !== 'mini') this.dirty = true
      this.wake()
    })
    if (!this.timer) this.timer = setInterval(() => this.runFrame(), 50)
    this.publish()
    this.sync(true)
  }
  afterLeave() {
    this.publish()
    if (!this.members.size) {
      clearInterval(this.timer)
      this.timer = null
      this.sleepSince = undefined
      this.onEmpty()
    } else this.sync(true)
  }
  runFrame() {
    this.step(Date.now())
    // The lobby and final standings have no countdown to advance.
    // Skip only the 19 empty frames between normal one-second checks.
    if (this.frame % 20 || this.started || this.dirty || !this.timer) return
    clearInterval(this.timer)
    this.sleepSince = Date.now()
    this.timer = setInterval(() => {
      this.sleepSince = Date.now()
      this.frame += 19
      this.step()
      if (this.started || this.dirty) this.wake()
    }, 1000)
  }
  wake() {
    if (this.sleepSince === undefined) return
    // Resume at the next original frame boundary. Counting elapsed empty
    // frames keeps the one-second checks and the 30-second renewal in place.
    const elapsed = Math.max(0, Date.now() - this.sleepSince)
    // Do not replace a maintenance check that's already due or next in line.
    if (elapsed >= 950) return
    const skipped = Math.floor(elapsed / 50)
    this.frame += skipped
    this.sleepSince = undefined
    clearInterval(this.timer)
    this.timer = setTimeout(
      () => {
        if (!this.members.size) return
        this.timer = setInterval(() => this.runFrame(), 50)
        this.runFrame()
      },
      (skipped + 1) * 50 - elapsed,
    )
  }
  advance(now) {
    if (!this.started) return
    // Each Phaser client uses elapsed time. A delayed 50 ms callback must
    // not put the referee a frame behind every phone for the rest of a race.
    const timed = this.state.phase === 'mini' && now !== undefined && this.miniAt !== undefined
    const dt = timed ? Math.max(0, now - this.miniAt) / 1000 : 0.05
    if (this.logic.tick(this.state, dt)) this.dirty = true
    this.miniAt = this.state.phase === 'mini' ? (timed ? Math.max(this.miniAt, now) : now) : undefined
  }
  step(now) {
    this.frame++
    this.advance(now)
    if (this.frame % 20 === 0) {
      const now = Date.now()
      const previousSize = this.members.size
      for (const client of this.members.values()) {
        if (client.socket.readyState !== 1 || now - client.last > 70000) {
          client.disconnect(4004, '连接已超时', true)
          continue
        }
        if (now - client.input >= idleMs) {
          client.disconnect(4007, '连续 5 分钟没有操作，已释放席位。可尝试重新入座。', true)
          continue
        }
        this.save(client)
        if (this.frame % 600 === 0 && !client.checking) this.renew(client)
      }
      // Release each expired ticket immediately. Send just the final count and
      // roster for this check, even when a directory heartbeat is also due.
      if (this.members.size !== previousSize) this.afterLeave()
      else if (this.frame % 600 === 0 && this.members.size) this.publish()
    }
    if (this.dirty) this.sync()
    if (this.state.phase === 'done' || this.state.phase === 'ready') this.started = false
  }
  renew(client) {
    const deadline = Date.now() + renewalMs
    const unavailable = { code: 4006, reason: '连接暂不可用' }
    const finish = (seat) => {
      clearTimeout(client.checking)
      client.checking = null
      // The store can finish claiming the original ticket after a timeout or
      // normal close. Release only that ticket, even if the response was lost.
      if (this.members.get(client.player.alias) !== client) return client.release()
      if (Date.now() >= deadline) seat = unavailable
      if (seat?.code) return client.disconnect(seat.code, seat.reason)
      if (seat?.player?.alias !== client.player.alias) return client.disconnect(4005, '登录已失效，请重新登录')
      const { avatar, nickname } = seat.player
      if (typeof nickname === 'string' && nickname && nickname !== client.player.nickname) {
        client.player = { ...client.player, nickname }
        this.rosterChanged = this.dirty = true
      }
      if (avatar !== client.player.avatar && Number.isInteger(avatar) && avatar >= 0 && avatar < 12) {
        client.player = { ...client.player, avatar }
        refreshAvatar(this.state, client.player)
        this.rosterChanged = this.dirty = true
      }
      if (seat.best > client.best) this.dirty = true
      if (this.dirty) this.wake()
      client.best = Math.max(client.best, seat.best)
      client.saved = Math.max(client.saved, seat.best)
    }
    const fail = () => finish(unavailable)
    client.checking = setTimeout(fail, renewalMs)
    try {
      Promise.resolve(client.revalidate()).then(finish, fail)
    } catch {
      fail()
    }
  }
  save(client, leaving = false) {
    if (leaving) client.leaving = true
    client.best = Math.max(client.best, this.logic.score(this.state, client.player.alias))
    client.pending = client.best
    if (client.best <= client.saved || client.writing) return
    if (!leaving && Date.now() < client.retryAt) return
    this.flush(client)
  }
  async flush(client) {
    // Coalesce newer highs while a write is pending, including the final leave.
    // The database only writes higher scores, so retrying once is safe.
    client.writing = true
    let failed = false
    while (client.saved < client.pending) {
      const score = client.pending
      const final = client.leaving
      let timer
      try {
        const writing = this.saveScore(this.community, client.player.alias, this.game, score)
        const ack = Promise.resolve(writing).then(() => {
          // A late success only confirms this seat's own attempted high.
          client.saved = Math.max(client.saved, score)
          if (client.saved >= client.pending) client.retryAt = 0
        })
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('保存成绩超时')), scoreTimeoutMs)
        })
        await Promise.race([ack, timeout])
        failed = false
      } catch (error) {
        if (client.saved >= client.pending) break
        // A retry for an earlier high can still be pending at disconnect.
        // Give a newer final score its own attempt and one quick retry.
        if (client.leaving && !final) {
          failed = score === client.pending
          continue
        }
        if (failed) {
          client.retryAt = Date.now() + scoreBackoffMs
          if (!this.scoreWarningAt || Date.now() >= this.scoreWarningAt) {
            console.error('Could not persist score', error)
            this.scoreWarningAt = client.retryAt
          }
          break
        }
        failed = true
      } finally {
        clearTimeout(timer)
      }
    }
    client.writing = false
  }
  sync(roster = this.rosterChanged) {
    if (!this.members.size) return
    this.rosterChanged = this.dirty = false
    const members = [...this.members.values()]
    const players = members.map((m) => m.player)
    // Only mini games include private input acknowledgements.
    const mini = this.state.phase === 'mini'
    const serialize = (alias) => {
      const state = this.logic.snapshot(this.state, alias)
      // A ping, slow socket or private acknowledgement must not wake every phone
      // just because a fraction of the current countdown second has passed.
      // Keep the precise time on the wire for animation and input deadlines.
      const key = JSON.stringify({
        state: { ...state, time: mini ? Math.ceil(state.time * 4) : Math.ceil(state.time) },
        players,
      })
      let body
      return { key, encode: () => (body ??= JSON.stringify({ state, players }).slice(1)) }
    }
    let shared
    for (const client of members) {
      const { socket, player } = client
      client.best = Math.max(client.best, this.logic.score(this.state, player.alias))
      // Keep scoring hidden seats, but avoid building intermediate frames just
      // for them. Initial, roster, result and ping frames still go through.
      if (client.hidden && !roster && client.prev !== undefined && this.state.phase !== 'done') {
        client.skipped = true
        continue
      }
      client.skipped = false
      if (socket.readyState !== 1 || socket.bufferedAmount > 65536) {
        this.dirty = true
        this.wake()
        continue
      }
      const packet = mini ? serialize(player.alias) : (shared ??= serialize())
      if (client.prev !== packet.key || client.lastBest !== client.best) {
        try {
          socket.send('{"best":' + client.best + ',' + packet.encode())
        } catch {
          // Finish delivering this frame to the other players before removing a seat.
          queueMicrotask(() => client.disconnect(4006, '连接暂不可用'))
          continue
        }
        client.prev = packet.key
        client.lastBest = client.best
      }
    }
  }
}
