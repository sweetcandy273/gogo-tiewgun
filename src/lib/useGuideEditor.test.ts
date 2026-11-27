import { describe, expect, it, vi } from 'vitest'
import type { GuideDoc } from './guideDoc'
import { readDraft, writeDraft } from './guideCache'
import { toDraft, type Draft } from './guideEdit'
import { createLocalGuideApi, GuideSqlMissingError, type GuideApi } from './guideRepo'
import { readQueue } from './outbox'
import { EDITOR_MESSAGES, useGuideEditor, type GuideEditorDeps } from './useGuideEditor'
import { useVaultToken } from './useVaultToken'
import type { VaultKV } from './vault'
import { VaultAuthError } from './vaultRepo'

function mem(): VaultKV & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}

const TOKEN = 'a'.repeat(64)
const YEAR = new Date(Date.now() + 365 * 86_400_000).toISOString()

let n = 0
/** unique slug per test: editor and token state are module-level per slug */
const slug = () => `ge${++n}`

type Item = GuideDoc['days'][number]['items'][number]
const item = (time: string, title: string, extra: Partial<Item> = {}): Item => ({ time, title, body: '', zh: [], tags: [], minor: false, ...extra })
const day = (title: string, extra: Partial<GuideDoc['days'][number]> = {}): GuideDoc['days'][number] => ({
  label: 'DAY 1', title, transport: '', accent: '#5B6B78', city: 'Qingdao', date: '2027-04-01', tz: '+08:00',
  items: [item('09:00', 'Walk', { body: 'by the sea' })], cards: [], photos: [], ...extra,
})
const bundled = (): GuideDoc => ({
  days: [day('Arrive', { tz: '+07:00', items: [item('06:00', 'Fly', { tz: '+07:00' })] }), day('Old town')],
  phrases: [{ section: 'Food', items: [{ meaning: 'no veg', zh: '不要蔬菜', pinyin: 'bu yao shucai', read: '' }] }],
})

interface Setup {
  s: string
  kv: ReturnType<typeof mem>
  api: GuideApi
  saved: { version: number; data: GuideDoc }[]
  state: { doc: GuideDoc; version: number }
  deps: GuideEditorDeps
}

function setup(opts: { token?: boolean; api?: GuideApi; online?: boolean; doc?: GuideDoc; version?: number } = {}): Setup {
  const s = slug()
  const kv = mem()
  if (opts.token !== false) kv.data.set(`gogo-vault-${s}`, JSON.stringify({ token: TOKEN, expires_at: YEAR }))
  const api = opts.api ?? createLocalGuideApi(kv, () => 1_700_000_000_000)
  const saved: Setup['saved'] = []
  const state = { doc: opts.doc ?? bundled(), version: opts.version ?? 0 }
  const vault = useVaultToken(s, { kv, api: { unlock: async () => ({ ok: true, token: TOKEN, expires_at: YEAR }) }, online: () => true })
  const deps: GuideEditorDeps = {
    base: () => state.doc,
    version: () => state.version,
    onSaved: (version, data) => { saved.push({ version, data }); state.doc = data; state.version = version },
    api, kv, vault,
    online: () => opts.online ?? true,
    now: () => 42,
  }
  return { s, kv, api, saved, state, deps }
}

const retitle = (t: string) => (d: Draft): Draft => ({ ...d, days: d.days.map((x, i) => (i === 0 ? { ...x, title: t } : x)) })

