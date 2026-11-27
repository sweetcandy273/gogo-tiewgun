import type { Day, DayCard, DayItem, DayPhoto, Guide, Phrase, PhraseSection } from '../trips/registry'
import { plainText, sanitizeRich } from './richText'

/**
 * The editable part of a trip guide (stored in guide_docs.data, migration 010).
 * Everything that reaches the UI goes through `normalizeDoc`, the one sanitize boundary:
 * after it, every HTML string (item title/body, card body) is `sanitizeRich` output,
 * accent is a hex colour, tag kinds are known classes and photo sources are safe.
 */
export interface GuideDoc { days: Day[]; phrases: PhraseSection[] }

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const TZ_RE = /^[+-]\d{2}:\d{2}$/
/** Plan times are labels ('~14:30', '→ 07:00', '16:00–19:05'): empty, or containing an H:MM the "now" card can read. */
export const TIME_RE = /^$|\d{1,2}:\d{2}/
export const ACCENT_RE = /^#[0-9a-fA-F]{6}$/
export const TAG_KINDS = ['ok', 'new', 'est', 'chk', 'nav'] as const
export type TagKind = (typeof TAG_KINDS)[number]

export const DOC_WARN_BYTES = 350_000
export const DOC_MAX_BYTES = 400_000

const DEFAULT_TZ = '+08:00'
const DEFAULT_ACCENT = '#1F3A5F'

/** Bundled guide → stored doc with explicit per-day city/date/tz (index-derived fields become data). */
export function materializeDoc(g: Guide): GuideDoc {
  return {
    days: g.days.map((d) => {
      const out: Day = { label: d.label, title: d.title, transport: d.transport, accent: d.accent } as Day
      const city = d.city ?? g.amapCity
      if (city !== undefined) out.city = city
      if (d.date !== undefined) out.date = d.date
      out.tz = d.tz ?? DEFAULT_TZ
      out.items = d.items.map((it) => {
        const o: DayItem = { time: it.time, title: it.title, body: it.body, zh: [...it.zh], tags: it.tags.map((t) => ({ ...t })), minor: it.minor }
        if (it.tz !== undefined) o.tz = it.tz
        return o
      })
      out.cards = d.cards.map((c) => ({ title: c.title, body: c.body, zh: [...c.zh] }))
      out.photos = d.photos.map((p) => ({ src: p.src, caption: p.caption }))
      return out
    }),
    phrases: g.phrases.map((s) => {
      const o: PhraseSection = { section: s.section, items: s.items.map((p) => ({ ...p })) }
      if (s.grid !== undefined) o.grid = s.grid
      if (s.note !== undefined) o.note = s.note
      return o
    }),
  }
}

/** Code-only parts (hero, flights, hotels, budget, ...) from `base`, days/phrases from the (normalized) doc. */
export function mergeGuide(base: Guide, doc: GuideDoc): Guide {
  return { ...base, days: doc.days, phrases: doc.phrases }
}

