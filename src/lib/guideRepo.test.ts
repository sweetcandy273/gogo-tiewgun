import { describe, expect, it } from 'vitest'
import type { GuideDoc } from './guideDoc'
import { GUIDE_ERROR_MESSAGE, GuideSqlMissingError, createLocalGuideApi, guideRpcError, parseRemote, parseSaveResult } from './guideRepo'
import { isNetworkError } from './outbox'
import type { VaultKV } from './vault'
import { VaultAuthError } from './vaultRepo'

function mem(): VaultKV & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}

const TOKEN = 'a'.repeat(64)
const SLUG = 'qingdao-2027'
const doc = (title = 'd'): GuideDoc => ({
  days: [{ label: 'DAY 1', title, transport: '', accent: '#5B6B78', items: [], cards: [], photos: [] }],
  phrases: [],
})

describe('guideRpcError', () => {
  it.each<[string, { code?: string; message?: string }, (e: Error) => void]>([
    ['28000', { code: '28000', message: 'vault_unauthorized' }, (e) => expect(e).toBeInstanceOf(VaultAuthError)],
    ['message only', { message: 'vault_unauthorized' }, (e) => expect(e).toBeInstanceOf(VaultAuthError)],
    ['PGRST202', { code: 'PGRST202', message: 'Could not find the function public.guide_get' }, (e) => {
      expect(e).toBeInstanceOf(GuideSqlMissingError)
      expect(e.message).toBe('ยังไม่ได้รัน SQL 010 (แผนเที่ยว) ใน Supabase')
    }],
    ['42883', { code: '42883', message: 'function guide_save does not exist' }, (e) => expect(e).toBeInstanceOf(GuideSqlMissingError)],
    ['other', { code: '22023', message: 'boom' }, (e) => {
      expect(e).not.toBeInstanceOf(VaultAuthError)
      expect(e).not.toBeInstanceOf(GuideSqlMissingError)
      expect(e.message).toBe(GUIDE_ERROR_MESSAGE) // raw PostgREST text is never shown
      expect(e.message).not.toContain('boom')
      expect((e as Error & { code?: string }).code).toBe('22023')
    }],
    ['network stays recognisable', { code: '', message: 'TypeError: Failed to fetch' }, (e) => expect(isNetworkError(e)).toBe(true)],
  ])('%s', (_n, raw, check) => {
    check(guideRpcError(raw))
  })
})

describe('parsers', () => {
  it.each<[string, unknown, unknown]>([
    ['null', null, null],
    ['row', { version: 3, updated_at: 't', data: { days: [] } }, { version: 3, updated_at: 't', data: { days: [] } }],
    ['bad version', { version: 'x', data: {} }, null],
    ['missing data', { version: 1, updated_at: 't' }, null],
  ])('parseRemote %s', (_n, v, want) => {
    expect(parseRemote(v)).toEqual(want)
  })

  it.each<[string, unknown, unknown]>([
    ['ok', { ok: true, version: 2 }, { ok: true, version: 2 }],
    ['conflict', { ok: false, reason: 'conflict', version: 5 }, { ok: false, reason: 'conflict', version: 5 }],
    ['invalid', { ok: false, reason: 'invalid' }, { ok: false, reason: 'invalid' }],
    ['garbage', 'x', { ok: false, reason: 'invalid' }],
  ])('parseSaveResult %s', (_n, v, want) => {
    expect(parseSaveResult(v)).toEqual(want)
  })
})

