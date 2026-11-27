import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { materializeDoc, normalizeDoc, type GuideDoc } from './guideDoc'
import { readGuideCache, writeGuideCache, type CachedGuide } from './guideCache'
import { createLocalGuideApi, GuideSqlMissingError, type GuideApi, type GuideRemote } from './guideRepo'
import { LOAD_FAILED_MESSAGE, SQL_MISSING_MESSAGE, bundledDoc, resolveGuide, useGuideLoader } from './useGuide'
import type { VaultKV } from './vault'
import { guides, type Guide } from '../trips/registry'

const base: Guide = guides['qingdao-2027']
const bundled = normalizeDoc(materializeDoc(base)) as GuideDoc

function memKV(): VaultKV & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v) },
    removeItem: (k) => { store.delete(k) },
  }
}

/** A stored doc that differs from the bundled one (first day renamed, one day only). */
function storedDoc(title = 'วันแก้ไข'): GuideDoc {
  const d = structuredClone(bundled)
  d.days = [{ ...d.days[0], title }]
  return d
}

const TOKEN = 'a'.repeat(64)

describe('bundledDoc', () => {
  it('is the normalized materialized bundled plan, unchanged by normalize (AC-01/37)', () => {
    expect(bundledDoc(base)).toEqual(bundled)
    expect(bundledDoc(base)).toEqual(materializeDoc(base))
    expect(bundledDoc(base).days.every((d) => typeof d.tz === 'string')).toBe(true)
  })
})

describe('resolveGuide', () => {
  const cache: CachedGuide = { version: 3, savedAt: 1, data: storedDoc('จากแคช') }

  it('row: uses the stored doc and version, asks to write the cache (AC-02)', () => {
    const remote: GuideRemote = { version: 5, updated_at: 'x', data: storedDoc('จากเซิร์ฟเวอร์') }
    const r = resolveGuide(base, { remote }, cache)
    expect(r.source).toBe('remote')
    expect(r.version).toBe(5)
    expect(r.doc.days[0].title).toBe('จากเซิร์ฟเวอร์')
    expect(r.cache).toBe('write')
    expect(r.error).toBeUndefined()
  })

  it('row: sanitizes the stored HTML (normalizeDoc at the boundary, AC-38)', () => {
    const data = storedDoc()
    data.days[0].items[0].title = 'ok<script>alert(1)</script><img src=x onerror=alert(1)>'
    const r = resolveGuide(base, { remote: { version: 1, updated_at: '', data } }, null)
    expect(r.doc.days[0].items[0].title).not.toMatch(/<script|<img/i) // escaped to text, nothing executable
  })

  it('row: reports how much normalization dropped (review L1), nothing when clean', () => {
    const clean = resolveGuide(base, { remote: { version: 1, updated_at: '', data: storedDoc() } }, null)
    expect(clean.dropped).toBeUndefined()
    const data = storedDoc() as unknown as { days: { photos: unknown[] }[] }
    data.days[0].photos = [{ src: 'https://evil.example/x.jpg', caption: '' }, 'junk']
    const r = resolveGuide(base, { remote: { version: 1, updated_at: '', data } }, null)
    expect(r.dropped).toBe(2)
  })

  it('row with a broken doc: bundled plan, remote version kept, error shown, cache cleared', () => {
    const r = resolveGuide(base, { remote: { version: 7, updated_at: '', data: { days: 'nope' } } }, cache)
    expect(r.source).toBe('bundled')
    expect(r.version).toBe(7)
    expect(r.doc).toEqual(bundled)
    expect(r.error).toBeTruthy()
    expect(r.cache).toBe('clear')
  })

  it('null (no row yet): bundled plan, version 0, cache cleared, no error (AC-01)', () => {
    const r = resolveGuide(base, { remote: null }, cache)
    expect(r).toEqual({ doc: bundled, version: 0, source: 'bundled', cache: 'clear' })
  })

  it('network error with a cache: the cached plan and its version (AC-03)', () => {
    const r = resolveGuide(base, { error: new TypeError('Failed to fetch') }, cache)
    expect(r.source).toBe('cache')
    expect(r.version).toBe(3)
    expect(r.doc.days[0].title).toBe('จากแคช')
    expect(r.cache).toBe('keep')
    expect(r.error).toBeUndefined()
  })

  it('network error without a cache: bundled plan, version 0 (AC-04)', () => {
    const r = resolveGuide(base, { error: new TypeError('Failed to fetch') }, null)
    expect(r).toEqual({ doc: bundled, version: 0, source: 'bundled', cache: 'keep' })
  })

  it('SQL missing: bundled plan with the "run SQL 010" error, even with a cache (AC-05)', () => {
    const r = resolveGuide(base, { error: new GuideSqlMissingError() }, cache)
    expect(r.source).toBe('bundled')
    expect(r.doc).toEqual(bundled)
    expect(r.version).toBe(0)
    expect(r.error).toBe(SQL_MISSING_MESSAGE)
    expect(r.error).toContain('ยังไม่ได้รัน SQL 010')
  })

  it('other server error: falls back like offline and reports a friendly message (never the server text)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = resolveGuide(base, { error: Object.assign(new Error('boom'), { code: 'XX000' }) }, cache)
    expect(r.source).toBe('cache')
    expect(r.error).toBe(LOAD_FAILED_MESSAGE)
    expect(r.error).not.toContain('boom')
    expect(warn).toHaveBeenCalledWith('guide_get', 'XX000')
    warn.mockRestore()
  })
})