describe('useGuideEditor: start and draft', () => {
  it('starts clean from the base doc and version', () => {
    const t = setup({ version: 3 })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    expect(ed.dirty.value).toBe(false)
    expect(ed.baseVersion.value).toBe(3)
    expect(ed.draft.value.days.map((d) => d.title)).toEqual(['Arrive', 'Old town'])
    expect(ed.draft.value.days[0].id).toBeTruthy()
    expect(ed.bytes.value).toBeGreaterThan(0)
    expect(ed.errors.value).toEqual([])
  })

  it('update marks dirty and persists the draft on every change', () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('A'))
    expect(ed.dirty.value).toBe(true)
    expect(readDraft(t.s, t.kv)?.draft.days[0].title).toBe('A')
    ed.update(retitle('B'))
    const stored = readDraft(t.s, t.kv)
    expect(stored?.draft.days[0].title).toBe('B')
    expect(stored?.baseVersion).toBe(0)
    expect(stored?.savedAt).toBe(42)
    expect(ed.draftStored.value).toBe(true)
  })

  it('reports when the draft cannot be stored', () => {
    const t = setup()
    const full: VaultKV = { ...t.kv, setItem: (k, v) => { if (k.startsWith('gogo-guide-draft-')) throw new Error('quota'); t.kv.setItem(k, v) } }
    const ed = useGuideEditor(t.s, { ...t.deps, kv: full })
    ed.start()
    ed.update(retitle('A'))
    expect(ed.draftStored.value).toBe(false)
    expect(ed.dirty.value).toBe(true)
  })

  it('the store is shared per slug (survives navigation) and start keeps a dirty draft', () => {
    const t = setup()
    const a = useGuideEditor(t.s, t.deps)
    a.start()
    a.update(retitle('A'))
    const b = useGuideEditor(t.s, t.deps)
    b.start()
    expect(b.dirty.value).toBe(true)
    expect(b.draft.value.days[0].title).toBe('A')
    expect(b.draft).toBe(a.draft)
  })

  it('start resumes a stored draft with the same base version (after a reload)', () => {
    const t = setup({ version: 2 })
    const d = toDraft(bundled())
    d.days[0].title = 'Resumed'
    writeDraft(t.s, { baseVersion: 2, draft: d, savedAt: 1 }, t.kv)
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    expect(ed.dirty.value).toBe(true)
    expect(ed.resumed.value).toBe(true)
    expect(ed.draft.value.days[0].title).toBe('Resumed')
    expect(ed.draft.value.days[0].id).toBe(d.days[0].id)
    expect(ed.conflict.value).toBeNull()
  })

  it('a stored draft from an older version is resumed but flagged as a conflict', () => {
    const t = setup({ version: 5 })
    const d = toDraft(bundled())
    d.days[0].title = 'Old edit'
    writeDraft(t.s, { baseVersion: 4, draft: d, savedAt: 1 }, t.kv)
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    expect(ed.draft.value.days[0].title).toBe('Old edit')
    expect(ed.dirty.value).toBe(true)
    expect(ed.conflict.value).toBe(5)
    expect(ed.error.value).toEqual({ kind: 'conflict', message: 'มีคนแก้ไปแล้ว (v5)' })
  })

  describe('resumed draft before the server version is known (review M1)', () => {
    function resumed(base: number, version: number, ready: { v: boolean }) {
      const t = setup({ version })
      t.deps.ready = () => ready.v
      const d = toDraft(bundled())
      d.days[0].title = 'Mine'
      writeDraft(t.s, { baseVersion: base, draft: d, savedAt: 1 }, t.kv)
      const ed = useGuideEditor(t.s, t.deps)
      ed.start()
      return { t, ed }
    }

    it('no conflict is raised while loading, and none appears when guide_get gives the same version', async () => {
      const ready = { v: false }
      const { t, ed } = resumed(3, 0, ready) // no cache: version() is still the bundled 0
      expect(ed.conflict.value).toBeNull()
      expect(ed.error.value).toBeNull()
      t.state.version = 3 // guide_get answered
      ready.v = true
      ed.sync()
      expect(ed.conflict.value).toBeNull()
      const api: GuideApi = { ...t.api, save: async (_t, _s, _d, expected) => (expected === 3 ? { ok: true, version: 4 } : { ok: false, reason: 'conflict', version: 3 }) }
      t.deps.api = api
      expect(await ed.save('mine')).toBe('ok')
      expect(t.saved[0].version).toBe(4)
    })

    it('save works while the version is still unknown (the server decides)', async () => {
      const t = setup({ version: 0 })
      t.deps.ready = () => false
      const ed = useGuideEditor(t.s, t.deps)
      ed.start()
      ed.update(retitle('X'))
      expect(ed.conflict.value).toBeNull()
      expect(await ed.save()).toBe('ok')
    })

    it('a real newer version found later is flagged', () => {
      const ready = { v: false }
      const { t, ed } = resumed(3, 0, ready)
      t.state.version = 5
      ready.v = true
      ed.sync()
      expect(ed.conflict.value).toBe(5)
    })

    it('a conflict from a stale cache is cleared when the real version matches the draft', () => {
      const ready = { v: true }
      const { t, ed } = resumed(3, 2, ready) // cache says v2, draft is based on v3
      expect(ed.conflict.value).toBe(2)
      t.state.version = 3
      ed.sync()
      expect(ed.conflict.value).toBeNull()
      expect(ed.error.value).toBeNull()
    })

    it('a conflict that came from a save is never cleared by sync()', async () => {
      const t = setup({ version: 1 })
      const api: GuideApi = { ...t.api, save: async () => ({ ok: false, reason: 'conflict', version: 5 }) }
      const ed = useGuideEditor(t.s, { ...t.deps, api })
      ed.start()
      ed.update(retitle('X'))
      expect(await ed.save()).toBe('conflict')
      ed.sync()
      expect(ed.conflict.value).toBe(5)
    })
  })

  it('dropped comes from deps (0 by default)', () => {
    const t = setup()
    expect(useGuideEditor(t.s, t.deps).dropped.value).toBe(0)
    const t2 = setup()
    expect(useGuideEditor(t2.s, { ...t2.deps, dropped: () => 3 }).dropped.value).toBe(3)
  })

  it('start on a clean store picks up a newer base', () => {
    const t = setup({ version: 1 })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    t.state.doc = { ...bundled(), days: [day('Fresh')] }
    t.state.version = 2
    ed.start()
    expect(ed.baseVersion.value).toBe(2)
    expect(ed.draft.value.days.map((d) => d.title)).toEqual(['Fresh'])
  })

  it('discard drops the draft and returns to the base', () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('A'))
    ed.discard()
    expect(ed.dirty.value).toBe(false)
    expect(ed.draft.value.days[0].title).toBe('Arrive')
    expect(readDraft(t.s, t.kv)).toBeNull()
  })

  it('validation errors are exposed and block saving without calling the api', async () => {
    const api = createLocalGuideApi(mem())
    const spy = vi.spyOn(api, 'save')
    const t = setup({ api })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update((d) => ({ ...d, days: d.days.map((x) => ({ ...x, label: '' })) }))
    expect(ed.errors.value.length).toBeGreaterThan(0)
    expect(await ed.save()).toBe('blocked')
    expect(spy).not.toHaveBeenCalled()
    expect(ed.dirty.value).toBe(true)
  })

  it('copyText returns the draft as JSON without ids', () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    const parsed = JSON.parse(ed.copyText()) as GuideDoc
    expect(parsed).toEqual(bundled())
  })
})

