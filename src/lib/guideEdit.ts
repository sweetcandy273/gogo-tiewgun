import type { Day, DayCard, DayItem, DayPhoto, Phrase, PhraseSection } from '../trips/registry'
import { normalizeDoc, safePhotoSrc, type GuideDoc } from './guideDoc'

/**
 * Pure operations on the editor draft. A draft is a GuideDoc where every day / item / card / photo /
 * phrase section / phrase carries a client-only `id`, so lists can be reordered and items with the same
 * title and time never get mixed up (AC-35). Ids are never stored: `fromDraft` strips them.
 * Every function returns a new draft and leaves its input untouched.
 */

type WithId<T> = T & { id: string }
export type DraftItem = WithId<DayItem>
export type DraftCard = WithId<DayCard>
export type DraftPhoto = WithId<DayPhoto>
export type DraftPhrase = WithId<Phrase>
export type DraftDay = WithId<Omit<Day, 'items' | 'cards' | 'photos'> & { items: DraftItem[]; cards: DraftCard[]; photos: DraftPhoto[] }>
export type DraftSection = WithId<Omit<PhraseSection, 'items'> & { items: DraftPhrase[] }>
export interface Draft { days: DraftDay[]; phrases: DraftSection[] }

const DEFAULT_TZ = '+08:00'
const DEFAULT_ACCENT = '#1F3A5F'

let counter = 0
/** Unique enough for one editing session on one device. */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${(++counter).toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function toDraft(d: GuideDoc, id: () => string = newId): Draft {
  return {
    days: d.days.map((day) => ({
      ...day,
      id: id(),
      items: day.items.map((it) => ({ ...it, zh: [...it.zh], tags: it.tags.map((t) => ({ ...t })), id: id() })),
      cards: day.cards.map((c) => ({ ...c, zh: [...c.zh], id: id() })),
      photos: day.photos.map((p) => ({ ...p, id: id() })),
    })),
    phrases: d.phrases.map((s) => ({ ...s, id: id(), items: s.items.map((p) => ({ ...p, id: id() })) })),
  }
}

function strip<T extends { id: string }>(v: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = v
  return rest
}

export function fromDraft(d: Draft): GuideDoc {
  return {
    days: d.days.map((day) => ({
      ...strip(day),
      items: day.items.map(strip),
      cards: day.cards.map(strip),
      photos: day.photos.map(strip),
    })),
    phrases: d.phrases.map((s) => ({ ...strip(s), items: s.items.map(strip) })),
  }
}

/** Swap entry `i` with its neighbour (dir -1 = up, 1 = down); no-op at the edges. */
export function move<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list]
  const out = [...list]
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

/** Append an empty day; city/date/tz/accent come from the last day (AC-12). Title is left empty (required on save). */
export function addDay(d: Draft, id: () => string = newId): Draft {
  const prev = d.days[d.days.length - 1]
  const day: DraftDay = {
    id: id(),
    label: `DAY ${d.days.length + 1}`,
    title: '',
    transport: '',
    accent: prev?.accent ?? DEFAULT_ACCENT,
    items: [],
    cards: [],
    photos: [],
  }
  if (prev?.city !== undefined) day.city = prev.city
  if (prev?.date !== undefined) day.date = prev.date
  day.tz = prev?.tz ?? DEFAULT_TZ
  return { ...d, days: [...d.days, day] }
}

export function removeDay(d: Draft, dayId: string): Draft {
  return { ...d, days: d.days.filter((x) => x.id !== dayId) }
}

export function countItems(d: Draft, dayId: string): number {
  return d.days.find((x) => x.id === dayId)?.items.length ?? 0
}

/**
 * Move an item to the end of another day. The item keeps its absolute time: if its effective tz
 * (item tz, else source day tz, else +08:00) differs from the target day's, it gets an explicit tz;
 * if it matches, the explicit tz is dropped. Unknown ids or the same day → the draft is returned as is.
 */
export function moveItemToDay(d: Draft, fromDay: string, itemId: string, toDay: string): Draft {
  if (fromDay === toDay) return d
  const from = d.days.find((x) => x.id === fromDay)
  const to = d.days.find((x) => x.id === toDay)
  const it = from?.items.find((x) => x.id === itemId)
  if (!from || !to || !it) return d
  const effective = it.tz ?? from.tz ?? DEFAULT_TZ
  const moved: DraftItem = { ...it }
  if (effective !== (to.tz ?? DEFAULT_TZ)) moved.tz = effective
  else delete moved.tz
  return {
    ...d,
    days: d.days.map((x) => {
      if (x.id === fromDay) return { ...x, items: x.items.filter((i) => i.id !== itemId) }
      if (x.id === toDay) return { ...x, items: [...x.items, moved] }
      return x
    }),
  }
}

/** Replace the entry with the same id, or append it. */
export function upsert<T extends { id: string }>(list: T[], v: T): T[] {
  const at = list.findIndex((x) => x.id === v.id)
  if (at < 0) return [...list, v]
  const out = [...list]
  out[at] = v
  return out
}

export function removeById<T extends { id: string }>(list: T[], id: string): T[] {
  return list.filter((x) => x.id !== id)
}

