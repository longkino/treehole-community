// Runs before the first Durable Object lookup. These checks reduce downstream
// work. They cannot undo the initial Worker invocation or replace zone rules.
import { CREATION_DISABLED } from '../src/invite.js'
import { isLive } from './live.js'
import { sessionKey } from './accounts.js'
import { games } from '../src/games/catalog.js'

const ids = new Set(games.map(({ id }) => id))
const room = /^\/api\/communities\/[1-9]\d{0,15}\/play\/([a-z]+)\/([1-9]|1[0-2])$/
const community = /^\/api\/communities\/[1-9]\d{0,15}\/(.+)$/
const routes = {
  GET: /^(?:posts(?:\/[1-9]\d{0,15})?|notifications|scores|rooms|invite)$/,
  POST: /^(?:posts(?:\/[1-9]\d{0,15}\/(?:comments(?:\/[1-9]\d{0,15}\/emoji)?|like|save|emoji))?|notifications\/read|nickname|invite)$/,
  DELETE: /^posts\/[1-9]\d{0,15}(?:\/comments\/[1-9]\d{0,15})?$/,
}
const guestPosts = new Set(['/api/invites/check', '/api/login', '/api/register'])
const signedPosts = new Set([
  '/api/communities',
  '/api/communities/join',
  '/api/avatar',
  '/api/password',
  '/api/logout',
])
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
function deny(status, error) {
  return Response.json(
    { error },
    { status, headers: status === 429 ? { ...headers, 'Retry-After': '60' } : headers },
  )
}
function busy() {
  return deny(429, '操作太快了，请稍后再试')
}
async function allow(binding, key) {
  // Do not send unbounded traffic to the store when a binding is missing or fails.
  try {
    return (await binding.limit({ key })).success === true
  } catch {
    return false
  }
}

export async function protect(request, env) {
  const { method, headers: h } = request
  const url = new URL(request.url)
  const { pathname, origin, search } = url
  const upgrade = h.get('upgrade')
  const socket = upgrade?.toLowerCase() === 'websocket'
  const from = h.get('origin')
  const site = h.get('sec-fetch-site')
  if (request.url.length > 4096) return deny(414, '地址过长')
  if (!Object.hasOwn(routes, method)) return deny(405, '操作不支持')
  if ((from && from !== origin) || (site && site !== 'same-origin' && site !== 'none'))
    return deny(403, '请从树洞页面内操作')
  const me = method === 'GET' && pathname === '/api/me'
  const guest = method === 'POST' && guestPosts.has(pathname)
  const action = community.exec(pathname)?.[1]
  if (upgrade) {
    const game = room.exec(pathname)?.[1]
    if (!socket || method !== 'GET' || from !== origin || search || (!ids.has(game) && !isLive(pathname)))
      return deny(403, '无法进入房间')
  } else if (
    !me &&
    !guest &&
    !(method === 'POST' && signedPosts.has(pathname)) &&
    !routes[method].test(action ?? '')
  ) {
    return deny(404, '地址不存在')
  }
  if (method !== 'GET') {
    if (h.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return deny(415, '仅支持文字，不接受文件上传')
    const size = Number(h.get('content-length'))
    if (!Number.isSafeInteger(size) || size < 0 || size > 32768) return deny(413, '内容过长')
    if (!request.body) return deny(400, '缺少请求内容')
  }
  const address = h.get('cf-connecting-ip') || 'unknown'
  if (guest) {
    const group = pathname === '/api/invites/check' ? 'check' : 'account'
    // Do not let registration retries use every login slot. Test the source
    // first so a single network cannot fill the shared registration bucket.
    if (
      pathname === '/api/register' &&
      (!(await allow(env.SIGNUP_RATE, 'signup:' + address)) || !(await allow(env.SIGNUP_BURST, 'signup:all')))
    )
      return busy()
    if (
      !(await allow(env.ACCESS_RATE, group + ':' + address)) ||
      !(await allow(env.BURST_RATE, group + ':all'))
    )
      return busy()
    return null
  }
  if (!/(?:^|;\s*)treehole=[\w-]{43}(?:;|$)/.test(h.get('cookie') || '')) {
    if (me) return Response.json({ user: null, communities: [] }, { headers })
    if (pathname === '/api/logout') return Response.json({ ok: true }, { headers })
    return deny(socket ? 403 : 401, '请先登录')
  }
  // Reject obsolete create requests from old clients before opening the store.
  if (pathname === '/api/communities') return deny(403, CREATION_DISABLED)
  if (pathname === '/api/password') {
    if (!h.get('X-Treehole-Context')) return deny(403, '请刷新页面后再修改密码')
    if (
      !(await allow(env.ACCESS_RATE, 'password:' + address)) ||
      !(await allow(env.BURST_RATE, 'password:all'))
    )
      return busy()
  }
  if (!(await allow(env.NETWORK_RATE, 'client:' + address))) return busy()
  const key = await sessionKey(request)
  if (socket) {
    const feed = isLive(pathname)
    if (
      !(await allow(env.ACCESS_RATE, (feed ? 'live:' : 'socket:') + key)) ||
      !(await allow(env.SESSION_RATE, (feed ? 'live-ip:' : 'rooms:') + address))
    )
      return busy()
  } else if (!(await allow(env.SESSION_RATE, 'api:' + key))) return busy()
  if (method === 'GET' && action === 'posts' && search) {
    // Literal substring searches and deep offsets may visit the entire feed.
    // Reuse the existing limits with independent keys. A change in keyword,
    // page, or community must not start another quota.
    const params = url.searchParams
    const filtered = params.get('category') || ['mine', 'saved'].includes(params.get('filter'))
    const expensive =
      params.get('q')?.trim() ||
      Number(params.get('offset')) > 1000 ||
      (params.get('sort') === 'hot' && filtered)
    if (
      expensive &&
      (!(await allow(env.ACCESS_RATE, 'feed:' + key)) || !(await allow(env.SESSION_RATE, 'feeds:' + address)))
    )
      return busy()
  }
  return null
}
