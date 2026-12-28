import { useLayoutEffect, useRef } from 'react'

// Only track the visual viewport during the lifetime of a message. Pinch
// zoom changes its offset without moving the layout viewport or modal.
export function Toast({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    const viewport = window.visualViewport
    if (!viewport) return
    const dialog = node.closest<HTMLElement>('.detail-dialog')
    const thread = dialog?.querySelector<HTMLElement>('.conversation')
    function fit() {
      if (!viewport) return
      const zoom = viewport.scale > 1
      const extra = dialog?.querySelector('.modal-box > .confirm, .reply-length')
      if (!zoom && (dialog ? !extra || viewport.height <= 360 : viewport.height >= innerHeight - 1)) {
        node.removeAttribute('style')
        return
      }
      const box = dialog?.getBoundingClientRect()
      const left = Math.max(viewport.offsetLeft, box?.left ?? 0)
      const right = Math.min(viewport.offsetLeft + viewport.width, box?.right ?? innerWidth)
      // Stay above the editor, its discard prompt and the bottom navigation.
      const area = thread?.getBoundingClientRect()
      const end = Math.min(viewport.offsetTop + viewport.height, area?.bottom ?? innerHeight - 78)
      const start = Math.max(viewport.offsetTop, box?.top ?? 0)
      Object.assign(node.style, {
        maxWidth: Math.max(80, right - left - 10) + 'px',
        padding: '6px 10px',
        left: (left + right) / 2 - (box?.left ?? 0) + 'px',
        right: 'auto',
        bottom: 'auto',
        transform: 'translateX(-50%)',
      })
      node.style.top =
        Math.max(start + 4, end - node.offsetHeight - 4) - (box?.top ?? 0) + (dialog?.scrollTop ?? 0) + 'px'
    }
    fit()
    const observer = new ResizeObserver(fit)
    if (thread) observer.observe(thread)
    if (dialog) observer.observe(dialog)
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    dialog?.addEventListener('scroll', fit)
    return () => {
      observer.disconnect()
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
      dialog?.removeEventListener('scroll', fit)
    }
  }, [text])
  return (
    <span className="toast" ref={ref}>
      {text}
    </span>
  )
}
