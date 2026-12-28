import { useId, useState, type FormEvent } from 'react'
import { AvatarArt } from './art'
import { Button, Form, Label, TextField } from './controls'
import { nicknameIssue } from './fieldRules.js'
import { api, communityPath, type Community } from './model'
import { ErrorText, Modal } from './ui'
import { useSubmitLimit } from './useSubmitLimit'
import './nickname.css'

export function Nickname({
  community,
  avatar,
  close,
  saved,
}: {
  community: Community
  avatar: number
  close: () => void
  saved: (nickname: string) => void
}) {
  const [name, edit] = useState(community.nickname)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const hint = useId()
  const path = communityPath(community.id) + '/nickname'
  const limit = useSubmitLimit(path)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || limit.blocked() || nicknameIssue(name)) return
    setBusy(true)
    fail('')
    try {
      const result = await api<{ nickname: string }>(path, { nickname: name })
      saved(result.nickname)
    } catch (reason) {
      fail(limit.failure(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="修改昵称"
      kind="nickname-dialog"
      close={() => {
        if (!busy) close()
      }}
    >
      <Form className="stack" onSubmit={submit} aria-busy={busy}>
        <div className="nickname-community">
          <AvatarArt index={avatar} size={42} />
          <div>
            <strong className="truncate">{community.name}</strong>
            <span className="hint">匿名编号 #{community.alias}</span>
          </div>
        </div>
        <Label>
          昵称
          <TextField
            autoFocus
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-label="昵称"
            aria-describedby={hint}
            required
            value={name}
            readOnly={busy}
            data-field-error={nicknameIssue(name)}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              edit(e.currentTarget.value)
              fail('')
            }}
          />
        </Label>
        <p className="hint" id={hint}>
          1 至 16
          个字符，同一社区内不能重名。修改后，以前的帖子和评论也会显示新昵称。请避免使用真实姓名或登录名。
        </p>
        <ErrorText value={error || limit.hint} />
        <Button
          className="button primary wide"
          disabled={busy || !!limit.seconds || name.trim() === community.nickname}
          type="submit"
        >
          {busy ? '保存中…' : limit.seconds ? limit.seconds + ' 秒后重试' : '保存昵称'}
        </Button>
      </Form>
    </Modal>
  )
}
