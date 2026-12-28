import { useId, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, ShieldAlert } from 'lucide-react'
import { Button, FieldGroup, Form, Label, TextField } from './controls'
import { passwordIssue } from './fieldRules.js'
import { api, ApiError } from './model'
import { ErrorText, Modal } from './ui'
import { useSubmitLimit } from './useSubmitLimit'

const fields = [
  ['currentPassword', '当前密码'],
  ['newPassword', '新密码'],
  ['confirmation', '确认新密码'],
] as const

export function Password({ close, saved }: { close: () => void; saved: () => void }) {
  const [values, setValues] = useState({ currentPassword: '', newPassword: '', confirmation: '' })
  const [visible, reveal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const sending = useRef(false)
  const hint = useId()
  const path = '/api/password'
  const limit = useSubmitLimit(path)
  const { currentPassword, newPassword, confirmation } = values
  const issues = {
    currentPassword: currentPassword ? passwordIssue(currentPassword) : undefined,
    newPassword: newPassword
      ? passwordIssue(newPassword) || (newPassword === currentPassword ? '新密码不能与当前密码相同' : undefined)
      : undefined,
    confirmation: confirmation && confirmation !== newPassword ? '两次输入的新密码不一致' : undefined,
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || limit.blocked() || fields.some(([field]) => !values[field] || issues[field])) return
    sending.current = true
    setBusy(true)
    fail('')
    reveal('')
    try {
      const result = await api<{ ok: true }>(path, { currentPassword, newPassword })
      if (result.ok !== true) throw new Error()
      saved()
    } catch (reason) {
      // A lost response may still mean a successful change. Never replay the write.
      if (!(reason instanceof ApiError) || reason.status >= 500 || reason.status === 200)
        fail('未收到修改确认。密码可能已更新，请先尝试用新密码登录。')
      else fail(limit.failure(reason))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <Modal title="修改密码" kind="account-dialog" close={() => !sending.current && close()}>
      <Form onSubmit={submit} aria-busy={busy}>
        <FieldGroup className="stack" disabled={busy}>
          {fields.map(([field, label]) => (
            <Label key={field}>
              {label} {field === 'newPassword' && <small>8 至 128 个字符</small>}
              <span className="password">
                <TextField
                  required
                  autoFocus={field === 'currentPassword'}
                  type={visible === field ? 'text' : 'password'}
                  aria-label={label}
                  aria-describedby={hint}
                  autoComplete={field === 'currentPassword' ? 'current-password' : 'new-password'}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={values[field]}
                  data-field-error={issues[field]}
                  onChange={(event) => {
                    setValues({ ...values, [field]: event.currentTarget.value })
                    fail('')
                  }}
                />
                <Button
                  className="icon-button"
                  type="button"
                  aria-label={(visible === field ? '隐藏' : '显示') + label}
                  onClick={() => reveal(visible === field ? '' : field)}
                >
                  {visible === field ? <EyeOff size={18} /> : <Eye size={18} />}
                </Button>
              </span>
            </Label>
          ))}
          <div className="notice">
            <ShieldAlert size={18} />
            <span id={hint}>
              所有社区共用此密码，遗失后无法找回或重置。修改后，当前浏览器保持登录，其他标签页会刷新，请先保存草稿。其他浏览器和设备需重新登录。
            </span>
          </div>
          <ErrorText value={error || limit.hint} />
          <Button className="button primary wide" disabled={busy || !!limit.seconds} type="submit">
            {busy ? '保存中…' : limit.seconds ? limit.seconds + ' 秒后重试' : '保存密码'}
          </Button>
        </FieldGroup>
      </Form>
    </Modal>
  )
}