describe('useGuideEditor: save', () => {
  it('first save with version 0 sends the full bundled doc and becomes version 1', async () => {
    const api = createLocalGuideApi(mem())
    const spy = vi.spyOn(api, 'save')
    const t = setup({ api })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('Edited'))
    expect(await ed.save('  first  ')).toBe('ok')
    expect(spy).toHaveBeenCalledTimes(1)
    const [token, s, data, expected, note] = spy.mock.calls[0]
    expect(token).toBe(TOKEN)
    expect(s).toBe(t.s)
    expect(expected).toBe(0)
    expect(note).toBe('first')
    const want = bundled()
    want.days[0].title = 'Edited'
    expect(data).toEqual(want)
    expect(data.days[0].tz).toBe('+07:00')
    expect(data.days[0].items[0].tz).toBe('+07:00')
    expect(data.days[1].date).toBe('2027-04-01')
    expect(ed.baseVersion.value).toBe(1)
  })

  it('ok: clears dirty and the stored draft, calls onSaved, remembers the saved version', async () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('A'))
    expect(await ed.save()).toBe('ok')
    expect(ed.dirty.value).toBe(false)
    expect(ed.saving.value).toBe(false)
    expect(ed.savedVersion.value).toBe(1)
    expect(ed.error.value).toBeNull()
    expect(readDraft(t.s, t.kv)).toBeNull()
    expect(t.saved).toHaveLength(1)
    expect(t.saved[0].version).toBe(1)
    expect(t.saved[0].data.days[0].title).toBe('A')
    // the next save uses the new version
    ed.update(retitle('B'))
    expect(ed.savedVersion.value).toBeNull()
    expect(await ed.save()).toBe('ok')
    expect(t.saved[1].version).toBe(2)
  })

  it('note is trimmed, capped at 80 chars, and omitted when empty', async () => {
    const api = createLocalGuideApi(mem())
    const spy = vi.spyOn(api, 'save')
    const t = setup({ api })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    await ed.save('   ')
    expect(spy.mock.calls[0][4]).toBeUndefined()
    await ed.save('x'.repeat(120))
    expect(spy.mock.calls[1][4]).toHaveLength(80)
  })

  it('note reaches history through the local api; restore keeps "restore vN"', async () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('A'))
    await ed.save('ย้ายวันที่ 3')
    await ed.restore(1)
    const h = await ed.history()
    expect(h.ok && h.entries.map((e) => e.note)).toEqual(['restore v1', 'ย้ายวันที่ 3'])
  })

  it('sqlMissing: save is refused without calling the api, and the flag is exposed', async () => {
    const api = createLocalGuideApi(mem())
    const spy = vi.spyOn(api, 'save')
    const t = setup({ api })
    const ed = useGuideEditor(t.s, { ...t.deps, sqlMissing: () => true })
    ed.start()
    ed.update(retitle('A'))
    expect(ed.sqlMissing.value).toBe(true)
    expect(await ed.save('x')).toBe('sql')
    expect(spy).not.toHaveBeenCalled()
    expect(ed.dirty.value).toBe(true)
  })

  it('conflict: keeps the draft, shows the version, does not call onSaved', async () => {
    const t = setup({ version: 4 })
    const api: GuideApi = { ...createLocalGuideApi(mem()), save: async () => ({ ok: false, reason: 'conflict', version: 5 }) }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.save()).toBe('conflict')
    expect(ed.conflict.value).toBe(5)
    expect(ed.error.value).toEqual({ kind: 'conflict', message: 'มีคนแก้ไปแล้ว (v5)' })
    expect(ed.dirty.value).toBe(true)
    expect(ed.baseVersion.value).toBe(4)
    expect(readDraft(t.s, t.kv)?.draft.days[0].title).toBe('Mine')
    expect(t.saved).toHaveLength(0)
  })

  it('a real conflict against the local api (other traveller saved first)', async () => {
    const t = setup()
    await t.api.save(TOKEN, t.s, bundled(), 0, 'other')
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.save()).toBe('conflict')
    expect(ed.conflict.value).toBe(1)
    expect((await t.api.get(t.s))?.version).toBe(1)
  })

  it('invalid: keeps the draft with the Thai message', async () => {
    const t = setup()
    const api: GuideApi = { ...t.api, save: async () => ({ ok: false, reason: 'invalid' }) }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.save()).toBe('invalid')
    expect(ed.error.value).toEqual({ kind: 'invalid', message: EDITOR_MESSAGES.invalid })
    expect(EDITOR_MESSAGES.invalid).toBe('แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง')
    expect(ed.dirty.value).toBe(true)
    expect(readDraft(t.s, t.kv)?.draft.days[0].title).toBe('Mine')
  })

  it('network error: keeps the draft, shows offline, never touches the outbox', async () => {
    const t = setup({ online: false })
    const api: GuideApi = { ...t.api, save: async () => { throw new TypeError('Failed to fetch') } }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.save()).toBe('offline')
    expect(ed.error.value).toEqual({ kind: 'offline', message: 'ออฟไลน์ ยังไม่ได้บันทึก' })
    expect(ed.dirty.value).toBe(true)
    expect(ed.saving.value).toBe(false)
    expect(readDraft(t.s, t.kv)?.draft.days[0].title).toBe('Mine')
    expect(readQueue(t.kv)).toEqual([])
    expect([...t.kv.data.keys()].some((k) => k.includes('outbox'))).toBe(false)
  })

  it('auth expiry: token cleared, needs unlock, draft kept; after unlock the save works', async () => {
    const t = setup()
    let fail = true
    const real = t.api
    const api: GuideApi = { ...real, save: async (...a) => { if (fail) throw new VaultAuthError(); return real.save(...a) } }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(ed.needsUnlock.value).toBe(false)
    expect(await ed.save()).toBe('auth')
    expect(ed.needsUnlock.value).toBe(true)
    expect(ed.error.value).toEqual({ kind: 'auth', message: 'หมดอายุ ใส่รหัสอีกครั้ง' })
    expect(t.kv.data.has(`gogo-vault-${t.s}`)).toBe(false)
    expect(ed.dirty.value).toBe(true)
    expect(readDraft(t.s, t.kv)?.draft.days[0].title).toBe('Mine')

    fail = false
    expect(await t.deps.vault!.unlock('123456')).toBeNull()
    expect(ed.needsUnlock.value).toBe(false)
    expect(await ed.save()).toBe('ok')
    expect(t.saved[0].data.days[0].title).toBe('Mine')
  })

  it('no token: save does not call the api and asks for unlock', async () => {
    const api = createLocalGuideApi(mem())
    const spy = vi.spyOn(api, 'save')
    const t = setup({ token: false, api })
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    expect(ed.needsUnlock.value).toBe(true)
    expect(await ed.save()).toBe('auth')
    expect(spy).not.toHaveBeenCalled()
  })

  it('SQL missing and other errors keep the draft', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = setup()
    let err: Error = new GuideSqlMissingError()
    const api: GuideApi = { ...t.api, save: async () => { throw err } }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.save()).toBe('sql')
    expect(ed.error.value?.kind).toBe('sql')
    expect(ed.error.value?.message).toContain('SQL 010')
    err = Object.assign(new Error('boom'), { code: '22023' })
    expect(await ed.save()).toBe('error')
    expect(ed.error.value).toEqual({ kind: 'error', message: 'boom' })
    expect(warn).toHaveBeenCalledWith('guide_save', '22023')
    expect(ed.dirty.value).toBe(true)
    warn.mockRestore()
  })

  it('ignores a second save while one is running', async () => {
    const t = setup()
    let release!: () => void
    const real = t.api
    const api: GuideApi = { ...real, save: (...a) => new Promise((r) => { release = () => r(real.save(...a)) }) }
    const spy = vi.spyOn(api, 'save')
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    const p1 = ed.save()
    expect(ed.saving.value).toBe(true)
    expect(await ed.save()).toBe('busy')
    release()
    expect(await p1).toBe('ok')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('an edit made while a save is running stays dirty and stays stored', async () => {
    const t = setup()
    let release!: () => void
    const real = t.api
    const api: GuideApi = { ...real, save: (...a) => new Promise((r) => { release = () => r(real.save(...a)) }) }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('A'))
    const p = ed.save()
    ed.update(retitle('B'))
    release()
    expect(await p).toBe('ok')
    expect(ed.baseVersion.value).toBe(1)
    expect(ed.dirty.value).toBe(true)
    expect(ed.draft.value.days[0].title).toBe('B')
    const stored = readDraft(t.s, t.kv)
    expect(stored?.draft.days[0].title).toBe('B')
    expect(stored?.baseVersion).toBe(1)
  })
})

