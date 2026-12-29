import { CREATION_DISABLED } from '../src/invite.js'
import {
  authenticate,
  changeAvatar,
  changeNickname,
  changePassword,
  checkInvite,
  currentUser,
  communityInvite,
  joinCommunity,
  logout,
  profile,
  sessionContext,
  sessionKey,
  throttle,
} from './accounts.js'
import { check, HttpError, only, readBody } from './http.js'
import { feedHeads } from './live.js'
import { handlePosts } from './posts.js'
import { getScores } from './records.js'
import { markRead, notificationBadge, notifications } from './notifications.js'

async function route(request, { DB: db, CREATION_INVITES, LOBBY, LIVE }, headers) {
  const { method } = request
  const { pathname, searchParams } = new URL(request.url)
  check(['GET', 'POST', 'DELETE'].includes(method), 405, '操作不支持')
  const context = request.headers.get('X-Treehole-Context')
  // Check before any mutation, including logout and invitation rotation.
  if (context !== null) check(context === (await sessionContext(request)), 401, '登录状态已更换，请刷新页面')
  const body = method === 'GET' ? null : await readBody(request)
  if (method === 'DELETE') only(body)
  if (method === 'POST') {
    if (pathname === '/api/invites/check') return checkInvite(db, request, body, CREATION_INVITES)
    if (pathname === '/api/login' || pathname === '/api/register') {
      return authenticate(db, request, headers, body, pathname === '/api/register', CREATION_INVITES)
    }
    if (pathname === '/api/logout') {
      only(body)
      const result = await logout(db, request, headers)
      if (LIVE) LIVE.revoke('session:' + (await sessionKey(request)))
      return result
    }
  }

  const user = await currentUser(db, request)
  if (method === 'GET' && pathname === '/api/me') {
    if (user) headers.set('X-Treehole-Context', context ?? (await sessionContext(request)))
    return profile(db, user)
  }
  check(user, 401, '请先登录')
  if (pathname === '/api/communities' && method === 'POST') throw new HttpError(403, CREATION_DISABLED)
  if (method === 'POST' && pathname === '/api/password') {
    check(context, 403, '请刷新页面后再修改密码')
    const result = await changePassword(db, request, headers, user.id, body)
    LIVE?.revoke('user:' + user.id)
    return result
  }
  if (method !== 'GET') await throttle(db, 'write:' + user.id, 90)

  if (method === 'POST') {
    if (pathname === '/api/avatar') return changeAvatar(db, user, body)
    if (pathname === '/api/communities/join') return joinCommunity(db, user, body)
  }

  const match = /^\/api\/communities\/(\d+)\/(.+)$/.exec(pathname)
  check(match && Number.isSafeInteger(Number(match[1])), 404, '地址不存在')
  const communityId = Number(match[1])
  const path = match[2]
  if (path === 'invite' && method !== 'DELETE') {
    if (body) only(body)
    return communityInvite(db, user, communityId, method === 'POST')
  }

  const membership = await db
    .prepare('SELECT alias, nickname FROM members WHERE community_id = ? AND user_id = ?')
    .bind(communityId, user.id)
    .first()
  check(membership, 403, '你还没有加入这个社区')
  if (path === 'nickname' && method === 'POST') return changeNickname(db, user.id, communityId, body)
  if (path === 'rooms' && method === 'GET') return { rooms: LOBBY?.list(communityId) ?? [] }
  if (path === 'notifications' && method === 'GET') {
    const modes = [...searchParams.getAll('badge'), ...searchParams.getAll('unread')]
    check(!modes.length || (modes.length === 1 && modes[0] === '1'), 400, '通知筛选参数无效')
    if (searchParams.has('badge')) {
      const badge = await notificationBadge(db, communityId, user.id)
      return searchParams.get('heads') === '1' ? { ...badge, heads: feedHeads(db, communityId) } : badge
    }
    return notifications(db, communityId, user.id, searchParams.has('unread'))
  }
  if (path === 'notifications/read' && method === 'POST') return markRead(db, communityId, user.id, body)
  if (path === 'scores' && method === 'GET') return getScores(db, communityId, membership.alias)
  return handlePosts({
    db,
    method,
    user,
    membership,
    communityId,
    path,
    params: searchParams,
    body,
    live: LIVE,
  })
}

export default {
  async fetch(request, env) {
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    try {
      const result = await route(request, env, headers)
      return Response.json(result, { headers })
    } catch (error) {
      // Never echo a database error, login field or session value to a client.
      if (error instanceof HttpError) {
        if (error.status === 429) headers.set('Retry-After', '60')
        return Response.json({ error: error.message }, { status: error.status, headers })
      }
      console.error('Unhandled API error', error.name, error.code ?? '', error.message)
      return Response.json({ error: '服务暂时不可用，请稍后再试' }, { status: 500, headers })
    }
  },
}
