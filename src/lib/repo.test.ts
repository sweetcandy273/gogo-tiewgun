import { describe, expect, it, vi } from 'vitest'
import { errMessage, isMissingSchema, LocalRepo, PHOTO_PREFIX_ERROR, photoPath, SupabaseRepo, TRIP_DELETE_NEEDS_SQL } from './repo'
import { VaultAuthError } from './vaultRepo'

describe('isMissingSchema', () => {
  const cases = [
    { name: 'undefined column', err: { code: '42703', message: 'column expenses.is_paid does not exist' }, want: true },
    { name: 'undefined table', err: { code: '42P01', message: 'relation "public.clothes" does not exist' }, want: true },
    { name: 'PostgREST unknown column on insert', err: { code: 'PGRST204', message: "Could not find the 'is_paid' column" }, want: true },
    { name: 'PostgREST unknown table', err: { code: 'PGRST205', message: "Could not find the table 'public.clothes'" }, want: true },
    { name: 'check violation is not schema', err: { code: '23514', message: 'violates check constraint' }, want: false },
    { name: 'network error', err: new TypeError('Failed to fetch'), want: false },
    { name: 'null', err: null, want: false },
  ]
  for (const c of cases) it(c.name, () => expect(isMissingSchema(c.err)).toBe(c.want))
})

describe('errMessage', () => {
  it.each([
    [new Error('boom'), 'boom'],
    [{ message: 'new row for relation "clothes" violates check constraint "clothes_kind_check"' }, 'หมวดนี้ยังใช้ไม่ได้ ต้องรัน SQL 007 (หมวดชุดนอน/ชุดสนามบิน) ใน Supabase ก่อน'],
    [null, 'เกิดข้อผิดพลาด'],
    ['text', 'เกิดข้อผิดพลาด'],
  ])('%o', (e, want) => {
    expect(errMessage(e)).toBe(want)
  })
})

describe('photoPath', () => {
  const id = 'abc'
  it.each([
    ['', 't1/abc.jpg'],
    ['guide/', 'guide/t1/abc.jpg'],
    ['guide/t1/', 'guide/t1/t1/abc.jpg'],
  ])('prefix %j → %s', (prefix, want) => {
    expect(photoPath('t1', prefix, id)).toBe(want)
  })
  it.each(['../x/', 'guide/../', '/guide/', 'guide', 'gu ide/', 'guide\\x/', 'guide//', 'https://x/'])('rejects prefix %j', (prefix) => {
    expect(() => photoPath('t1', prefix, id)).toThrow(PHOTO_PREFIX_ERROR)
  })
  it('default id is a fresh uuid', () => {
    expect(photoPath('t1')).toMatch(/^t1\/[0-9a-f-]{36}\.jpg$/)
  })
})

describe('SupabaseRepo.uploadPhoto path', () => {
  function fakeClient() {
    const uploads: { bucket: string; path: string }[] = []
    const client = {
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string) => { uploads.push({ bucket, path }); return { error: null } },
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
        }),
      },
    }
    return { uploads, client: client as unknown as ConstructorParameters<typeof SupabaseRepo>[0] }
  }
  const blob = new Blob(['x'], { type: 'image/jpeg' })

  it('without prefix keeps the existing <tripId>/<uuid>.jpg scheme (existing callers unaffected)', async () => {
    const { uploads, client } = fakeClient()
    const r = await new SupabaseRepo(client).uploadPhoto('t1', blob)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].bucket).toBe('clothes')
    expect(uploads[0].path).toMatch(/^t1\/[0-9a-f-]{36}\.jpg$/)
    expect(r.path).toBe(uploads[0].path)
    expect(r.url).toBe(`https://x.supabase.co/storage/v1/object/public/clothes/${r.path}`)
  })
  it('prefix goes in front of the existing scheme, same bucket', async () => {
    const { uploads, client } = fakeClient()
    const r = await new SupabaseRepo(client).uploadPhoto('t1', blob, 'guide/')
    expect(uploads[0].bucket).toBe('clothes')
    expect(r.path).toMatch(/^guide\/t1\/[0-9a-f-]{36}\.jpg$/)
  })
  it('bad prefix is refused before any upload', async () => {
    const { uploads, client } = fakeClient()
    await expect(new SupabaseRepo(client).uploadPhoto('t1', blob, '../evil/')).rejects.toThrow(PHOTO_PREFIX_ERROR)
    await expect(new SupabaseRepo(client).uploadPhoto('t1', blob, '/root/')).rejects.toThrow(PHOTO_PREFIX_ERROR)
    expect(uploads).toHaveLength(0)
  })
})

