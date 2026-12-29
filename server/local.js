import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import api from './api.js'
import { attachGames } from './node-games.js'
import { nodeChannel } from './live.js'
import { Lobby } from './lobby.js'
import { openDatabase } from './sqlite.js'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.webmanifest': 'application/manifest+json',
}

async function staticFile(request, response, url) {
  if (!['GET', 'HEAD'].includes(request.method)) return response.writeHead(405).end()
  const path = decodeURIComponent(url.pathname)
  const file = resolve(dist, '.' + (extname(path) ? path : '/index.html'))
  if (!file.startsWith(dist) || file.includes('\0')) return response.writeHead(404).end()
  const data = await readFile(file)
  const hashedAsset = file.startsWith(dist + 'assets' + sep)
  response.writeHead(200, {
    'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
    'Cache-Control': hashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(request.method === 'HEAD' ? undefined : data)
}

export function createLocalServer(options = {}) {
  const expiresAt = Date.now() + 86_400_000
  const env = {
    DB: openDatabase(options.dbPath),
    LOBBY: new Lobby(),
    CREATION_INVITES: options.creationCodes
      ? options.creationCodes
          .map((code) => createHash('sha256').update(code).digest('base64url') + ':' + expiresAt)
          .join(',')
      : process.env.CREATION_INVITES,
  }
  env.LIVE = nodeChannel(env.DB)
  const server = createServer(async (req, res) => {
    try {
      const url = new URL('http://' + req.headers.host + req.url)
      if (!url.pathname.startsWith('/api/')) return await staticFile(req, res, url)
      const headers = new Headers(req.headers)
      headers.set('cf-connecting-ip', req.socket.remoteAddress || 'local')
      const request = new Request(url, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req),
        duplex: 'half',
      })
      const response = await api.fetch(request, env)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EISDIR') return res.writeHead(404).end()
      if (error instanceof URIError || error.code === 'ERR_INVALID_URL') return res.writeHead(400).end()
      console.error('Local server error', error.code ?? error.name)
      res.writeHead(500).end()
    }
  })
  attachGames(server, env)
  return server
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createLocalServer()
  const host = process.env.HOST || '127.0.0.1'
  server.listen(Number(process.env.PORT || 8787), host, () => {
    console.log(`树洞服务已启动 http://${host}:${server.address().port}`)
  })
}
