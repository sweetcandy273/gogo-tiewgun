import { ACCENT_RE, TZ_RE } from './guideDoc'
import type { Draft, DraftDay } from './guideEdit'

/**
 * Pure helpers for the plan editor routes (/t/:slug/edit, edit/day/:id, edit/phrases):
 * leave-guard decisions, error labels / jump targets, and the option lists of DayMetaForm.
 */

/** true for `${base}/edit` and anything below it (query/hash ignored) */
export function isEditPath(path: string, base: string): boolean {
  const p = path.split(/[?#]/)[0]
  const root = `${base}/edit`
  return p === root || p.startsWith(`${root}/`)
}

/** leaving with unsaved edits to a page outside the editor asks "ทิ้งการแก้ไข?" (AC-33) */
export function leaveNeedsConfirm(dirty: boolean, to: string, base: string): boolean {
  return dirty && !isEditPath(to, base)
}

export function dayName(day: Pick<DraftDay, 'label'>, i: number): string {
  return day.label.trim() || `วันที่ ${i + 1}`
}

/** `?day=2` (string, or the first of a repeated query) → index if it exists */
export function parseDayIndex(q: unknown, count: number): number | null {
  const v = Array.isArray(q) ? q[0] : q
  if (typeof v !== 'string' || !/^\d+$/.test(v)) return null
  const n = Number(v)
  return n < count ? n : null
}

export function dayIdAt(d: Draft, q: unknown): string | null {
  const i = parseDayIndex(q, d.days.length)
  return i === null ? null : d.days[i].id
}

export type ErrorTarget = { kind: 'day'; id: string; index: number } | { kind: 'phrases'; index: number }

/** validateDoc path → where to go to fix it */
export function errorTarget(path: string, d: Draft): ErrorTarget | null {
  const day = /^days\[(\d+)\]/.exec(path)
  if (day) {
    const i = Number(day[1])
    return d.days[i] ? { kind: 'day', id: d.days[i].id, index: i } : null
  }
  const ph = /^phrases\[(\d+)\]/.exec(path)
  if (ph) return { kind: 'phrases', index: Number(ph[1]) }
  return null
}

/** validateDoc messages say what is wrong; prefix them with where ("DAY 3 รายการที่ 4: ...") */
export function describeErrors(errs: { path: string; msg: string }[], d: Draft): { path: string; msg: string }[] {
  return errs.map((e) => {
    const day = /^days\[(\d+)\](?:\.items\[(\d+)\])?/.exec(e.path)
    if (day) {
      const i = Number(day[1])
      const where = d.days[i] ? dayName(d.days[i], i) : `วันที่ ${i + 1}`
      const item = day[2] !== undefined ? ` รายการที่ ${Number(day[2]) + 1}` : ''
      return { path: e.path, msg: `${where}${item}: ${e.msg}` }
    }
    const ph = /^phrases\[(\d+)\](?:\.items\[(\d+)\])?/.exec(e.path)
    if (ph) {
      const i = Number(ph[1])
      const name = d.phrases[i]?.section.trim()
      const where = name ? `คำศัพท์ ${name}` : `คำศัพท์ หมวดที่ ${i + 1}`
      const item = ph[2] !== undefined ? ` ข้อ ${Number(ph[2]) + 1}` : ''
      return { path: e.path, msg: `${where}${item}: ${e.msg}` }
    }
    return e
  })
}

const pad = (n: number) => String(n).padStart(2, '0')
const BASE_TZ: string[] = (() => {
  const out: string[] = []
  for (let h = -12; h <= 14; h++) out.push(`${h < 0 ? '-' : '+'}${pad(Math.abs(h))}:00`)
  out.push('+05:30', '+05:45', '+06:30', '+09:30', '+03:30')
  return out
})()
const tzMinutes = (tz: string) => {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(tz)
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
}

/** offsets for the day tz select (sorted), plus the current value when it is valid but unusual */
export function tzOptions(current?: string): string[] {
  const set = new Set(BASE_TZ)
  if (current && TZ_RE.test(current)) set.add(current)
  return [...set].sort((a, b) => tzMinutes(a) - tzMinutes(b))
}

export const DEFAULT_ACCENTS = ['#1F3A5F', '#2F7FB3', '#B5533C', '#5E7C4A', '#5B6B78', '#8A5A9E', '#C28A2C'] as const

/** accent swatches: defaults + accents already used in the plan + the current one (valid hex only, no duplicates) */
export function accentOptions(used: readonly string[], current?: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const c of [...DEFAULT_ACCENTS, ...used, ...(current ? [current] : [])]) {
    if (!ACCENT_RE.test(c) || seen.has(c.toUpperCase())) continue
    seen.add(c.toUpperCase())
    out.push(c)
  }
  return out
}
