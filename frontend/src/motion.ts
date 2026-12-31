import { flushSync } from 'react-dom'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

let last: ViewTransition | null = null

/** Runs a change with the browser's view transition where it has one.
 *  `kind` picks the animation in styles.css (html[data-vt]). */
export function morph(kind: 'nav' | 'theme', change: () => void) {
  if (!document.startViewTransition || calm()) return change()
  const root = document.documentElement
  root.dataset.vt = kind
  const now = (last = document.startViewTransition(() => flushSync(change)))
  now.ready.catch(() => {}) // skipped by a newer one
  void now.finished.finally(() => {
    if (last === now) delete root.dataset.vt
  })
}

/** `ref` for an element that should also animate out: when React removes it, a
 *  copy with data-closing plays the exit in its place (styles.css). */
export function leaving(el: HTMLElement | null) {
  if (!el) return
  return () => {
    if (calm() || !el.isConnected) return
    const box = el.getBoundingClientRect()
    const scrolled = [el, ...el.querySelectorAll<HTMLElement>('.sheet-scroll')].map((x) => x.scrollTop)
    const copy = el.cloneNode(true) as HTMLElement
    copy.inert = true
    copy.ariaHidden = 'true'
    copy.dataset.closing = ''
    for (const d of [copy, ...copy.querySelectorAll('[role]')]) d.removeAttribute('role')
    const fixed = getComputedStyle(el).position === 'fixed'
    Object.assign(copy.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, right: 'auto', bottom: 'auto', width: `${box.width}px`, height: `${box.height}px`, maxWidth: 'none', transform: 'none', pointerEvents: 'none' })
    if (!fixed) copy.style.zIndex = '91'
    document.body.append(copy)
    ;[copy, ...copy.querySelectorAll<HTMLElement>('.sheet-scroll')].forEach((x, i) => (x.scrollTop = scrolled[i]))
    window.setTimeout(() => copy.remove(), 220)
  }
}
