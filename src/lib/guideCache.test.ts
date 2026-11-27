import { describe, expect, it } from 'vitest'
import type { GuideDoc } from './guideDoc'
import { clearDraft, clearGuideCache, readDraft, readGuideCache, writeDraft, writeGuideCache } from './guideCache'
import { toDraft } from './guideEdit'
import type { VaultKV } from './vault'

function mem(init?: Record<string, string>): VaultKV & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(init ?? {}))
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}
const throwing: VaultKV = {
  getItem: () => { throw new Error('blocked') },
  setItem: () => { throw new DOMException('full', 'QuotaExceededError') },
  removeItem: () => { throw new Error('blocked') },
}

const doc: GuideDoc = {
  days: [{
    label: 'DAY 1', title: 'd', transport: '', accent: '#5B6B78', city: '青岛', date: '2027-01-14', tz: '+08:00',
    items: [{ time: '09:30', title: 'A', body: '', zh: [], tags: [], minor: false }], cards: [], photos: [],
  }],
  phrases: [],
}
const SLUG = 'qingdao-2027'
const NOW = 1_800_000_000_000

describe('guide cache (AC-03, AC-04)', () => {
  it('round-trips with version and savedAt under gogo-guide-<slug>', () => {
    const kv = mem()
    writeGuideCache(SLUG, 4, doc, kv, NOW)
    expect([...kv.data.keys()]).toEqual(['gogo-guide-qingdao-2027'])
    expect(readGuideCache(SLUG, kv)).toEqual({ version: 4, savedAt: NOW, data: doc })
  })

  it.each([
    ['missing', undefined],
    ['corrupt json', '{oops'],
    ['not an object', '"x"'],
    ['no version', JSON.stringify({ savedAt: NOW, data: doc })],
    ['bad version', JSON.stringify({ version: -1, savedAt: NOW, data: doc })],
    ['no data', JSON.stringify({ version: 1, savedAt: NOW })],
    ['data not a doc', JSON.stringify({ version: 1, savedAt: NOW, data: { days: 1 } })],
  ])('returns null for %s', (_n, raw) => {
    const kv = mem(raw === undefined ? {} : { [`gogo-guide-${SLUG}`]: raw })
    expect(readGuideCache(SLUG, kv)).toBeNull()
  })

  it('normalizes what it reads (cache is untrusted)', () => {
    const evil = { ...doc, days: [{ ...doc.days[0], items: [{ ...doc.days[0].items[0], body: '<script>x</script>' }] }] }
    const kv = mem({ [`gogo-guide-${SLUG}`]: JSON.stringify({ version: 2, savedAt: NOW, data: evil }) })
    expect(readGuideCache(SLUG, kv)!.data.days[0].items[0].body).toBe('&lt;script&gt;x&lt;/script&gt;')
  })

  it('data: photos only survive with allowData (demo)', () => {
    const d = { ...doc, days: [{ ...doc.days[0], photos: [{ src: 'data:image/jpeg;base64,AAAA', caption: '' }] }] }
    const kv = mem()
    writeGuideCache(SLUG, 1, d, kv, NOW)
    expect(readGuideCache(SLUG, kv)!.data.days[0].photos).toEqual([])
    expect(readGuideCache(SLUG, kv, { allowData: true })!.data.days[0].photos).toHaveLength(1)
  })

  it('clear removes it', () => {
    const kv = mem()
    writeGuideCache(SLUG, 1, doc, kv, NOW)
    clearGuideCache(SLUG, kv)
    expect(readGuideCache(SLUG, kv)).toBeNull()
  })

  it('a throwing / full storage never throws', () => {
    expect(() => writeGuideCache(SLUG, 1, doc, throwing)).not.toThrow()
    expect(readGuideCache(SLUG, throwing)).toBeNull()
    expect(() => clearGuideCache(SLUG, throwing)).not.toThrow()
  })
})

describe('draft storage', () => {
  it('round-trips under gogo-guide-draft-<slug>, keeping ids', () => {
    const kv = mem()
    const draft = toDraft(doc)
    writeDraft(SLUG, { baseVersion: 3, draft, savedAt: NOW }, kv)
    expect([...kv.data.keys()]).toEqual(['gogo-guide-draft-qingdao-2027'])
    expect(readDraft(SLUG, kv)).toEqual({ baseVersion: 3, draft, savedAt: NOW })
  })

  it('sanitizes a tampered draft', () => {
    const draft = toDraft(doc)
    draft.days[0].items[0].title = '<img src=x onerror=alert(1)>'
    const kv = mem()
    writeDraft(SLUG, { baseVersion: 0, draft, savedAt: NOW }, kv)
    expect(readDraft(SLUG, kv)!.draft.days[0].items[0].title).not.toContain('<img')
  })

  it.each([
    ['missing', undefined],
    ['corrupt', '{'],
    ['bad baseVersion', JSON.stringify({ baseVersion: 'x', savedAt: NOW, draft: { days: [], phrases: [] } })],
    ['bad draft', JSON.stringify({ baseVersion: 0, savedAt: NOW, draft: null })],
  ])('returns null for %s', (_n, raw) => {
    const kv = mem(raw === undefined ? {} : { [`gogo-guide-draft-${SLUG}`]: raw })
    expect(readDraft(SLUG, kv)).toBeNull()
  })

  it('clear, and a throwing storage never throws', () => {
    const kv = mem()
    writeDraft(SLUG, { baseVersion: 0, draft: toDraft(doc), savedAt: NOW }, kv)
    clearDraft(SLUG, kv)
    expect(readDraft(SLUG, kv)).toBeNull()
    expect(writeDraft(SLUG, { baseVersion: 0, draft: toDraft(doc), savedAt: NOW }, throwing)).toBe(false)
    expect(readDraft(SLUG, throwing)).toBeNull()
    expect(() => clearDraft(SLUG, throwing)).not.toThrow()
  })

  it('writeDraft reports success', () => {
    expect(writeDraft(SLUG, { baseVersion: 0, draft: toDraft(doc), savedAt: NOW }, mem())).toBe(true)
  })
})
