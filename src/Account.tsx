import { Button, FieldGroup, TextField, InviteField, Form, Label, useRetrySeconds } from './controls'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, Copy, Eye, EyeOff, KeyRound, RotateCw, ShieldAlert, UsersRound } from 'lucide-react'
import { api, ApiError, communityPath, message, requestLimit, type Community, type Profile } from './model'
import { Modal, AvatarChooser, ErrorText } from './ui'
import { INVALID_CODE, validCodeShape } from './invite.js'
import { passwordIssue, textIssue } from './fieldRules.js'
import './account-recovery.css'

type AccountPanel = 'register' | 'login' | 'join' | 'avatar'
type RegistrationRecovery = {
  choice: 'choose' | 'login' | 'retry'
  username: string
  community: string
}
type Props = {
  mode: AccountPanel
  profile: Profile
  registration?: { code: string; creating: boolean }
  offer?: string
  close: () => void
  done: (profile: Profile, community?: Community, invite?: boolean, offer?: string) => void
}
const titles = {
  register: '注册树洞账号',
  login: '登录树洞',
  join: '加入社区',
  avatar: '更换头像',
}
export function Account({ mode, profile, close, done, registration, offer }: Props) {
  const [stage, setStage] = useState<AccountPanel>(mode)
  const creating = !!registration?.creating
  const [avatar, setAvatar] = useState(profile.user?.avatar ?? 0)
  // Keep the registration draft in the mounted dialog only. Never carry
  // its password into the login form, even when the usernames match.
  const existing = !!registration && stage === 'login'
  const registrationName = useState('')
  const registrationPassword = useState('')
  const loginName = useState('')
  const loginPassword = useState('')
  const [username, setName] = existing ? loginName : registrationName
  const [password, setPassword] = existing ? loginPassword : registrationPassword
  const credentialNote = useId()
  const userField = useRef<HTMLInputElement>(null)
  const [community, setCommunity] = useState('')
  const [invite, setInvite] = useState(offer ?? '')
  const [replacing, replace] = useState(false)
  const replacement = useRef<HTMLInputElement>(null)
  function replaceCode() {
    replace(true)
    setInvite('')
    reveal(false)
    requestAnimationFrame(() => replacement.current?.focus())
  }
  const [show, reveal] = useState(false)
  const [busy, working] = useState(false)
  const [recovery, setRecovery] = useState<RegistrationRecovery>()
  const options = useRef<HTMLDivElement>(null)
  const sending = useRef(false)
  const [error, setError] = useState('')
  const deciding = recovery?.choice === 'choose'
  const tryLogin = recovery?.choice === 'login'
  const register = stage === 'register' && !tryLogin
  const auth = stage === 'register' || stage === 'login'
  // Reopening a dialog or editing the submitted value does not reset its
  // deadline. Never key a deadline by an invitation or a password.
  const endpoint = auth
    ? register
      ? '/api/register'
      : '/api/login'
    : stage === 'avatar'
      ? '/api/avatar'
      : '/api/communities/join'
  const limit = requestLimit(auth ? endpoint + ':' + username.normalize('NFC').trim() : endpoint)
  const wait = useRetrySeconds(limit.current)
  useEffect(() => {
    if (!recovery) return
    // Dismiss the soft keyboard and reveal both options on short screens.
    options.current?.focus({ preventScroll: true })
    options.current?.closest<HTMLElement>('.modal')?.scrollTo(0, 0)
  }, [recovery])
  function chooseRecovery(choice: 'login' | 'retry') {
    if (!recovery || sending.current || recovery.choice === choice) return
    reveal(false)
    setError('')
    setRecovery({ ...recovery, choice })
  }
  function switchAuth(next: 'login' | 'register') {
    if (stage === next || sending.current) return
    reveal(false)
    setError('')
    loginPassword[1]('')
    if (next === 'login') loginName[1](username)
    setStage(next)
    requestAnimationFrame(() => userField.current?.focus())
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (sending.current || deciding || limit.current) return
    sending.current = true
    working(true)
    setError('')
    try {
      if (auth) {
        const extra = {
          inviteCode: replacing ? invite : registration?.code,
          ...(creating ? { communityName: community } : {}),
        }
        const me = await api<Profile>(
          endpoint,
          register ? { username, password, avatar, ...extra } : { username, password },
        )
        if (existing) {
          const code = replacing ? invite : registration?.code
          return done(me, undefined, false, !creating && code && validCodeShape(code) ? code : undefined)
        }
        const first = me.communities[0]
        const founder = tryLogin
          ? recovery.username === me.user?.username && first?.name === recovery.community
          : register && first?.name === community.trim()
        done(me, first, creating && first?.isOwner && founder)
      } else if (stage === 'avatar') {
        done(await api<Profile>(endpoint, { avatar }))
      } else {
        const { community: c } = await api<{ community: Community }>(endpoint, { code: invite })
        done({ ...profile, communities: [...profile.communities.filter((x) => x.id !== c.id), c] }, c)
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        limit.current = Date.now() + (err.retryAfter || 60_000)
        reveal(false)
        setError(message(err))
      } else if (tryLogin && err instanceof ApiError && err.status === 401) {
        setError('没有登录成功。请核对用户名和密码，若注册未完成，可选择「继续注册」。')
      } else if (register && (!(err instanceof ApiError) || err.status >= 500 || err.status === 200)) {
        // A lost response can leave a valid account behind, including after a single-use grant.
        // Never repeat the registration or sign in automatically.
        setRecovery({
          choice: 'choose',
          username: username.normalize('NFC').trim(),
          community: community.trim(),
        })
        reveal(false)
      } else if (offer && message(err) === INVALID_CODE) {
        replaceCode()
        setError(INVALID_CODE)
      } else if (register && message(err) === INVALID_CODE) {
        replaceCode()
        const invalid = creating ? '创建码无效或已使用，请向管理员索取新的创建码。' : INVALID_CODE
        setError(recovery ? '如果上一次注册已完成，可以直接登录，无需新码。' : invalid)
      } else if (register && err instanceof ApiError && err.status === 409) {
        reveal(false)
        setError(message(err) + '。如果是你的账号，请选择上方的「登录已有账号」。')
      } else setError(message(err))
    } finally {
      sending.current = false
      working(false)
    }
  }
  return (
    <Modal
      title={deciding ? '确认注册结果' : tryLogin ? titles.login : titles[stage]}
      close={() => !sending.current && close()}
      kind="account-dialog"
    >
      <Form
        onSubmit={submit}
        aria-busy={busy}
        validationScope={recovery?.choice ?? stage}
        onFocus={({ target }) => {
          // A zoomed viewport may still be looking at the entry link below the dialog.
          if ((window.visualViewport?.scale ?? 1) > 1 && target.matches(':focus-visible'))
            target.scrollIntoView({ block: 'center', inline: target.matches('input') ? 'start' : 'center' })
        }}
      >
        <FieldGroup className="stack" disabled={busy}>
          {recovery && (
            <div className="registration-recovery" ref={options} tabIndex={-1}>
              {deciding && <p role="alert">未收到注册确认。账号可能已创建，建议先登录确认。</p>}
              <div className="segments" role="group" aria-label="选择下一步">
                <Button type="button" aria-pressed={tryLogin} onClick={() => chooseRecovery('login')}>
                  登录已有账号
                </Button>
                <Button
                  type="button"
                  aria-pressed={recovery.choice === 'retry'}
                  onClick={() => chooseRecovery('retry')}
                >
                  继续注册
                </Button>
              </div>
              {tryLogin && <p className="hint">仅使用下方的用户名和密码登录，保留已有的社区和头像。</p>}
              {recovery.choice === 'retry' && (
                <p className="hint">请核对下方信息。若账号已经创建，可切换到「登录已有账号」。</p>
              )}
            </div>
          )}
          {registration && !recovery && (
            <div className="segments" role="group" aria-label="账号选择">
              <Button type="button" aria-pressed={register} onClick={() => switchAuth('register')}>
                首次注册
              </Button>
              <Button type="button" aria-pressed={existing} onClick={() => switchAuth('login')}>
                登录已有账号
              </Button>
            </div>
          )}
          {existing && (
            <p className="hint">
              {creating
                ? '创建码仅限首次注册时使用。登录已有账号不会消耗创建码。'
                : '登录不会自动加入社区。请使用已有账号的密码。'}
            </p>
          )}
          {offer && <p role="status">已登录。要使用刚才的邀请码进入社区吗？如果已加入，会直接进入。</p>}
          {register && !replacing && !recovery && (
            <span className="verified-code">
              <Check size={17} />
              {creating ? '创建邀请码已验证，请为新社区命名' : '邀请码已验证，请设置你的账号'}
            </span>
          )}
          {!offer && stage === 'join' && location.hash.startsWith('#play/') && (
            <p className="hint" role="status">
              请先加入这个房间所属的社区。输入对应的邀请码后，会自动进入朋友分享的房间。
            </p>
          )}
          {register && creating && (
            <Label>
              社区名称
              <TextField
                required
                value={community}
                data-field-error={community ? textIssue(community, '社区名称', 24) : undefined}
                onChange={(e) => {
                  setCommunity(e.target.value)
                  setError('')
                }}
                placeholder="给你的社区起个名字，最多 24 个字"
              />
            </Label>
          )}
          {stage === 'join' && !offer && (
            <Label>
              社区邀请码
              <InviteField
                value={invite}
                onChange={(e) => {
                  setInvite(e.target.value.trim())
                  setError('')
                }}
                placeholder="粘贴朋友发给你的邀请码"
              />
            </Label>
          )}
          {(register || stage === 'avatar') && (
            <div>
              <span className="label">选择头像</span>
              <AvatarChooser value={avatar} onChange={setAvatar} />
              {stage === 'avatar' && (
                <p className="hint">头像会同步到所有社区的发言和游戏角色。仅限预设头像。</p>
              )}
            </div>
          )}
          {auth && (
            <>
              <Label>
                用户名 {register && <small>仅用于登录，社区内不可见</small>}
                <TextField
                  required
                  ref={userField}
                  autoComplete="username"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  data-field-error={username ? textIssue(username.normalize('NFC'), '用户名', 32) : undefined}
                  onChange={(e) => {
                    setName(e.target.value)
                    setError('')
                  }}
                  placeholder={register ? '设置用户名，最多 32 个字' : '输入用户名'}
                />
              </Label>
              <Label>
                密码
                <span className="password">
                  <TextField
                    required
                    value={password}
                    data-field-error={password ? passwordIssue(password) : undefined}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setError('')
                    }}
                    type={show ? 'text' : 'password'}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-describedby={credentialNote}
                    autoComplete={register ? 'new-password' : 'current-password'}
                    placeholder={register ? '设置 8 至 128 位密码' : '输入密码'}
                  />
                  <Button
                    className="icon-button"
                    type="button"
                    disabled={deciding}
                    aria-label={show ? '隐藏密码' : '显示密码'}
                    onClick={() => reveal(!show)}
                  >
                    {show ? <EyeOff size={18} /> : <Eye size={18} />}
                  </Button>
                </span>
              </Label>
              <div className="notice">
                <ShieldAlert size={18} />
                <span id={credentialNote}>
                  用户名和密码是你唯一的登录凭证，遗失后无法找回或重置。登录后可凭当前密码修改密码。
                </span>
              </div>
            </>
          )}
          {stage === 'join' && !offer && <p className="hint">只需加入一次，之后换码也能直接进入。</p>}
          {(register || offer) && replacing && (
            <Label>
              {creating ? '新创建码' : '新邀请码'}
              <InviteField
                ref={replacement}
                value={invite}
                aria-label={creating ? '新创建码' : '新邀请码'}
                placeholder={creating ? '粘贴新的创建码' : '粘贴朋友发来的新邀请码'}
                onChange={(e) => {
                  setInvite(e.target.value.trim())
                  setError('')
                }}
              />
            </Label>
          )}
          <ErrorText value={error} />
          {recovery && register && replacing && error && (
            <Button type="button" className="text-action" onClick={() => chooseRecovery('login')}>
              切换到登录
            </Button>
          )}
          <Button
            disabled={busy || deciding || wait > 0 || (!!(register || offer) && replacing && !invite)}
            className="button primary wide"
          >
            {deciding
              ? '请先选择登录或继续注册'
              : wait
                ? wait + ' 秒后重试'
                : busy
                  ? '请稍候…'
                  : offer
                    ? '确认使用邀请码'
                    : register
                      ? creating
                        ? '注册并创建社区'
                        : '注册并加入社区'
                      : stage === 'login' || tryLogin
                        ? '登录'
                        : stage === 'avatar'
                          ? '保存头像'
                          : titles[stage]}
          </Button>
          {offer && (
            <Button type="button" className="button soft wide" onClick={close}>
              暂不加入
            </Button>
          )}
          {auth && !existing && !replacing && !tryLogin && !deciding && (
            <div className="switch-account">
              <Button
                type="button"
                className="text-action"
                disabled={busy}
                onClick={register ? replaceCode : close}
              >
                {register ? '重新输入邀请码' : '返回邀请码入口'}
              </Button>
            </div>
          )}
        </FieldGroup>
      </Form>
    </Modal>
  )
}

