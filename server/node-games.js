import { WebSocketServer } from 'ws'
import { recordBest } from './records.js'
import { Room, authorize } from './room.js'
import { isLive, subscription } from './live.js'
import { GameSeats } from './seats.js'

export function attachGames(server, env) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048 })
  // HTTP shutdown can precede the final WebSocket close handlers. Keep SQLite
  // alive until those handlers have recorded any new personal bests.
  server.once('close', () => sockets.close(() => env.DB.close()))
  const rooms = new Map()
  const seats = new GameSeats()
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const reject = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    try {
      if (!req.url.startsWith('/api/')) return reject()
      const request = new Request('http://' + req.headers.host + req.url, { headers: req.headers })
      if (isLive(new URL(request.url).pathname)) {
        const sub = await subscription(request, env.DB)
        if (!sub || socket.destroyed) return reject()
        return sockets.handleUpgrade(req, socket, head, (ws) => {
          ws.on('error', () => ws.terminate())
          env.LIVE.connect(ws, sub)
        })
      }
      const info = await authorize(request, env.DB, seats)
      if (!info) return reject()
      const release = () => seats.release(info.ticket)
      if (socket.destroyed) return release()
      socket.once('close', release)
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.on('error', () => ws.terminate())
        if (info.code) return ws.close(info.code, info.reason)
        if (!rooms.has(info.key)) {
          rooms.set(
            info.key,
            Room.open(
              recordBest.bind(null, env.DB),
              info,
              () => rooms.delete(info.key),
              env.LOBBY.update.bind(env.LOBBY),
            ),
          )
        }
        const opening = rooms.get(info.key)
        opening
          .then((room) => {
            if (ws.readyState === 1)
              room.connect(ws, info, () => authorize(request, env.DB, seats, info.ticket), release)
            else
              queueMicrotask(() => {
                if (!room.members.size && rooms.get(info.key) === opening) rooms.delete(info.key)
              })
          })
          .catch((error) => {
            release()
            if (rooms.get(info.key) === opening) rooms.delete(info.key)
            console.error(error)
            ws.close(1011)
          })
      })
    } catch {
      reject()
    }
  })
}
