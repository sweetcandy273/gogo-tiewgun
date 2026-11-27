import { ref, shallowRef, toValue, watch, type MaybeRefOrGetter, type Ref, type ShallowRef } from 'vue'
import type { Guide } from '../trips/registry'
import { guides as bundledGuides } from '../trips/registry'
import { materializeDoc, mergeGuide, normalizeDoc, normalizeDocReport, type GuideDoc } from './guideDoc'
import { clearGuideCache, readGuideCache, writeGuideCache, type CachedGuide } from './guideCache'
import { guideApi, GuideSqlMissingError, type GuideApi, type GuideRemote } from './guideRepo'
import { isNetworkError } from './outbox'
import { isDemo } from './supabase'
import type { VaultKV } from './vault'

/**
 * Loads the trip plan: stored doc (guide_get) → localStorage cache → bundled guide.json.
 * Every doc passes normalizeDoc here (the one sanitize boundary), so ctx.guide only ever holds sanitized HTML.
 */

export type GuideSource = 'remote' | 'cache' | 'bundled'
export interface GuideMeta {
  /** version the shown plan is based on (0 = nothing stored yet); the editor saves with this as expected_version */
  version: number
  source: GuideSource
  /** Thai message for the editor (SQL missing, broken stored doc, unexpected server error); null when fine/offline */
  error: string | null
  /** a guide_get is in flight */
  loading: boolean
  /** entries/keys of the stored plan dropped by normalizeDoc on load (the next save would make that permanent); absent = 0 */
  dropped?: number
}

export type FetchOutcome = { remote: GuideRemote } | { error: unknown }

export interface ResolvedGuide {
  doc: GuideDoc
  version: number
  source: GuideSource
  error?: string
  /** see GuideMeta.dropped */
  dropped?: number
  /** what to do with the local cache afterwards */
  cache: 'write' | 'clear' | 'keep'
}

export const SQL_MISSING_MESSAGE = new GuideSqlMissingError().message
export const LOAD_FAILED_MESSAGE = 'โหลดแผนจากระบบไม่ได้'
export const BROKEN_DOC_MESSAGE = 'แผนที่บันทึกไว้ในระบบอ่านไม่ได้ แสดงแผนเดิมแทน'

interface Opts { allowData?: boolean }

/** The bundled plan as a stored doc (explicit city/date/tz), normalized like any other source. */
export function bundledDoc(base: Guide, opts?: Opts): GuideDoc {
  const d = materializeDoc(base)
  // bundled data is trusted, but run it through the same boundary; fall back to the raw doc if it ever fails
  return normalizeDoc(d, opts) ?? d
}

/** Pure: which doc/version to show for a guide_get outcome and the cached copy (already normalized by readGuideCache). */
export function resolveGuide(base: Guide, outcome: FetchOutcome, cache: CachedGuide | null, opts?: Opts): ResolvedGuide {
  if ('remote' in outcome) {
    const remote = outcome.remote
    if (remote === null) return { doc: bundledDoc(base, opts), version: 0, source: 'bundled', cache: 'clear' }
    const rep = normalizeDocReport(remote.data, opts)
    if (rep) return { doc: rep.doc, version: remote.version, source: 'remote', cache: 'write', ...(rep.dropped ? { dropped: rep.dropped } : {}) }
    // stored row is unreadable: show the bundled plan but keep its version so a save can replace it
    return { doc: bundledDoc(base, opts), version: remote.version, source: 'bundled', error: BROKEN_DOC_MESSAGE, cache: 'clear' }
  }
  const e = outcome.error
  if (e instanceof GuideSqlMissingError) {
    return { doc: bundledDoc(base, opts), version: 0, source: 'bundled', error: SQL_MISSING_MESSAGE, cache: 'keep' }
  }
  const r: ResolvedGuide = cache
    ? { doc: cache.data, version: cache.version, source: 'cache', cache: 'keep' }
    : { doc: bundledDoc(base, opts), version: 0, source: 'bundled', cache: 'keep' }
  if (!isNetworkError(e)) {
    console.warn('guide_get', (e as { code?: string } | null)?.code ?? '')
    r.error = LOAD_FAILED_MESSAGE // never the raw server text
  }
  return r
}