const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/
const PATH_CHARS_RE = /^[^\s\\"'<>`]*$/
const STORAGE_PATH = '/storage/v1/object/public/'

/** Origin of this project's Supabase (from VITE_SUPABASE_URL); null in demo mode / when unparsable. */
export function projectOrigin(): string | null {
  const raw = (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim()
  if (!raw) return null
  try { return new URL(raw).origin } catch { return null }
}

/**
 * A photo source that is safe to put in <img src>: a bundled '/trips/...' path, a public-storage URL on THIS
 * project's Supabase origin (opts.origin, default VITE_SUPABASE_URL), or (demo mode only) a base64 data:image.
 * Anything else (other hosts, http:, '//host', relative paths, javascript:) → null.
 */
export function safePhotoSrc(src: string, opts?: { allowData?: boolean; origin?: string | null }): string | null {
  const s = typeof src === 'string' ? src.trim() : ''
  if (!s) return null
  if (s.startsWith('data:')) return opts?.allowData && DATA_IMAGE_RE.test(s) ? s : null
  if (!PATH_CHARS_RE.test(s)) return null
  if (s.startsWith('/')) return s.startsWith('/trips/') && !s.includes('..') ? s : null
  if (/^https:\/\//i.test(s)) {
    const origin = opts && 'origin' in opts ? opts.origin : projectOrigin()
    if (!origin) return null
    try {
      const u = new URL(s)
      return u.protocol === 'https:' && u.origin === origin && u.pathname.startsWith(STORAGE_PATH) && !u.pathname.includes('..') ? s : null
    } catch { return null }
  }
  return null
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const isKind = (k: unknown): k is TagKind => (TAG_KINDS as readonly unknown[]).includes(k)

/** counts what normalization throws away, so the editor can warn before the next save makes the loss permanent */
interface Loss { dropped: number }
function recs(v: unknown, loss?: Loss): Rec[] {
  if (!Array.isArray(v)) return []
  const out = v.filter(isRec)
  if (loss) loss.dropped += v.length - out.length
  return out
}
function extraKeys(r: Rec, allowed: readonly string[], loss: Loss): void {
  for (const k of Object.keys(r)) if (!allowed.includes(k)) loss.dropped++
}

const ITEM_KEYS = ['time', 'title', 'body', 'zh', 'tags', 'minor', 'tz', 'id']
const DAY_KEYS = ['label', 'title', 'transport', 'accent', 'city', 'date', 'tz', 'items', 'cards', 'photos', 'id']

function normItem(r: Rec, loss: Loss): DayItem {
  extraKeys(r, ITEM_KEYS, loss)
  const o: DayItem = {
    time: str(r.time),
    title: sanitizeRich(str(r.title)),
    body: sanitizeRich(str(r.body)),
    zh: strs(r.zh),
    tags: recs(r.tags, loss).map((t) => ({ kind: isKind(t.kind) ? t.kind : 'est', text: str(t.text) })),
    minor: r.minor === true,
  }
  if (typeof r.tz === 'string' && TZ_RE.test(r.tz)) o.tz = r.tz
  return o
}

function normDay(r: Rec, opts: { allowData: boolean; origin?: string | null }, loss: Loss): Day {
  extraKeys(r, DAY_KEYS, loss)
  const o = {
    label: str(r.label),
    title: str(r.title),
    transport: str(r.transport),
    accent: typeof r.accent === 'string' && ACCENT_RE.test(r.accent) ? r.accent : DEFAULT_ACCENT,
  } as Day
  if (typeof r.city === 'string') o.city = r.city
  if (typeof r.date === 'string' && DATE_RE.test(r.date)) o.date = r.date
  if (typeof r.tz === 'string' && TZ_RE.test(r.tz)) o.tz = r.tz
  o.items = recs(r.items, loss).map((i) => normItem(i, loss))
  o.cards = recs(r.cards, loss).map((c): DayCard => ({ title: str(c.title), body: sanitizeRich(str(c.body)), zh: strs(c.zh) }))
  o.photos = recs(r.photos, loss).flatMap((p): DayPhoto[] => {
    const src = safePhotoSrc(str(p.src), opts)
    if (!src) { loss.dropped++; return [] }
    return [{ src, caption: str(p.caption) }]
  })
  return o
}

function normSection(r: Rec, loss: Loss): PhraseSection {
  const o: PhraseSection = {
    section: str(r.section),
    items: recs(r.items, loss).map((p): Phrase => ({ meaning: str(p.meaning), zh: str(p.zh), pinyin: str(p.pinyin), read: str(p.read) })),
  }
  if (typeof r.grid === 'boolean') o.grid = r.grid
  if (typeof r.note === 'string') o.note = r.note
  return o
}

/**
 * Untrusted value (remote row, cache, history, draft, bundled) → a GuideDoc safe to render, or null
 * when it is not `{ days: [], phrases: [] }`. Unknown keys are dropped; wrong types are coerced.
 */
export function normalizeDoc(v: unknown, opts?: { allowData?: boolean; origin?: string | null }): GuideDoc | null {
  return normalizeDocReport(v, opts)?.doc ?? null
}

/** Same as normalizeDoc, plus how many entries/keys were dropped (unsafe photos, non-object rows, unknown keys). */
export function normalizeDocReport(v: unknown, opts?: { allowData?: boolean; origin?: string | null }): { doc: GuideDoc; dropped: number } | null {
  if (!isRec(v) || !Array.isArray(v.days) || !Array.isArray(v.phrases)) return null
  const loss: Loss = { dropped: 0 }
  const o = { ...opts, allowData: opts?.allowData === true }
  const doc = { days: recs(v.days, loss).map((d) => normDay(d, o, loss)), phrases: recs(v.phrases, loss).map((p) => normSection(p, loss)) }
  return { doc, dropped: loss.dropped }
}

function realDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Thai messages for everything that blocks saving; `path` points at the field (e.g. 'days[2].items[0].title'). */
export function validateDoc(d: GuideDoc): { path: string; msg: string }[] {
  const errs: { path: string; msg: string }[] = []
  const add = (path: string, msg: string) => errs.push({ path, msg })
  d.days.forEach((day, i) => {
    const p = `days[${i}]`
    if (!day.label.trim()) add(`${p}.label`, 'ใส่ชื่อวัน')
    if (!day.title.trim()) add(`${p}.title`, 'ใส่หัวข้อวัน')
    if (day.date !== undefined && day.date !== '' && !realDate(day.date)) add(`${p}.date`, 'วันที่ต้องเป็น YYYY-MM-DD')
    if (day.tz !== undefined && day.tz !== '' && !TZ_RE.test(day.tz)) add(`${p}.tz`, 'เขตเวลาต้องเป็น +HH:MM')
    day.items.forEach((it, j) => {
      const q = `${p}.items[${j}]`
      if (!TIME_RE.test(it.time.trim())) add(`${q}.time`, 'เวลาต้องเป็น HH:MM หรือเว้นว่าง')
      if (!plainText(it.title)) add(`${q}.title`, 'ใส่ชื่อรายการ')
      if (it.tz !== undefined && it.tz !== '' && !TZ_RE.test(it.tz)) add(`${q}.tz`, 'เขตเวลาต้องเป็น +HH:MM')
    })
  })
  d.phrases.forEach((s, i) => {
    const p = `phrases[${i}]`
    if (!s.section.trim()) add(`${p}.section`, 'ใส่ชื่อหมวด')
    s.items.forEach((ph, j) => {
      if (!ph.meaning.trim()) add(`${p}.items[${j}].meaning`, 'ใส่ความหมาย')
      if (!ph.zh.trim()) add(`${p}.items[${j}].zh`, 'ใส่ภาษาจีน')
    })
  })
  if (docBytes(d) > DOC_MAX_BYTES) add('', 'แผนใหญ่เกินไป')
  return errs
}

/** UTF-8 size of the JSON that guide_save receives. */
export function docBytes(d: GuideDoc): number {
  return new TextEncoder().encode(JSON.stringify(d)).length
}