type Code = { code: string; expiresAt: number }
type InviteAction = 'refresh' | 'rotate' | 'copy' | 'changed'
type InviteRequest = { action: InviteAction; timer: number; recheck?: boolean }
type InviteProps = { community: Community; close: () => void }

function canCheckInvite() {
  return !document.hidden && navigator.onLine !== false
}

function announceRotation(key: string) {
  // Only the invalidation event travels to other tabs. Never store the code itself.
  try {
    localStorage.setItem(key, 'changed')
    localStorage.removeItem(key)
  } catch {
    // Focus and copy also check the server when storage is unavailable.
  }
}

function copySelection(input: HTMLInputElement | null, code: string) {
  if (!input || input.value !== code) return false
  try {
    input.select()
    return document.execCommand('copy')
  } catch {
    return false
  }
}

export function Invite(props: InviteProps) {
  return <InviteDialog key={props.community.id} {...props} />
}

function InviteDialog({ community: c, close }: InviteProps) {
  const [invite, setInvite] = useState<Code>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(true)
  const [copied, setCopied] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const rotate = useRef<HTMLButtonElement>(null)
  const pending = useRef<InviteRequest | null>(null)
  const debounce = useRef<number>(undefined)
  const path = communityPath(c.id) + '/invite'
  const changeKey = 'treehole-invite-' + c.id

  const invalidate = useCallback(() => {
    clearTimeout(debounce.current)
    // Discard old reads, including copy checks, before returning to the foreground.
    // A submitted rotation can still commit. Never send a second POST on resume.
    if (pending.current?.action === 'rotate') pending.current.recheck = true
    else {
      clearTimeout(pending.current?.timer)
      pending.current = null
    }
    setInvite(undefined)
    setCopied(false)
    setConfirm(false)
    setBusy(navigator.onLine !== false)
    setError(navigator.onLine === false ? '当前离线，联网后会重新获取邀请码。' : '')
  }, [])

  const load = useCallback(
    async (action: InviteAction = 'refresh') => {
      clearTimeout(debounce.current)
      if (!canCheckInvite()) return invalidate()
      // A rotation in a different tab supersedes even a read already in flight.
      if (pending.current && action !== 'changed') return
      if (pending.current?.action === 'rotate') {
        pending.current.recheck = true
        return
      }
      clearTimeout(pending.current?.timer)
      const request: InviteRequest = {
        action,
        timer: window.setTimeout(() => {
          if (pending.current !== request) return
          pending.current = null
          setInvite(undefined)
          setBusy(false)
          setError('获取邀请码超时，请重新获取。')
        }, 12000),
      }
      pending.current = request
      setBusy(true)
      setError('')
      if (action !== 'refresh') setConfirm(false)
      setCopied(false)
      if (action === 'rotate' || action === 'changed') setInvite(undefined)
      try {
        let current = await api<Code>(path, action === 'rotate' ? {} : undefined).finally(() => {
          if (action !== 'rotate') return
          // A lost response can still mean a rotation committed. Refresh any dialog
          // reopened while this request was pending, including after a timeout.
          announceRotation(changeKey)
          if (pending.current !== request) window.dispatchEvent(new Event(changeKey))
        })
        if (pending.current !== request) return
        if (!canCheckInvite()) return invalidate()
        if (request.recheck) {
          request.action = 'refresh'
          current = await api<Code>(path)
          if (pending.current !== request) return
          if (!canCheckInvite()) return invalidate()
        }
        if (
          !validCodeShape(current.code) ||
          !Number.isSafeInteger(current.expiresAt) ||
          current.expiresAt <= Date.now()
        )
          throw new Error('邀请码已失效，请重新获取。')
        if (field.current?.value !== current.code) setConfirm(false)
        setInvite(current)
        if (action !== 'copy') return
        // Verify again on every copy, including changes made on other devices.
        try {
          await navigator.clipboard.writeText(current.code)
        } catch {
          if (pending.current !== request) return
          if (!copySelection(field.current, current.code)) {
            setError('请选中上方邀请码后手动复制')
            return
          }
        }
        if (pending.current === request) setCopied(true)
      } catch (e) {
        if (pending.current !== request) return
        setInvite(undefined)
        setError(message(e))
      } finally {
        clearTimeout(request.timer)
        if (pending.current === request) {
          pending.current = null
          setBusy(false)
        }
      }
    },
    [path, changeKey, invalidate],
  )

  useEffect(() => {
    load()
    const refresh = () => {
      if (!canCheckInvite()) return invalidate()
      if (pending.current) return
      // An old code must not remain selectable during debounce or a slow GET.
      invalidate()
      debounce.current = window.setTimeout(() => load(), 150)
    }
    const changed = () => load('changed')
    const storage = (event: StorageEvent) => {
      if (event.key === changeKey && event.newValue) changed()
    }
    window.addEventListener(changeKey, changed)
    window.addEventListener('storage', storage)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', invalidate)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(debounce.current)
      clearTimeout(pending.current?.timer)
      pending.current = null
      window.removeEventListener(changeKey, changed)
      window.removeEventListener('storage', storage)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', invalidate)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load, changeKey, invalidate])

  useEffect(() => {
    if (!invite) return
    const timer = setTimeout(() => load('changed'), Math.max(0, invite.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [invite, load])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2200)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <Modal title="社区邀请码" close={close}>
      <div className="stack">
        <b className="inline wrap">
          <UsersRound size={19} />
          {c.name}
        </b>
        <p className="hint">
          每位成员都可以邀请朋友。请只把邀请码发给信任的人，拿到码的人可以加入本社区。邀请码每 24
          小时更换一次，已加入的成员不受影响。
        </p>
        {invite && (
          <>
            <TextField
              ref={field}
              aria-label="当前邀请码"
              className="code-field"
              readOnly
              onFocus={(e) => e.currentTarget.select()}
              value={invite.code}
            />
            <span className="hint">
              下次更换　{new Date(invite.expiresAt).toLocaleString('zh-CN', { hour12: false })}
            </span>
            <Button disabled={busy} className="button primary wide" onClick={() => load('copy')}>
              {copied ? <Check size={17} /> : <Copy size={17} />}
              {busy ? '正在核验…' : copied ? '已复制' : '复制邀请码'}
            </Button>
            {c.isOwner &&
              (confirm ? (
                <div className="confirm">
                  <p>更换后旧邀请码立即失效。确定更换吗？</p>
                  <Button
                    autoFocus
                    onClick={() => {
                      setConfirm(false)
                      requestAnimationFrame(() => rotate.current?.focus())
                    }}
                  >
                    取消
                  </Button>
                  <Button className="danger" disabled={busy} onClick={() => load('rotate')}>
                    确定更换
                  </Button>
                </div>
              ) : (
                <Button ref={rotate} disabled={busy} className="inline center" onClick={() => setConfirm(true)}>
                  <RotateCw size={15} />
                  立即更换邀请码
                </Button>
              ))}
          </>
        )}
        {busy && !invite && (
          <p className="hint" role="status">
            正在获取邀请码…
          </p>
        )}
        <ErrorText value={error} />
        {error && !invite && (
          <Button className="inline center" onClick={() => load()}>
            <KeyRound size={16} />
            重新获取
          </Button>
        )}
      </div>
    </Modal>
  )
}