describe('useGuideLoader', () => {
  function setup(api: GuideApi, kv = memKV(), slug = ref('qingdao-2027')) {
    const scope = effectScope()
    const loader = scope.run(() => useGuideLoader(slug, { api, kv, guides }))!
    return { loader, kv, slug, scope }
  }
  const flush = async () => { for (let i = 0; i < 5; i++) { await Promise.resolve(); await nextTick() } }

  it('first paint from cache, then swaps to the remote doc and caches it (1 get call)', async () => {
    const kv = memKV()
    writeGuideCache('qingdao-2027', 2, storedDoc('แคช'), kv)
    let resolve!: (v: GuideRemote) => void
    const get = vi.fn(() => new Promise<GuideRemote>((r) => { resolve = r }))
    const api = { ...createLocalGuideApi(memKV()), get }
    const { loader, scope } = setup(api, kv)
    expect(loader.guide.value?.days[0].title).toBe('แคช')
    expect(loader.meta.value).toMatchObject({ version: 2, source: 'cache', loading: true })
    resolve({ version: 4, updated_at: '', data: storedDoc('ใหม่') })
    await flush()
    expect(get).toHaveBeenCalledTimes(1)
    expect(loader.guide.value?.days[0].title).toBe('ใหม่')
    expect(loader.guide.value?.hero).toEqual(base.hero) // code parts stay from index.ts (AC-02)
    expect(loader.meta.value).toMatchObject({ version: 4, source: 'remote', loading: false, error: null })
    expect(readGuideCache('qingdao-2027', kv)?.version).toBe(4)
    scope.stop()
  })

  it('unknown slug: no guide and no call', async () => {
    const get = vi.fn()
    const api = { ...createLocalGuideApi(memKV()), get }
    const { loader, scope } = setup(api, memKV(), ref('nope'))
    await flush()
    expect(loader.guide.value).toBeNull()
    expect(get).not.toHaveBeenCalled()
    scope.stop()
  })

  it('applySaved swaps the guide, sets the version and writes the cache', async () => {
    const kv = memKV()
    const { loader, scope } = setup(createLocalGuideApi(memKV()), kv)
    await flush()
    expect(loader.meta.value.version).toBe(0)
    const before = loader.guide.value
    const saved = storedDoc('บันทึกแล้ว')
    saved.days[0].items[0].title = 'x<script>y()</script>'
    expect(loader.applySaved(saved, 1)).toBe(true)
    expect(loader.guide.value).not.toBe(before)
    expect(loader.guide.value?.days[0].title).toBe('บันทึกแล้ว')
    expect(loader.guide.value?.days[0].items[0].title).not.toContain('<script')
    expect(loader.meta.value).toMatchObject({ version: 1, source: 'remote', error: null })
    expect(readGuideCache('qingdao-2027', kv)?.data.days[0].title).toBe('บันทึกแล้ว')
    expect(loader.applySaved({ nope: true } as unknown as GuideDoc, 2)).toBe(false)
    expect(loader.meta.value.version).toBe(1)
    scope.stop()
  })

  it('applySaved wins over a guide_get still in flight', async () => {
    let resolve!: (v: GuideRemote) => void
    const get = vi.fn(() => new Promise<GuideRemote>((r) => { resolve = r }))
    const { loader, scope } = setup({ ...createLocalGuideApi(memKV()), get })
    loader.applySaved(storedDoc('บันทึก'), 6)
    resolve({ version: 5, updated_at: '', data: storedDoc('เก่า') })
    await flush()
    expect(loader.meta.value.version).toBe(6)
    expect(loader.guide.value?.days[0].title).toBe('บันทึก')
    scope.stop()
  })

  it('reloadGuide fetches again and picks up a newer version', async () => {
    const api = createLocalGuideApi(memKV())
    const { loader, scope } = setup(api)
    await flush()
    expect(loader.meta.value.version).toBe(0)
    const r = await api.save(TOKEN, 'qingdao-2027', storedDoc('อีกเครื่อง'), 0)
    expect(r.ok).toBe(true)
    await loader.reloadGuide()
    expect(loader.meta.value.version).toBe(1)
    expect(loader.guide.value?.days[0].title).toBe('อีกเครื่อง')
    scope.stop()
  })

  it('a slow answer for an old slug never overwrites the new one', async () => {
    let resolveOld!: (v: GuideRemote) => void
    const get = vi.fn((slug: string) => slug === 'qingdao-2027'
      ? new Promise<GuideRemote>((r) => { resolveOld = r })
      : Promise.resolve(null))
    const api = { ...createLocalGuideApi(memKV()), get }
    const { loader, slug, scope } = setup(api)
    slug.value = 'nope'
    await flush()
    resolveOld({ version: 9, updated_at: '', data: storedDoc() })
    await flush()
    expect(loader.guide.value).toBeNull()
    expect(loader.meta.value.version).toBe(0)
    scope.stop()
  })
})
