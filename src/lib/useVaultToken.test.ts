import { describe, expect, it, vi } from 'vitest'
import type { UnlockResult, VaultKV } from './vault'
import { VaultAuthError } from './vaultRepo'
import { EXPIRED_MESSAGE, OFFLINE_UNLOCK_MESSAGE, useVaultToken, type VaultTokenDeps } from './useVaultToken'

function mem(): VaultKV & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}

const throwing: VaultKV = {
  getItem: () => { throw new Error('blocked') },
  setItem: () => { throw new Error('blocked') },
  removeItem: () => { throw new Error('blocked') },
}

const TOKEN = 'a'.repeat(64)
const TOKEN_B = 'b'.repeat(64)
const YEAR = new Date(Date.now() + 365 * 86_400_000).toISOString()
const stored = (t = TOKEN) => JSON.stringify({ token: t, expires_at: YEAR })

let n = 0
/** unique slug per test so the shared per-slug state never leaks between tests */
const slug = () => `t${++n}`

function deps(kv: VaultKV, result: UnlockResult | Error, extra: Partial<VaultTokenDeps> = {}): VaultTokenDeps & { unlockSpy: ReturnType<typeof vi.fn> } {
  const unlockSpy = vi.fn(async () => { if (result instanceof Error) throw result; return result })
  return { kv, api: { unlock: unlockSpy }, label: () => 'device', online: () => true, ...extra, unlockSpy }
}

