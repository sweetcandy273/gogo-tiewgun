import type { Directive } from 'vue'

/**
 * `v-sheet` for bottom sheets / dialogs (put it on the element that has role="dialog"):
 *   - on open, focus goes into the sheet (first field, else the first button, else the sheet itself)
 *   - Tab / Shift+Tab stay inside the sheet (small focus trap)
 *   - on close, focus returns to whatever had it before
 * Escape-to-close stays in each sheet (@keydown.esc) because only the sheet knows what "close" emits.
 */
export const FOCUSABLE = 'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
const FIELD = 'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])'

interface Focusable { focus(): void }
interface SheetEl extends Focusable {
  querySelector(sel: string): Focusable | null
  querySelectorAll(sel: string): ArrayLike<Focusable>
  setAttribute(k: string, v: string): void
  hasAttribute(k: string): boolean
  addEventListener(t: 'keydown', fn: (e: KeyboardEvent) => void): void
  removeEventListener(t: 'keydown', fn: (e: KeyboardEvent) => void): void
}

/** where focus goes when the sheet opens: first field, else first focusable, else the sheet */
export function initialFocus(el: SheetEl): Focusable {
  return el.querySelector(FIELD) ?? el.querySelectorAll(FOCUSABLE)[0] ?? el
}

/** Tab wrap-around: returns the element to focus instead of the browser default, or null to leave it alone */
export function trapTarget(list: ArrayLike<Focusable>, active: unknown, shift: boolean): Focusable | null {
  if (!list.length) return null
  const first = list[0]
  const last = list[list.length - 1]
  if (shift && (active === first || !Array.from(list).includes(active as Focusable))) return last
  if (!shift && active === last) return first
  return null
}

const handlers = new WeakMap<object, { onKey: (e: KeyboardEvent) => void; prev: Element | null }>()

export const vSheet: Directive<HTMLElement> = {
  mounted(el) {
    const sheet = el as unknown as SheetEl
    if (!sheet.hasAttribute('tabindex')) sheet.setAttribute('tabindex', '-1')
    const prev = typeof document === 'undefined' ? null : document.activeElement
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const t = trapTarget(sheet.querySelectorAll(FOCUSABLE), document.activeElement, e.shiftKey)
      if (t) { e.preventDefault(); t.focus() }
    }
    sheet.addEventListener('keydown', onKey)
    handlers.set(el, { onKey, prev })
    initialFocus(sheet).focus()
  },
  beforeUnmount(el) {
    const h = handlers.get(el)
    if (!h) return
    ;(el as unknown as SheetEl).removeEventListener('keydown', h.onKey)
    handlers.delete(el)
    if (h.prev instanceof HTMLElement) h.prev.focus()
  },
}
