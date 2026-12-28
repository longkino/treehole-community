import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Share one tooltip across the feed and rapidly updating game rosters.
export function Hints() {
  const [anchor, show] = useState<HTMLElement>()
  const bubble = useRef<HTMLSpanElement>(null)
  const id = useId()
  useEffect(() => {
    let timer: number | undefined
    let current: HTMLElement | undefined
    function hide() {
      window.clearTimeout(timer)
      current = undefined
      show(undefined)
    }
    function enter(event: Event) {
      if (event instanceof PointerEvent && event.pointerType === 'touch') return
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-hint]') : null
      if (target && current === target) return
      if (current) hide()
      if (!target || (event.type === 'focusin' && !target.matches(':focus-visible'))) return
      current = target
      timer = window.setTimeout(() => {
        if (target.isConnected && !target.closest('[inert]')) show(target)
      }, 360)
    }
    function leave(event: FocusEvent | PointerEvent) {
      if (!current || (event.relatedTarget instanceof Node && current.contains(event.relatedTarget))) return
      hide()
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape' && bubble.current && !event.isComposing) {
        event.preventDefault()
        event.stopPropagation()
      }
      hide()
    }
    document.addEventListener('pointerover', enter)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusin', enter)
    document.addEventListener('focusout', leave)
    document.addEventListener('pointerdown', hide, true)
    window.addEventListener('keydown', key, true)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerover', enter)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusin', enter)
      document.removeEventListener('focusout', leave)
      document.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('keydown', key, true)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
      window.removeEventListener('blur', hide)
    }
  }, [])
  useLayoutEffect(() => {
    const el = bubble.current
    if (!anchor || !el) return
    const rect = anchor.getBoundingClientRect()
    const width = el.offsetWidth
    const height = el.offsetHeight
    el.style.left =
      Math.max(
        6,
        Math.min(rect.left + (rect.width - width) / 2, document.documentElement.clientWidth - width - 6),
      ) + 'px'
    el.style.top = (rect.top > height + 14 ? rect.top - height - 8 : rect.bottom + 8) + 'px'
    const old = anchor.getAttribute('aria-describedby')
    if (!old) anchor.setAttribute('aria-describedby', id)
    const observer = new MutationObserver(() => {
      if (!anchor.isConnected || anchor.closest('[inert]') || anchor.dataset.hint !== el.textContent)
        show(undefined)
    })
    // Observe only this branch, not every frame of every running game.
    observer.observe(anchor, { attributes: true, attributeFilter: ['data-hint'] })
    for (let p = anchor.parentElement; p; p = p.parentElement)
      observer.observe(p, { childList: true, attributes: true, attributeFilter: ['inert'] })
    return () => {
      observer.disconnect()
      if (!old && anchor.getAttribute('aria-describedby') === id) anchor.removeAttribute('aria-describedby')
    }
  }, [anchor, id])
  return (
    anchor &&
    createPortal(
      <span ref={bubble} id={id} className="ui-tip" role="tooltip">
        {anchor.dataset.hint}
      </span>,
      document.body,
    )
  )
}
