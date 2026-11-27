import { normalizeDoc, type GuideDoc } from './guideDoc'
import { normalizeDraft, type Draft } from './guideEdit'
import type { VaultKV } from './vault'

/**
 * Per-device copies of the plan (best-effort: blocked or full storage never breaks the page).
 *   gogo-guide-<slug>        last plan fetched from guide_get (offline source, AC-03)
 *   gogo-guide-draft-<slug>  unsaved editor draft (survives reloads / failed saves)
 * Both are untrusted on read and go through normalizeDoc / normalizeDraft.
 */

export interface CachedGuide { version: number; savedAt: number; data: GuideDoc }
export interface StoredDraft { baseVersion: number; draft: Draft; savedAt: number }
type Opts = { allowData?: boolean }

const cacheKey = (slug: string) => `gogo-guide-${slug}`
const draftKey = (slug: string) => `gogo-guide-draft-${slug}`
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

function readJson(kv: VaultKV, key: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(kv.getItem(key) ?? 'null')
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch { return null }
}

function writeJson(kv: VaultKV, key: string, v: unknown): boolean {
  try { kv.setItem(key, JSON.stringify(v)); return true } catch { return false }
}

function remove(kv: VaultKV, key: string): void {
  try { kv.removeItem(key) } catch { /* ignore */ }
}

export function readGuideCache(slug: string, kv: VaultKV = localStorage, opts?: Opts): CachedGuide | null {
  const v = readJson(kv, cacheKey(slug))
  if (!v || !isVersion(v.version) || typeof v.savedAt !== 'number') return null
  const data = normalizeDoc(v.data, opts)
  return data ? { version: v.version, savedAt: v.savedAt, data } : null
}

export function writeGuideCache(slug: string, version: number, data: GuideDoc, kv: VaultKV = localStorage, now = Date.now()): void {
  writeJson(kv, cacheKey(slug), { version, savedAt: now, data } satisfies CachedGuide)
}

export function clearGuideCache(slug: string, kv: VaultKV = localStorage): void {
  remove(kv, cacheKey(slug))
}

export function readDraft(slug: string, kv: VaultKV = localStorage, opts?: Opts): StoredDraft | null {
  const v = readJson(kv, draftKey(slug))
  if (!v || !isVersion(v.baseVersion) || typeof v.savedAt !== 'number') return null
  const draft = normalizeDraft(v.draft, opts)
  return draft ? { baseVersion: v.baseVersion, draft, savedAt: v.savedAt } : null
}

/** false when storage is blocked or full (the caller may warn that the draft is not kept). */
export function writeDraft(slug: string, d: StoredDraft, kv: VaultKV = localStorage): boolean {
  return writeJson(kv, draftKey(slug), d)
}

export function clearDraft(slug: string, kv: VaultKV = localStorage): void {
  remove(kv, draftKey(slug))
}
