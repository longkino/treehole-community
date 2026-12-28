import { Button, InviteField, Form, Label, useRetrySeconds } from './controls'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, KeyRound, LockKeyhole } from 'lucide-react'
import '@fontsource-variable/noto-sans-sc'
import './style.css'
import { Hints } from './Hints'
import { Account } from './Account'
import { api, ApiError, guest, message, requestLimit, resetSession, type Profile } from './model'
import { ErrorText } from './ui'
import { Recovery } from './Recovery'

const CommunityApp = lazy(() => import('./CommunityApp'))
type Session = { profile: Profile; firstInvite?: boolean; offer?: string; entered?: number }
type EntryPanel = { mode: 'login' } | { mode: 'register'; code: string; creating: boolean }

function Entry({
  onLogin,
  notice,
  retry,
}: {
  onLogin: (s: Session) => void
  notice: string
  retry: () => void
}) {
  const [code, setCode] = useState('')
  const [panel, show] = useState<EntryPanel>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  // On some phones the keyboard shortens only the visual viewport.
  const [short, setShort] = useState(false)
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const fit = () => setShort(view.scale === 1 && view.width < 520 && view.height <= 430)
    fit()
    view.addEventListener('resize', fit)
    return () => view.removeEventListener('resize', fit)
  }, [])
  // Invitation checks share a budget, separate from member login.
  const limit = requestLimit('entry:verify')
  const wait = useRetrySeconds(limit.current)
  const restoreWait = useRetrySeconds(requestLimit('/api/me').current)
  async function verify(event: FormEvent) {
    event.preventDefault()
    if (busy || !code || limit.current) return
    setBusy(true)
    fail('')
    try {
      const { creating } = await api<{ creating: boolean }>('/api/invites/check', { code })
      show({ mode: 'register', code, creating })
      setCode('')
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) limit.current = Date.now() + (err.retryAfter || 60_000)
      fail(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className={short ? 'entry entry-short' : 'entry'}>
      <section className="entry-card">
        <div className="entry-art">
          <img src="/tree.webp" alt="" />
          <div className="entry-brand">
            <img src="/treehole.svg" alt="" />
            树洞
          </div>
        </div>
        <div className="entry-content">
          <h1>欢迎来到树洞</h1>
          <p id="invite-source">
            这里仅对受邀成员开放。<span>请向朋友索取 43 位邀请码。</span>
          </p>
          <Form className="stack" onSubmit={verify}>
            <Label className="entry-code">
              <KeyRound size={19} aria-hidden="true" />
              <InviteField
                aria-label="邀请码"
                aria-describedby="invite-source"
                placeholder="粘贴邀请码"
                value={code}
                disabled={busy}
                onChange={(e) => {
                  setCode(e.target.value.trim())
                  fail('')
                }}
              />
            </Label>
            <ErrorText value={error} />
            <Button className="button primary wide" disabled={busy || !code || wait > 0}>
              {wait ? wait + ' 秒后重试' : busy ? '正在验证…' : '验证邀请码'}
              <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </Form>
          <Button className="entry-login" disabled={busy} onClick={() => show({ mode: 'login' })}>
            已有账号，去登录
          </Button>
          {notice && (
            <p>
              <span role="status">{notice}</span>{' '}
              <Button type="button" disabled={busy || restoreWait > 0} onClick={retry} className="text-action">
                {restoreWait ? restoreWait + ' 秒后重新确认' : '重新确认登录状态'}
              </Button>
            </p>
          )}
        </div>
      </section>
      <span className="entry-hint">
        <LockKeyhole size={14} />
        加入后只需登录，换码不影响已有成员
      </span>
      {panel && (
        <Account
          mode={panel.mode}
          profile={guest}
          registration={panel.mode === 'register' ? panel : undefined}
          close={() => show(undefined)}
          done={(profile, _, firstInvite, offer) => onLogin({ profile, firstInvite, offer })}
        />
      )}
    </main>
  )
}
const loading = (
  <div className="entry" role="status">
    正在确认登录状态…
  </div>
)
const sessionSignal = 'treehole-session'
function App() {
  const [session, set] = useState<Session>()
  const [notice, hint] = useState('')
  const channel = useRef<BroadcastChannel | null>(null)
  const retry = useRef<() => void>(() => {})
  useEffect(() => {
    let generation = 0
    const expire = () => {
      generation++
      resetSession()
      set({ profile: guest })
      hint('登录已失效，请重新登录。')
    }
    async function reload(manual = false) {
      if (manual && requestLimit('/api/me').current) return
      const request = ++generation
      // Only the guest gate offers manual retries. Preserve its independent
      // deadlines until a new login or an external account change.
      if (!manual) resetSession()
      // Discard the previous account's private UI before reading a new
      // profile. A navigation prompt must never leave this tab stuck.
      set(undefined)
      hint('')
      try {
        const profile = await api<Profile>('/api/me')
        if (generation === request) set({ profile })
      } catch (error) {
        if (generation !== request) return
        if (error instanceof ApiError && error.status === 429) {
          requestLimit('/api/me').current = Date.now() + (error.retryAfter || 60_000)
          hint('确认登录状态过于频繁，请稍后再试。')
        } else hint('暂时无法连接服务器，请稍后再试。')
        set({ profile: guest })
      }
    }
    retry.current = () => reload(true)
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) reload()
    }
    let latest = ''
    const changed = (signal: unknown) => {
      if (typeof signal !== 'string' || !signal || signal === latest) return
      latest = signal
      if (signal.startsWith('out:')) expire()
      else reload()
    }
    const storage = (event: StorageEvent) => {
      if (event.key === sessionSignal) changed(event.newValue)
    }
    window.addEventListener('storage', storage)
    window.addEventListener('signed-out', expire)
    window.addEventListener('pageshow', restore)
    try {
      const bus = new BroadcastChannel(sessionSignal)
      channel.current = bus
      bus.onmessage = (e) => changed(e.data)
    } catch {
      // Storage events still work on browsers without BroadcastChannel.
    }
    reload()
    return () => {
      generation++
      window.removeEventListener('storage', storage)
      window.removeEventListener('signed-out', expire)
      window.removeEventListener('pageshow', restore)
      channel.current?.close()
    }
  }, [])
  function update(next: Session) {
    // A founder creating a different community should see their new invitation first.
    if (next.firstInvite && location.hash.startsWith('#play/'))
      history.replaceState(null, '', location.pathname + location.search)
    set(next)
    hint('')
    if (!next.profile.user) resetSession()
    announce(!!next.profile.user)
  }
  function announce(signedIn: boolean) {
    const signal = (signedIn ? 'in:' : 'out:') + Date.now()
    channel.current?.postMessage(signal)
    try {
      localStorage.setItem(sessionSignal, signal)
      localStorage.removeItem(sessionSignal)
    } catch {
      // A missed event cannot make requests valid under another login.
    }
  }
  if (!session) return loading
  if (!session.profile.user || !session.profile.communities.length)
    return <Entry onLogin={update} notice={notice} retry={() => retry.current()} />
  // Login is complete. This tab alone can confirm or discard the pending
  // invitation. A reload or an account change always drops it.
  if (session.offer)
    return (
      <main className="entry">
        <Account
          mode="join"
          offer={session.offer}
          profile={session.profile}
          close={() => set({ profile: session.profile })}
          done={(profile, community) => set({ profile, entered: community?.id })}
        />
      </main>
    )
  return (
    <Recovery>
      <Hints />
      <Suspense fallback={loading}>
        <CommunityApp
          initial={session.profile}
          entered={session.entered}
          firstInvite={!!session.firstInvite}
          onLogout={() => update({ profile: guest })}
          onSessionRenewed={() => announce(true)}
        />
      </Suspense>
    </Recovery>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