export interface GuideLoaderDeps {
  api?: GuideApi
  kv?: VaultKV
  guides?: Record<string, Guide>
  /** data: image URLs allowed (demo mode only) */
  allowData?: boolean
}

export interface GuideLoader {
  guide: Readonly<ShallowRef<Guide | null>>
  meta: Readonly<Ref<GuideMeta>>
  /** after a successful guide_save: show `data` as `version` and cache it. false (nothing changed) if data fails normalizeDoc. */
  applySaved(data: GuideDoc, version: number): boolean
  /** fetch guide_get again (e.g. "โหลดล่าสุด" after a conflict); resolves when the guide/meta are updated */
  reloadGuide(): Promise<void>
}

/** localStorage that never throws (blocked storage / private mode). */
const safeKV: VaultKV = {
  getItem: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  setItem: (k, v) => { try { localStorage.setItem(k, v) } catch { /* quota / blocked */ } },
  removeItem: (k) => { try { localStorage.removeItem(k) } catch { /* ignore */ } },
}

/** Reactive plan for one trip; re-loads when the slug changes. Call inside a component setup or an effect scope. */
export function useGuideLoader(slug: MaybeRefOrGetter<string>, deps: GuideLoaderDeps = {}): GuideLoader {
  const api = deps.api ?? guideApi
  const kv = deps.kv ?? safeKV
  const all = deps.guides ?? bundledGuides
  const opts: Opts = { allowData: deps.allowData ?? isDemo }

  const guide = shallowRef<Guide | null>(null)
  const meta = ref<GuideMeta>({ version: 0, source: 'bundled', error: null, loading: false })
  let run = 0 // bumps on every load/applySaved so a late answer never overwrites newer state

  function show(base: Guide, doc: GuideDoc, m: Omit<GuideMeta, 'loading'>, loading: boolean) {
    guide.value = mergeGuide(base, doc)
    meta.value = { ...m, loading }
  }

  async function fetchRemote(s: string, base: Guide, id: number): Promise<void> {
    let outcome: FetchOutcome
    try { outcome = { remote: await api.get(s) } } catch (error) { outcome = { error } }
    if (id !== run) return
    const r = resolveGuide(base, outcome, readGuideCache(s, kv, opts), opts)
    show(base, r.doc, { version: r.version, source: r.source, error: r.error ?? null, ...(r.dropped ? { dropped: r.dropped } : {}) }, false)
    if (r.cache === 'write') writeGuideCache(s, r.version, r.doc, kv)
    else if (r.cache === 'clear') clearGuideCache(s, kv)
  }

  /** first paint straight from cache/bundled (no spinner), then one guide_get */
  function load(s: string): Promise<void> {
    const id = ++run
    const base = all[s]
    if (!base) {
      guide.value = null
      meta.value = { version: 0, source: 'bundled', error: null, loading: false }
      return Promise.resolve()
    }
    const cache = readGuideCache(s, kv, opts)
    if (cache) show(base, cache.data, { version: cache.version, source: 'cache', error: null }, true)
    else show(base, bundledDoc(base, opts), { version: 0, source: 'bundled', error: null }, true)
    return fetchRemote(s, base, id)
  }

  function applySaved(data: GuideDoc, version: number): boolean {
    const s = toValue(slug)
    const base = all[s]
    const doc = base ? normalizeDoc(data, opts) : null
    if (!base || !doc) return false
    run++ // a guide_get still in flight is older than this save
    show(base, doc, { version, source: 'remote', error: null }, false)
    writeGuideCache(s, version, doc, kv)
    return true
  }

  function reloadGuide(): Promise<void> {
    const s = toValue(slug)
    const base = all[s]
    if (!base) return Promise.resolve()
    const id = ++run
    meta.value = { ...meta.value, loading: true }
    return fetchRemote(s, base, id)
  }

  watch(() => toValue(slug), (s) => { void load(s) }, { immediate: true })

  return { guide, meta, applySaved, reloadGuide }
}