describe('useVaultToken: initial token', () => {
  it('reads a valid stored token', () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    expect(useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' })).token.value).toBe(TOKEN)
  })
  it('no token when missing or expired', () => {
    const kv = mem(); const s = slug()
    expect(useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' })).token.value).toBeNull()
    kv.data.set(`gogo-vault-${s}`, JSON.stringify({ token: TOKEN, expires_at: '2020-01-01T00:00:00Z' }))
    expect(useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' })).token.value).toBeNull()
  })
  it('keeps tokens per slug', () => {
    const kv = mem(); const a = slug(); const b = slug()
    kv.data.set(`gogo-vault-${a}`, stored(TOKEN))
    kv.data.set(`gogo-vault-${b}`, stored(TOKEN_B))
    const va = useVaultToken(a, deps(kv, { ok: false, reason: 'not_set' }))
    const vb = useVaultToken(b, deps(kv, { ok: false, reason: 'not_set' }))
    expect(va.token.value).toBe(TOKEN)
    expect(vb.token.value).toBe(TOKEN_B)
    va.forget()
    expect(va.token.value).toBeNull()
    expect(vb.token.value).toBe(TOKEN_B)
    expect(kv.data.has(`gogo-vault-${b}`)).toBe(true)
  })
  it('two callers for the same slug share one token', async () => {
    const kv = mem(); const s = slug()
    const d = deps(kv, { ok: true, token: TOKEN, expires_at: YEAR })
    const sheet = useVaultToken(s, d)
    const editor = useVaultToken(s, d)
    expect(await sheet.unlock('123456')).toBeNull()
    expect(editor.token.value).toBe(TOKEN)
    editor.forget()
    expect(sheet.token.value).toBeNull()
  })
})

describe('useVaultToken: unlock', () => {
  it('success stores the token for this slug and returns null', async () => {
    const kv = mem(); const s = slug()
    const d = deps(kv, { ok: true, token: TOKEN, expires_at: YEAR })
    const v = useVaultToken(s, d)
    expect(await v.unlock('123456')).toBeNull()
    expect(v.token.value).toBe(TOKEN)
    expect(v.message.value).toBeNull()
    expect(JSON.parse(kv.data.get(`gogo-vault-${s}`)!)).toEqual({ token: TOKEN, expires_at: YEAR })
    expect(d.unlockSpy).toHaveBeenCalledWith(s, '123456', 'device')
  })

  it.each<[string, UnlockResult, string]>([
    ['wrong', { ok: false, reason: 'wrong', remaining: 3 }, 'รหัสผิด เหลือ 3 ครั้ง'],
    ['locked', { ok: false, reason: 'locked', retry_after: 120 }, 'ล็อกชั่วคราว รออีก 2 นาที'],
    ['locked seconds', { ok: false, reason: 'locked', retry_after: 30 }, 'ล็อกชั่วคราว รออีก 30 วินาที'],
    ['bad_format', { ok: false, reason: 'bad_format' }, 'ใส่เลข 6 หลัก'],
    ['not_set', { ok: false, reason: 'not_set' }, 'ยังไม่ได้ตั้งรหัส (รัน SQL 008 ก่อน)'],
  ])('%s → Thai message, no token', async (_n, r, want) => {
    const kv = mem(); const s = slug()
    const v = useVaultToken(s, deps(kv, r))
    expect(await v.unlock('123456')).toBe(want)
    expect(v.message.value).toBe(want)
    expect(v.token.value).toBeNull()
    expect(kv.data.size).toBe(0)
  })

  it('a code that is not 6 digits never calls the server', async () => {
    const d = deps(mem(), { ok: true, token: TOKEN, expires_at: YEAR })
    const v = useVaultToken(slug(), d)
    expect(await v.unlock('12345')).toBe('ใส่เลข 6 หลัก')
    expect(d.unlockSpy).not.toHaveBeenCalled()
  })

  it('network failure → offline message', async () => {
    const v = useVaultToken(slug(), deps(mem(), new TypeError('Failed to fetch')))
    expect(await v.unlock('123456')).toBe(OFFLINE_UNLOCK_MESSAGE)
    expect(OFFLINE_UNLOCK_MESSAGE).toBe('ไม่มีเน็ต ต้องต่อเน็ตตอนปลดล็อก')
  })

  it('offline device → offline message even for other errors', async () => {
    const v = useVaultToken(slug(), deps(mem(), new Error('boom'), { online: () => false }))
    expect(await v.unlock('123456')).toBe(OFFLINE_UNLOCK_MESSAGE)
  })

  it('other server error → its message', async () => {
    const v = useVaultToken(slug(), deps(mem(), new Error('ยังไม่ได้รัน SQL 008 (ตู้เก็บข้อมูลจอง) ใน Supabase')))
    expect(await v.unlock('123456')).toBe('ยังไม่ได้รัน SQL 008 (ตู้เก็บข้อมูลจอง) ใน Supabase')
  })

  it('cannot remember the device → still unlocked in memory, remembered=false', async () => {
    const v = useVaultToken(slug(), deps(throwing, { ok: true, token: TOKEN, expires_at: YEAR }))
    expect(await v.unlock('123456')).toBeNull()
    expect(v.token.value).toBe(TOKEN)
    expect(v.remembered.value).toBe(false)
  })

  it('ignores a second unlock while one is running', async () => {
    let release!: (r: UnlockResult) => void
    const api = { unlock: vi.fn(() => new Promise<UnlockResult>((res) => { release = res })) }
    const v = useVaultToken(slug(), { kv: mem(), api, label: () => 'device', online: () => true })
    const first = v.unlock('123456')
    expect(v.unlocking.value).toBe(true)
    expect(await v.unlock('123456')).toBeNull()
    expect(api.unlock).toHaveBeenCalledTimes(1)
    release({ ok: true, token: TOKEN, expires_at: YEAR })
    expect(await first).toBeNull()
    expect(v.unlocking.value).toBe(false)
  })
})

describe('useVaultToken: authed', () => {
  it('passes the token and returns the result', async () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    const v = useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' }))
    const fn = vi.fn(async (t: string) => `ok:${t.slice(0, 2)}`)
    expect(await v.authed(fn)).toBe('ok:aa')
    expect(fn).toHaveBeenCalledWith(TOKEN)
  })

  it('without a token → undefined, fn not called', async () => {
    const v = useVaultToken(slug(), deps(mem(), { ok: false, reason: 'not_set' }))
    const fn = vi.fn(async () => 1)
    expect(await v.authed(fn)).toBeUndefined()
    expect(fn).not.toHaveBeenCalled()
  })

  it('VaultAuthError clears the token (memory + storage), sets the expired message, returns undefined', async () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    const v = useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' }))
    expect(await v.authed(async () => { throw new VaultAuthError() })).toBeUndefined()
    expect(v.token.value).toBeNull()
    expect(v.message.value).toBe(EXPIRED_MESSAGE)
    expect(EXPIRED_MESSAGE).toBe('หมดอายุ ใส่รหัสอีกครั้ง')
    expect(kv.data.has(`gogo-vault-${s}`)).toBe(false)
  })

  it('other errors are rethrown and the token is kept', async () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    const v = useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' }))
    const err = new TypeError('Failed to fetch')
    await expect(v.authed(async () => { throw err })).rejects.toBe(err)
    expect(v.token.value).toBe(TOKEN)
    expect(kv.data.has(`gogo-vault-${s}`)).toBe(true)
  })

  it('after expiry, unlocking again lets authed run again', async () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    const v = useVaultToken(s, deps(kv, { ok: true, token: TOKEN_B, expires_at: YEAR }))
    await v.authed(async () => { throw new VaultAuthError() })
    expect(await v.unlock('123456')).toBeNull()
    expect(v.message.value).toBeNull()
    expect(await v.authed(async (t) => t)).toBe(TOKEN_B)
  })
})

describe('useVaultToken: forget', () => {
  it('clears token and sets an optional message', () => {
    const kv = mem(); const s = slug()
    kv.data.set(`gogo-vault-${s}`, stored())
    const v = useVaultToken(s, deps(kv, { ok: false, reason: 'not_set' }))
    v.forget('ออกแล้ว')
    expect(v.token.value).toBeNull()
    expect(v.message.value).toBe('ออกแล้ว')
    expect(kv.data.size).toBe(0)
  })
})

describe('useVaultToken: storage that throws', () => {
  it('never throws (read, unlock, authed, forget)', async () => {
    const s = slug()
    const v = useVaultToken(s, deps(throwing, { ok: true, token: TOKEN, expires_at: YEAR }))
    expect(v.token.value).toBeNull()
    expect(await v.unlock('123456')).toBeNull()
    expect(await v.authed(async () => { throw new VaultAuthError() })).toBeUndefined()
    expect(() => v.forget()).not.toThrow()
  })

  it('default storage works without a localStorage global (node)', () => {
    expect(() => useVaultToken(slug(), { api: { unlock: async () => ({ ok: false, reason: 'not_set' }) } })).not.toThrow()
  })
})