describe('useGuideEditor: conflict recovery', () => {
  it('loadLatest reloads through deps.reload and replaces the draft', async () => {
    const t = setup({ version: 4 })
    const api: GuideApi = { ...t.api, save: async () => ({ ok: false, reason: 'conflict', version: 5 }) }
    const reload = vi.fn(async () => { t.state.doc = { ...bundled(), days: [day('Theirs')] }; t.state.version = 5 })
    const ed = useGuideEditor(t.s, { ...t.deps, api, reload })
    ed.start()
    ed.update(retitle('Mine'))
    await ed.save()
    expect(await ed.loadLatest()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(ed.baseVersion.value).toBe(5)
    expect(ed.draft.value.days.map((d) => d.title)).toEqual(['Theirs'])
    expect(ed.dirty.value).toBe(false)
    expect(ed.conflict.value).toBeNull()
    expect(ed.error.value).toBeNull()
    expect(readDraft(t.s, t.kv)).toBeNull()
  })

  it('loadLatest keeps the draft when the reload fails', async () => {
    const t = setup()
    const reload = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    const ed = useGuideEditor(t.s, { ...t.deps, reload, online: () => false })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.loadLatest()).toBe(false)
    expect(ed.dirty.value).toBe(true)
    expect(ed.error.value?.kind).toBe('offline')
  })
})

