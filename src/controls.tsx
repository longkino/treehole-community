import { Role } from '@ariakit/react-core/role/role'
import {
  createContext,
  useContext,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
} from 'react'
import { createPortal } from 'react-dom'
import { validCodeShape } from './invite.js'
import './controls.css'

// Keep form submission, assistive technology, IME and password manager support.
// Text editing is the only platform input we expose.
const GroupDisabled = createContext(false)
export function Button(props: ComponentPropsWithRef<'button'>) {
  const locked = useContext(GroupDisabled)
  return <Role.button {...props} disabled={locked || props.disabled} data-ui="button" />
}
export function TextField({
  type = 'text',
  ...props
}: Omit<ComponentPropsWithRef<'input'>, 'type'> & { type?: 'text' | 'password' }) {
  const locked = useContext(GroupDisabled)
  return <Role.input {...props} disabled={locked || props.disabled} type={type} data-ui="field" />
}
export function TextArea(props: ComponentPropsWithRef<'textarea'>) {
  const locked = useContext(GroupDisabled)
  return <Role.textarea {...props} disabled={locked || props.disabled} data-ui="editor" />
}
export function InviteField({ value, ...props }: ComponentPropsWithRef<typeof TextField> & { value: string }) {
  return (
    <TextField
      {...props}
      value={value}
      required
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      data-field-error={
        value && !validCodeShape(value) ? '请完整粘贴 43 位代码，不要包含空格或链接' : undefined
      }
    />
  )
}
export function FieldGroup({ disabled, ...props }: ComponentPropsWithRef<'div'> & { disabled?: boolean }) {
  const locked = useContext(GroupDisabled) || !!disabled
  return (
    <GroupDisabled value={locked}>
      <Role.div role="group" {...props} aria-disabled={locked} data-ui="group" />
    </GroupDisabled>
  )
}
export function Label(props: ComponentPropsWithRef<'label'>) {
  return <Role.label {...props} data-ui="label" />
}
export { Link } from './Link'

type FormProps = ComponentPropsWithRef<'form'> & { validationScope?: string }

export function Form({
  validationScope,
  onSubmit,
  onInput,
  onKeyDown,
  onPointerDownCapture,
  children,
  ...props
}: FormProps) {
  const confirming = useRef<KeyboardEvent | null>(null)
  const id = useId()
  const [error, setError] = useState<{ field: HTMLInputElement | HTMLTextAreaElement; message: string }>()
  // A mode switch may reuse the same input for a different field. Keep its
  // controls mounted so keyboard focus stays on the option that was chosen.
  useLayoutEffect(() => setError(undefined), [validationScope])
  useLayoutEffect(() => {
    if (!error) return
    const { field } = error
    const group = field.labels?.[0] ?? field
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-errormessage', id)
    field.focus({ preventScroll: true })
    function reveal() {
      if (document.activeElement === field) group.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
    reveal()
    window.visualViewport?.addEventListener('resize', reveal)
    return () => {
      window.visualViewport?.removeEventListener('resize', reveal)
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-errormessage')
    }
  }, [error, id])
  const warning = error && (
    <span className="field-error" id={id} role="alert">
      {error.message}
    </span>
  )
  const label = error?.field.labels?.[0]
  return (
    <Role.form
      {...props}
      data-ui="form"
      noValidate
      onKeyDown={(e) => {
        // Leave the candidate key and composition text to the IME. Chromium
        // can also submit a form or insert a line break in the very same turn.
        const field = e.target
        const key = e.nativeEvent
        confirming.current = null
        if (
          (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
          (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') &&
          (key.isComposing || key.keyCode === 229)
        ) {
          confirming.current = key
          function skipBreak(event: Event) {
            if (
              confirming.current === key &&
              event instanceof InputEvent &&
              event.inputType === 'insertLineBreak'
            )
              event.preventDefault()
          }
          if (field instanceof HTMLTextAreaElement) field.addEventListener('beforeinput', skipBreak)
          window.setTimeout(() => {
            field.removeEventListener('beforeinput', skipBreak)
            if (confirming.current === key) confirming.current = null
          }, 0)
        }
        onKeyDown?.(e)
      }}
      onPointerDownCapture={(e) => {
        confirming.current = null
        onPointerDownCapture?.(e)
      }}
      onInput={(e) => {
        if (error) setError(undefined)
        onInput?.(e)
      }}
      onSubmit={(e) => {
        if (confirming.current) {
          e.preventDefault()
          return
        }
        const invalid = e.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>(
          'input:invalid,textarea:invalid,input:enabled[data-field-error]',
        )
        if (!invalid) {
          setError(undefined)
          return onSubmit?.(e)
        }
        e.preventDefault()
        const name =
          invalid.getAttribute('aria-label') ||
          invalid.labels?.[0]?.firstChild?.textContent?.trim() ||
          '必填内容'
        setError({ field: invalid, message: invalid.dataset.fieldError ?? '请填写' + name })
      }}
    >
      {children}
      {label ? createPortal(warning, label) : warning}
    </Role.form>
  )
}

// Only mount a countdown for a visible rate limit.
// No background timer, no automatic replay of a write.
export function useRetrySeconds(until: number) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!until) return
    let timer: number | undefined
    function update() {
      clearTimeout(timer)
      if (document.hidden) return
      const time = Date.now()
      tick(time)
      if (time < until) timer = window.setTimeout(update, Math.min(1000, until - time))
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [until])
  return Math.max(0, Math.ceil((until - now) / 1000))
}

export function RetryButton({ until, retry }: { until: number; retry: () => void }) {
  const remaining = useRetrySeconds(until)
  return (
    <Button className="text-action" disabled={remaining > 0} onClick={retry}>
      {remaining > 0 ? remaining + ' 秒后重试' : '重试'}
    </Button>
  )
}