describe('createLocalGuideApi (demo, same semantics as 010)', () => {
  it('get is null until the first save; first save with expected 0 gives version 1 (AC-36)', async () => {
    const api = createLocalGuideApi(mem())
    expect(await api.get(SLUG)).toBeNull()
    expect(await api.save(TOKEN, SLUG, doc(), 0)).toEqual({ ok: true, version: 1 })
    const r = await api.get(SLUG)
    expect(r?.version).toBe(1)
    expect(r?.data).toEqual(doc())
    expect(typeof r?.updated_at).toBe('string')
  })

  it('save with the loaded version increments (AC-28)', async () => {
    const api = createLocalGuideApi(mem())
    await api.save(TOKEN, SLUG, doc('a'), 0)
    expect(await api.save(TOKEN, SLUG, doc('b'), 1, 'second')).toEqual({ ok: true, version: 2 })
    expect((await api.get(SLUG))?.data).toEqual(doc('b'))
  })

  it('stale version → conflict with the current version, nothing overwritten (AC-32)', async () => {
    const api = createLocalGuideApi(mem())
    await api.save(TOKEN, SLUG, doc('a'), 0)
    await api.save(TOKEN, SLUG, doc('b'), 1)
    expect(await api.save(TOKEN, SLUG, doc('mine'), 1)).toEqual({ ok: false, reason: 'conflict', version: 2 })
    expect((await api.get(SLUG))?.data).toEqual(doc('b'))
  })

  it('expected ≠ 0 with no row → conflict version 0', async () => {
    const api = createLocalGuideApi(mem())
    expect(await api.save(TOKEN, SLUG, doc(), 3)).toEqual({ ok: false, reason: 'conflict', version: 0 })
  })

  it('> 400 kB or a non-doc → invalid (AC-31)', async () => {
    const api = createLocalGuideApi(mem())
    const big = doc('x'.repeat(400_001))
    expect(await api.save(TOKEN, SLUG, big, 0)).toEqual({ ok: false, reason: 'invalid' })
    expect(await api.save(TOKEN, SLUG, { days: 1 } as unknown as GuideDoc, 0)).toEqual({ ok: false, reason: 'invalid' })
    expect(await api.get(SLUG)).toBeNull()
  })

  it('a bad token → VaultAuthError on every write/history call (AC-11)', async () => {
    const api = createLocalGuideApi(mem())
    await expect(api.save('', SLUG, doc(), 0)).rejects.toBeInstanceOf(VaultAuthError)
    await expect(api.historyList('nope', SLUG)).rejects.toBeInstanceOf(VaultAuthError)
    await expect(api.historyGet('nope', SLUG, 1)).rejects.toBeInstanceOf(VaultAuthError)
  })

  it('history: newest first, capped at 30, note kept (≤200 chars) (AC-29)', async () => {
    let t = Date.parse('2027-01-01T00:00:00Z')
    const api = createLocalGuideApi(mem(), () => (t += 1000))
    for (let v = 0; v < 33; v++) expect(await api.save(TOKEN, SLUG, doc(`v${v + 1}`), v, v === 32 ? 'n'.repeat(250) : `note ${v + 1}`)).toEqual({ ok: true, version: v + 1 })
    const list = await api.historyList(TOKEN, SLUG)
    expect(list).toHaveLength(30)
    expect(list[0].version).toBe(33)
    expect(list[29].version).toBe(4)
    expect(list[0].note).toHaveLength(200)
    expect(list[1]).toEqual({ version: 32, saved_at: new Date(Date.parse('2027-01-01T00:00:00Z') + 32_000).toISOString(), note: 'note 32' })
    expect(Object.keys(list[0]).sort()).toEqual(['note', 'saved_at', 'version'])
  })

  it('historyGet returns the old payload, or null; restore = save it as a new version (AC-30)', async () => {
    const api = createLocalGuideApi(mem())
    await api.save(TOKEN, SLUG, doc('a'), 0)
    await api.save(TOKEN, SLUG, doc('b'), 1)
    const old = await api.historyGet(TOKEN, SLUG, 1)
    expect(old).toEqual(doc('a'))
    expect(await api.historyGet(TOKEN, SLUG, 99)).toBeNull()
    expect(await api.save(TOKEN, SLUG, old as GuideDoc, 2, 'restore v1')).toEqual({ ok: true, version: 3 })
    expect((await api.historyList(TOKEN, SLUG)).map((h) => h.version)).toEqual([3, 2, 1])
    expect((await api.get(SLUG))?.data).toEqual(doc('a'))
  })

  it('note is null when not given; slugs are separate', async () => {
    const api = createLocalGuideApi(mem())
    await api.save(TOKEN, SLUG, doc(), 0)
    expect((await api.historyList(TOKEN, SLUG))[0].note).toBeNull()
    expect(await api.get('other')).toBeNull()
    expect(await api.historyList(TOKEN, 'other')).toEqual([])
  })

  it('returned data is a copy (mutating it does not change the store)', async () => {
    const api = createLocalGuideApi(mem())
    await api.save(TOKEN, SLUG, doc('a'), 0)
    const r = await api.get(SLUG)
    ;(r!.data as GuideDoc).days[0].title = 'hacked'
    expect(((await api.get(SLUG))!.data as GuideDoc).days[0].title).toBe('a')
  })
})
