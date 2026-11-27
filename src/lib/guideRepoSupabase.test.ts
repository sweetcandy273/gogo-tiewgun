import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuideDoc } from './guideDoc'

// the Supabase-backed GuideApi, with a fake client (no network)
const rpc = vi.fn()
vi.mock('./supabase', () => ({ supabase: { rpc: (fn: string, args: unknown) => rpc(fn, args) }, isDemo: false }))

const TOKEN = 'a'.repeat(64)
const doc: GuideDoc = { days: [], phrases: [] }

async function api() {
  return (await import('./guideRepo')).guideApi
}

beforeEach(() => { rpc.mockReset() })

describe('SupabaseGuide.save', () => {
  it('23505 (two first saves raced) is a conflict carrying the stored version, not a raw error', async () => {
    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'guide_save') return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "guide_docs_pkey"' } }
      return { data: { version: 1, updated_at: 't', data: {} }, error: null }
    })
    expect(await (await api()).save(TOKEN, 's1', doc, 0)).toEqual({ ok: false, reason: 'conflict', version: 1 })
  })

  it('23505 with guide_get failing still reports a conflict', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'dup' } })
    expect(await (await api()).save(TOKEN, 's1', doc, 0)).toMatchObject({ ok: false, reason: 'conflict' })
  })

  it('other server errors become a friendly Thai message, the code stays on the error', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'invalid input syntax for type jsonb' } })
    const { GUIDE_ERROR_MESSAGE } = await import('./guideRepo')
    const e = await (await api()).save(TOKEN, 's1', doc, 0).catch((x: unknown) => x as Error & { code?: string })
    expect((e as Error).message).toBe(GUIDE_ERROR_MESSAGE)
    expect((e as Error & { code?: string }).code).toBe('22023')
  })
})