/**
 * Undo after delete: `takeOut` removes one day / item / card / photo / phrase section and returns a snapshot
 * (the node itself, so ids are kept, plus its index); `restoreRemoved` puts it back. The index is clamped to the
 * current list, and nothing is restored when the parent day is gone or the id is already present (`canRestore`).
 */
export type RemoveTarget =
  | { kind: 'day' | 'section'; id: string }
  | { kind: 'item' | 'card' | 'photo'; dayId: string; id: string }
export type Removed =
  | { kind: 'day'; node: DraftDay; index: number }
  | { kind: 'section'; node: DraftSection; index: number }
  | { kind: 'item'; dayId: string; node: DraftItem; index: number }
  | { kind: 'card'; dayId: string; node: DraftCard; index: number }
  | { kind: 'photo'; dayId: string; node: DraftPhoto; index: number }

type DayList = 'items' | 'cards' | 'photos'
const LISTS = { item: 'items', card: 'cards', photo: 'photos' } as const

function insertAt<T>(list: T[], index: number, node: T): T[] {
  const at = Math.max(0, Math.min(index, list.length))
  return [...list.slice(0, at), node, ...list.slice(at)]
}

export function takeOut(d: Draft, t: RemoveTarget): { draft: Draft; removed: Removed | null } {
  if (t.kind === 'day') {
    const index = d.days.findIndex((x) => x.id === t.id)
    if (index < 0) return { draft: d, removed: null }
    return { draft: { ...d, days: d.days.filter((x) => x.id !== t.id) }, removed: { kind: 'day', node: d.days[index], index } }
  }
  if (t.kind === 'section') {
    const index = d.phrases.findIndex((x) => x.id === t.id)
    if (index < 0) return { draft: d, removed: null }
    return { draft: { ...d, phrases: d.phrases.filter((x) => x.id !== t.id) }, removed: { kind: 'section', node: d.phrases[index], index } }
  }
  const c = t as Extract<RemoveTarget, { dayId: string }>
  const key: DayList = LISTS[c.kind]
  const parent = d.days.find((x) => x.id === c.dayId)
  const index = parent ? (parent[key] as { id: string }[]).findIndex((x) => x.id === c.id) : -1
  if (!parent || index < 0) return { draft: d, removed: null }
  const node = parent[key][index]
  const draft = { ...d, days: d.days.map((x) => (x.id === c.dayId ? { ...x, [key]: (x[key] as { id: string }[]).filter((y) => y.id !== c.id) } : x)) }
  return { draft, removed: { kind: c.kind, dayId: c.dayId, node, index } as Removed }
}

export function canRestore(d: Draft, r: Removed): boolean {
  if (r.kind === 'day') return !d.days.some((x) => x.id === r.node.id)
  if (r.kind === 'section') return !d.phrases.some((x) => x.id === r.node.id)
  const parent = d.days.find((x) => x.id === r.dayId)
  return !!parent && !(parent[LISTS[r.kind]] as { id: string }[]).some((x) => x.id === r.node.id)
}

export function restoreRemoved(d: Draft, r: Removed): Draft {
  if (!canRestore(d, r)) return d
  if (r.kind === 'day') return { ...d, days: insertAt(d.days, r.index, r.node) }
  if (r.kind === 'section') return { ...d, phrases: insertAt(d.phrases, r.index, r.node) }
  const key = LISTS[r.kind]
  return { ...d, days: d.days.map((x) => (x.id === r.dayId ? { ...x, [key]: insertAt(x[key] as unknown[], r.index, r.node) } : x)) }
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRec) : [])

/**
 * A stored draft (localStorage, untrusted) → a Draft whose content went through `normalizeDoc`,
 * keeping the stored ids where they are usable (so `edit/day/:id` still works after a reload).
 * Missing or duplicate ids get fresh ones.
 */
export function normalizeDraft(v: unknown, opts?: { allowData?: boolean }, id: () => string = newId): Draft | null {
  const doc = normalizeDoc(v, opts)
  if (!doc) return null
  const seen = new Set<string>()
  const pick = (r: Rec | undefined): string => {
    const s = r && typeof r.id === 'string' && r.id && !seen.has(r.id) ? r.id : id()
    seen.add(s)
    return s
  }
  const raw = v as Rec
  const rawDays = recs(raw.days)
  const rawSections = recs(raw.phrases)
  return {
    days: doc.days.map((day, i) => {
      const r = rawDays[i]
      const items = recs(r.items)
      const cards = recs(r.cards)
      // normalizeDoc drops unsafe photos; skip the same ones here so ids stay aligned
      const photos = recs(r.photos).filter((p) => safePhotoSrc(typeof p.src === 'string' ? p.src : '', opts) !== null)
      return {
        ...day,
        id: pick(r),
        items: day.items.map((it, j) => ({ ...it, id: pick(items[j]) })),
        cards: day.cards.map((c, j) => ({ ...c, id: pick(cards[j]) })),
        photos: day.photos.map((p, j) => ({ ...p, id: pick(photos[j]) })),
      }
    }),
    phrases: doc.phrases.map((s, i) => {
      const r = rawSections[i]
      const items = recs(r.items)
      return { ...s, id: pick(r), items: s.items.map((p, j) => ({ ...p, id: pick(items[j]) })) }
    }),
  }
}
