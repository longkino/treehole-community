import type { games } from './games/catalog.js'
export const categories = ['日常', '吐槽', '心事', '提问', '分享'] as const
export type Category = (typeof categories)[number]
export type Member = { avatar: number; alias: number; nickname?: string; isAdmin?: boolean }
export type Community = {
  id: number
  name: string
  memberCount: number
  isOwner: boolean
  alias: number
  nickname: string
}
export type Profile = {
  user: { username: string; avatar: number; isAdmin?: boolean } | null
  communities: Community[]
}
export type EmojiReaction = { emoji: string; count: number; mine: boolean }
export type Reply = Member & {
  id: number
  content: string
  createdAt: number
  mine: boolean
  emojis?: EmojiReaction[]
}
export type Post = Reply & {
  category: Category
  likes: number
  liked: boolean
  saved: boolean
  commentCount: number
}
export type Feed = { posts: Post[]; hasMore: boolean; total: number }
export type Thread = {
  post: Post
  comments: Reply[]
  firstComment: number | null
  lastComment: number
  emojiVersion?: number
  unchanged: boolean
  targetComment?: number | null
}
export type View = 'home' | 'saved' | 'mine' | 'games'
export type GameId = (typeof games)[number]['id']

export type Panel =
  'avatar' | 'password' | 'nickname' | 'invite' | 'join' | 'write' | 'detail' | 'rules' | GameId
export const guest: Profile = { user: null, communities: [] }
export const communityPath = (id: number) => '/api/communities/' + id
export const message = (e: unknown) => (e instanceof Error ? e.message : '出了点小问题，请稍后重试')
export class ApiError extends Error {
  readonly retryAfter: number
  readonly status: number
  constructor(text: string, response: Response) {
    super(text)
    this.status = response.status
    const wait = response.headers.get('Retry-After') || ''
    const ms = /^\d+$/.test(wait) ? Number(wait) * 1000 : Date.parse(wait) - Date.now()
    this.retryAfter = Number.isFinite(ms) ? Math.max(0, ms) : 0
  }
}
export const rateLimited = (error: unknown) => error instanceof ApiError && error.status === 429
// Kept in memory and pinned to the page which received the authenticated
// profile. Never send the login cookie, username or global user id in JS.
const contextHeader = 'X-Treehole-Context'
function session(context = '') {
  return {
    context,
    renewal: undefined as Promise<void> | undefined,
    deadlines: new Map<string, number>(),
    threads: new Map<string, Promise<Thread>>(),
  }
}
let tab = session()
export function resetSession() {
  tab = session()
}
// Keep only a deadline per limited path in this login. Old requests hold
// their original map and cannot carry a cooldown across an account change.
export function requestLimit(path: string) {
  const { deadlines } = tab
  return {
    get current() {
      const deadline = deadlines.get(path) ?? 0
      return deadline > Date.now() ? deadline : 0
    },
    set current(until: number) {
      const now = Date.now()
      for (const [key, deadline] of deadlines) if (deadline <= now) deadlines.delete(key)
      if (until > now) deadlines.set(path, Math.max(until, deadlines.get(path) ?? 0))
    },
  }
}
export function roomProtocol() {
  return tab.context ? 'treehole.' + tab.context : undefined
}
export async function api<T>(path: string, body?: object, method?: string): Promise<T> {
  if (path !== '/api/password') return send<T>(path, body, method)
  const current = tab
  if (current.renewal) throw new Error('密码正在更新')
  const operation = send<T>(path, body, method)
  // A poll with the previous cookie may get a 401 before the new cookie arrives.
  current.renewal = operation.then(
    () => {},
    () => {},
  )
  try {
    return await operation
  } finally {
    current.renewal = undefined
  }
}
async function send<T>(path: string, body?: object, method?: string): Promise<T> {
  const current = tab
  // A reopened dialog may share an outstanding GET. Neither a request
  // started before a write nor one racing it may supply a post-write view.
  function invalidateThreadReads() {
    if (!body || !current.threads.size) return
    if (path === '/api/avatar') return current.threads.clear()
    for (const key of current.threads.keys()) {
      const thread = key.split('?')[0]
      if (path === thread || path.startsWith(thread + '/')) current.threads.delete(key)
    }
  }
  invalidateThreadReads()
  const headers = new Headers()
  if (current.context) headers.set(contextHeader, current.context)
  if (body) headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(
      path,
      body
        ? {
            method: method || 'POST',
            headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout?.(25000),
          }
        : { headers, signal: AbortSignal.timeout?.(15000) },
    )
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError')
      throw new Error(body ? '等待超时，请确认是否已保存后再试。' : '响应超时，请重试')
    throw new Error('网络连接失败，请稍后重试')
  } finally {
    invalidateThreadReads()
  }
  const data = await res.json().catch(() => null)
  if (res.status === 401 && path !== '/api/password' && current.renewal) await current.renewal
  if (current !== tab) throw new Error('登录状态已更换')
  if (!res.ok || !data) {
    if (res.status === 401 && !path.endsWith('/login')) window.dispatchEvent(new Event('signed-out'))
    throw new ApiError(data?.error || '服务暂时不可用，请稍后重试', res)
  }
  if (path === '/api/password') {
    const context = res.headers.get(contextHeader)
    if (!data.ok || !context || context === current.context)
      throw new Error('未能确认密码修改结果，请刷新后再试。')
    tab = session(context)
  } else if (path === '/api/me' || path === '/api/login' || path === '/api/register') {
    const context = res.headers.get(contextHeader)
    if (data.user && !context) throw new Error('请刷新页面后再登录')
    if (context !== (tab.context || null)) tab = session(context ?? '')
  }
  return data
}

// The same thread can be opened through the feed or a notification. All
// cursors for that thread share a read deadline in this login only.
export async function readThread(url: string, query = '') {
  const limit = requestLimit(url)
  const wait = Math.ceil((limit.current - Date.now()) / 1000)
  if (wait > 0) throw new Error(wait + ' 秒后可再次查看评论')
  const { threads } = tab
  const key = url + query
  const existing = threads.get(key)
  if (existing) return existing
  const read = api<Thread>(key)
  threads.set(key, read)
  try {
    return await read
  } catch (error) {
    if (error instanceof ApiError && error.status === 429)
      limit.current = Date.now() + (error.retryAfter || 60_000)
    throw error
  } finally {
    if (threads.get(key) === read) threads.delete(key)
  }
}

export function relative(t: number) {
  const mins = Math.floor((Date.now() - t) / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return mins + ' 分钟前'
  if (mins < 1440) return Math.floor(mins / 60) + ' 小时前'
  if (mins < 2880) return '昨天'
  return new Date(t).toLocaleDateString('zh-CN')
}