describe('LocalRepo.uploadPhoto prefix', () => {
  it('bad prefix is refused the same way', async () => {
    await expect(new LocalRepo().uploadPhoto('t1', new Blob(['x']), '../x/')).rejects.toThrow(PHOTO_PREFIX_ERROR)
  })
})

describe('SupabaseRepo.removeTrip (H1: rpc trip_delete)', () => {
  type Rpc = { data: unknown; error: { code?: string; message?: string } | null }
  function client(res: Rpc) {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    let directDelete = 0
    const c = {
      rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return res },
      from: () => ({ delete: () => { directDelete++; return { eq: async () => ({ error: null }) } } }),
    }
    return { calls, directDeletes: () => directDelete, client: c as unknown as ConstructorParameters<typeof SupabaseRepo>[0] }
  }
  const TOKEN = 'a'.repeat(64)

  it('calls trip_delete with slug and token, never a direct DELETE', async () => {
    const t = client({ data: { ok: true }, error: null })
    await new SupabaseRepo(t.client).removeTrip('id1', { slug: 'qingdao-2027', token: TOKEN })
    expect(t.calls).toEqual([{ fn: 'trip_delete', args: { p_slug: 'qingdao-2027', p_token: TOKEN } }])
    expect(t.directDeletes()).toBe(0)
  })
  it('no token is sent as null (trips without a vault)', async () => {
    const t = client({ data: { ok: true }, error: null })
    await new SupabaseRepo(t.client).removeTrip('id1', { slug: 's1' })
    expect(t.calls[0].args).toEqual({ p_slug: 's1', p_token: null })
  })
  it('28000 → VaultAuthError (the view then asks for the code)', async () => {
    const t = client({ data: null, error: { code: '28000', message: 'vault_unauthorized' } })
    await expect(new SupabaseRepo(t.client).removeTrip('id1', { slug: 's1' })).rejects.toBeInstanceOf(VaultAuthError)
  })
  it.each([['PGRST202', 'Could not find the function public.trip_delete'], ['42883', 'function trip_delete does not exist']])(
    'function missing (%s) → "run SQL 011" in Thai', async (code, message) => {
      const t = client({ data: null, error: { code, message } })
      await expect(new SupabaseRepo(t.client).removeTrip('id1', { slug: 's1' })).rejects.toThrow(TRIP_DELETE_NEEDS_SQL)
      expect(TRIP_DELETE_NEEDS_SQL).toContain('SQL 011')
    })
  it('not_found is reported, not treated as success', async () => {
    const t = client({ data: { ok: false, reason: 'not_found' }, error: null })
    await expect(new SupabaseRepo(t.client).removeTrip('id1', { slug: 's1' })).rejects.toThrow('ไม่พบทริปนี้')
  })
  it('refuses without a slug', async () => {
    const t = client({ data: { ok: true }, error: null })
    await expect(new SupabaseRepo(t.client).removeTrip('id1')).rejects.toThrow()
    expect(t.calls).toHaveLength(0)
  })
})

describe('LocalRepo.removeTrip (demo mode unchanged)', () => {
  it('works without a slug or token', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } })
    try {
      const r = new LocalRepo()
      const t = await r.createTrip({ slug: 'tmp-1', name: 'tmp', start_date: null, end_date: null, currency: 'THB', rate_to_thb: 1 })
      await r.removeTrip(t.id)
      expect((await r.listTrips()).some((x) => x.id === t.id)).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })
})
