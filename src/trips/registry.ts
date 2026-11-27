import qingdao from './qingdao-2027'

export interface DayItem {
  time: string
  /** sanitized HTML: always `sanitizeRich` output once it went through `normalizeDoc` (lib/guideDoc.ts) */
  title: string
  /** sanitized HTML (same rule as title) */
  body: string
  zh: string[]
  tags: { kind: string; text: string }[]
  minor: boolean
  /** UTC offset when it differs from the day's, e.g. '+07:00' before leaving Thailand */
  tz?: string
}
export interface Day {
  label: string
  title: string
  transport: string
  accent: string
  /** Amap city hint, e.g. '青岛' */
  city?: string
  /** YYYY-MM-DD of the first item — enables the "now" card */
  date?: string
  /** UTC offset of the day's times (default '+08:00') */
  tz?: string
  items: DayItem[]
  cards: DayCard[]
  photos: DayPhoto[]
}
/** title is plain text, body is sanitized HTML */
export interface DayCard { title: string; body: string; zh: string[] }
/** src must pass `safePhotoSrc` (lib/guideDoc.ts) */
export interface DayPhoto { src: string; caption: string }
export interface Phrase { meaning: string; zh: string; pinyin: string; read: string }

/** Optional hand-written guide for a trip (itinerary, phrases, info). Keyed by trips.slug. */
export interface Guide {
  hero: { src: string; alt: string; kicker: string; title: string; sub: string; departAt?: string }
  /** default Amap city hint for the trip */
  amapCity?: string
  days: Day[]
  /** grid = compact tiles (numbers etc.); note = tip under the heading */
  phrases: { section: string; items: Phrase[]; grid?: boolean; note?: string }[]
  drinks?: readonly (readonly [string, string, string])[]
  flights: { leg: string; date: string; no: string; route: string; time: string }[]
  flightsTitle?: string
  bookingNote?: string
  hotels: { city: string; amapCity?: string; name: string; zh: string; address: string; phones: string[]; note: string; photo?: string }[]
  emergency: { label: string; value: string }[]
  checklist: string[]
  budget: { item: string; thb: string; status: 'ok' | 'est' }[]
  budgetTotal: string
  budgetNote: string
}

export type PhraseSection = Guide['phrases'][number]

export const guides: Record<string, Guide> = {
  'qingdao-2027': qingdao,
}