describe('useGuideEditor: history and restore', () => {
  it('history lists versions newest first', async () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    for (const title of ['A', 'B', 'C']) { ed.update(retitle(title)); await ed.save(title) }
    const h = await ed.history()
    expect(h.ok).toBe(true)
    if (h.ok) expect(h.entries.map((e) => [e.version, e.note])).toEqual([[3, 'C'], [2, 'B'], [1, 'A']])
  })

  it('history: auth expiry asks for unlock, network error says offline', async () => {
    const t = setup()
    const api: GuideApi = { ...t.api, historyList: async () => { throw new VaultAuthError() } }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    expect(await ed.history()).toEqual({ ok: false, reason: 'auth', message: 'หมดอายุ ใส่รหัสอีกครั้ง' })
    expect(ed.needsUnlock.value).toBe(true)

    const t2 = setup({ online: false })
    const api2: GuideApi = { ...t2.api, historyList: async () => { throw new TypeError('Failed to fetch') } }
    const ed2 = useGuideEditor(t2.s, { ...t2.deps, api: api2 })
    expect(await ed2.history()).toEqual({ ok: false, reason: 'offline', message: 'ออฟไลน์ ยังไม่ได้บันทึก' })
  })

  it('restore(v) saves the old payload as a new version with note "restore vN"', async () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    for (const title of ['A', 'B', 'C']) { ed.update(retitle(title)); await ed.save() }
    const spy = vi.spyOn(t.api, 'save')
    expect(await ed.restore(1)).toBe('ok')
    expect(spy).toHaveBeenCalledWith(TOKEN, t.s, expect.anything(), 3, 'restore v1')
    expect(ed.baseVersion.value).toBe(4)
    expect(ed.draft.value.days[0].title).toBe('A')
    expect(ed.dirty.value).toBe(false)
    expect(t.saved.at(-1)?.version).toBe(4)
    expect(t.saved.at(-1)?.data.days[0].title).toBe('A')
    const h = await ed.history()
    if (h.ok) expect(h.entries.map((e) => e.version)).toEqual([4, 3, 2, 1])
  })

  it('restore runs the old payload through normalizeDoc (sanitize boundary)', async () => {
    const t = setup()
    const evil = bundled()
    evil.days[0].items[0].title = '<img src=x onerror=alert(1)>Fly'
    const api: GuideApi = { ...t.api, historyGet: async () => evil }
    const spy = vi.spyOn(api, 'save')
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    expect(await ed.restore(1)).toBe('ok')
    expect(spy.mock.calls[0][2].days[0].items[0].title).not.toContain('<img')
  })

  it('restore of a missing / broken version keeps the current draft', async () => {
    const t = setup()
    const api: GuideApi = { ...t.api, historyGet: async () => null }
    const spy = vi.spyOn(api, 'save')
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    ed.update(retitle('Mine'))
    expect(await ed.restore(9)).toBe('invalid')
    expect(ed.error.value).toEqual({ kind: 'invalid', message: EDITOR_MESSAGES.missingVersion })
    expect(spy).not.toHaveBeenCalled()
    expect(ed.draft.value.days[0].title).toBe('Mine')
    expect(ed.dirty.value).toBe(true)
  })

  it('restore conflict keeps the current draft untouched', async () => {
    const t = setup()
    const ed = useGuideEditor(t.s, t.deps)
    ed.start()
    ed.update(retitle('A'))
    await ed.save()
    await t.api.save(TOKEN, t.s, bundled(), 1, 'other')
    ed.update(retitle('Mine'))
    expect(await ed.restore(1)).toBe('conflict')
    expect(ed.conflict.value).toBe(2)
    expect(ed.draft.value.days[0].title).toBe('Mine')
    expect(ed.dirty.value).toBe(true)
  })

  it('restore with an expired token asks for unlock', async () => {
    const t = setup()
    const api: GuideApi = { ...t.api, historyGet: async () => { throw new VaultAuthError() } }
    const ed = useGuideEditor(t.s, { ...t.deps, api })
    ed.start()
    expect(await ed.restore(1)).toBe('auth')
    expect(ed.needsUnlock.value).toBe(true)
  })
})
