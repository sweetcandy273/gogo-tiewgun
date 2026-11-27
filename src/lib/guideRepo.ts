import { supabase } from './supabase'
import { DOC_MAX_BYTES, docBytes, type GuideDoc } from './guideDoc'
import type { VaultKV } from './vault'
import { VaultAuthError } from './vaultRepo'

/**
 * The stored plan (migration 010): guide_get is open, guide_save / guide_history_* need the vault token.
 * Payloads coming back are untrusted: callers run them through normalizeDoc before use.
 */

export type GuideRemote = { version: number; updated_at: string; data: unknown } | null
export type GuideSaveResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'conflict'; version: number }
  | { ok: false; reason: 'invalid' }
export interface HistoryEntry { version: number; saved_at: string; note: string | null }

/** The 010 functions do not exist yet → the SQL has not been run in Supabase. */
export class GuideSqlMissingError extends Error {
  constructor() { super('ยังไม่ได้รัน SQL 010 (แผนเที่ยว) ใน Supabase') }
}

export interface GuideApi {
  get(slug: string): Promise<GuideRemote>
  save(token: string, slug: string, data: GuideDoc, expected: number, note?: string): Promise<GuideSaveResult>
  historyList(token: string, slug: string): Promise<HistoryEntry[]>
  historyGet(token: string, slug: string, version: number): Promise<unknown | null>
}

export const GUIDE_ERROR_MESSAGE = 'ระบบขัดข้อง ลองใหม่อีกครั้ง'

type RpcError = { code?: string; message?: string }

/** Same mapping as vaultRepo; other errors keep their message (so isNetworkError still works) and code. */
export function guideRpcError(e: RpcError): Error {
  if (e.code === '28000' || /vault_unauthorized/.test(e.message ?? '')) return new VaultAuthError()
  if (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? '')) {
    return new GuideSqlMissingError()
  }
  // never show PostgREST text to the user: network errors keep their message (isNetworkError reads it),
  // everything else becomes a friendly Thai line; the code stays on the error for console.warn only
  if (!e.code && /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(e.message ?? '')) {
    return Object.assign(new Error(e.message), { code: e.code })
  }
  return Object.assign(new Error(GUIDE_ERROR_MESSAGE), { code: e.code })
}

const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function parseRemote(v: unknown): GuideRemote {
  if (!isRec(v) || !isVersion(v.version) || !('data' in v)) return null
  return { version: v.version, updated_at: typeof v.updated_at === 'string' ? v.updated_at : '', data: v.data }
}

export function parseSaveResult(v: unknown): GuideSaveResult {
  if (isRec(v)) {
    if (v.ok === true && isVersion(v.version)) return { ok: true, version: v.version }
    if (v.reason === 'conflict' && isVersion(v.version)) return { ok: false, reason: 'conflict', version: v.version }
  }
  return { ok: false, reason: 'invalid' }
}

function parseHistory(v: unknown): HistoryEntry[] {
  return (Array.isArray(v) ? v : []).filter(isRec).filter((r) => isVersion(r.version)).map((r) => ({
    version: r.version as number,
    saved_at: typeof r.saved_at === 'string' ? r.saved_at : '',
    note: typeof r.note === 'string' ? r.note : null,
  }))
}

class SupabaseGuide implements GuideApi {
  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    if (!supabase) throw new Error('Supabase is not configured')
    const { data, error } = await supabase.rpc(fn, args)
    if (error) throw guideRpcError(error)
    return data as T
  }
  async get(slug: string) { return parseRemote(await this.rpc<unknown>('guide_get', { p_slug: slug })) }
  async save(token: string, slug: string, data: GuideDoc, expected: number, note?: string): Promise<GuideSaveResult> {
    try {
      return parseSaveResult(await this.rpc<unknown>('guide_save', {
        p_token: token, p_slug: slug, p_data: data, p_expected: expected, p_note: note ?? null,
      }))
    } catch (e) {
      // unique_violation = two first saves raced (pre-011): someone else saved first, so it is a conflict
      if ((e as { code?: string } | null)?.code === '23505') {
        const cur = await this.get(slug).catch(() => null)
        return { ok: false, reason: 'conflict', version: cur?.version ?? 1 }
      }
      throw e
    }
  }
  async historyList(token: string, slug: string) {
    return parseHistory(await this.rpc<unknown>('guide_history_list', { p_token: token, p_slug: slug }))
  }
  async historyGet(token: string, slug: string, version: number) {
    return (await this.rpc<unknown>('guide_history_get', { p_token: token, p_slug: slug, p_version: version })) ?? null
  }
}

const HISTORY_KEEP = 30
const NOTE_MAX = 200 // same as the SQL (left(p_note, 200)); the editor itself sends at most 80
const TOKEN_RE = /^[0-9a-f]{64}$/

interface LocalRow { version: number; updated_at: string; data: unknown }
interface LocalHist { version: number; saved_at: string; note: string | null; data: unknown }

/**
 * Demo mode (no Supabase): the plan lives in this browser with the same rules as 010
 * (version 0 = nothing saved, stale version → conflict, > 400 kB → invalid, last 30 kept).
 * Any well-formed device token is accepted — this is NOT protected, it only exists for trying the screens.
 */
export function createLocalGuideApi(kv: VaultKV, now: () => number = Date.now): GuideApi {
  const docKey = (slug: string) => `gogo-demo-guide-${slug}`
  const histKey = (slug: string) => `gogo-demo-guide-history-${slug}`
  const read = <T>(key: string): T | null => {
    try { return JSON.parse(kv.getItem(key) ?? 'null') as T | null } catch { return null }
  }
  const write = (key: string, v: unknown) => {
    try { kv.setItem(key, JSON.stringify(v)) } catch { throw new Error('เก็บข้อมูลในเครื่องไม่ได้ (พื้นที่เต็ม)') }
  }
  const copy = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)))
  const auth = (token: string) => { if (!TOKEN_RE.test(token)) throw new VaultAuthError() }
  const history = (slug: string): LocalHist[] => {
    const h = read<LocalHist[]>(histKey(slug))
    return Array.isArray(h) ? h : []
  }

  return {
    async get(slug) {
      const r = read<LocalRow>(docKey(slug))
      return r && isVersion(r.version) ? { version: r.version, updated_at: r.updated_at, data: copy(r.data) } : null
    },
    async save(token, slug, data, expected, note) {
      auth(token)
      const d = data as unknown
      if (!isRec(d) || !Array.isArray(d.days) || !Array.isArray(d.phrases) || docBytes(data) > DOC_MAX_BYTES) {
        return { ok: false, reason: 'invalid' }
      }
      const cur = read<LocalRow>(docKey(slug))
      const curVersion = cur && isVersion(cur.version) ? cur.version : 0
      if (curVersion !== expected) return { ok: false, reason: 'conflict', version: curVersion }
      const version = curVersion + 1
      const at = new Date(now()).toISOString()
      const hist = [...history(slug), { version, saved_at: at, note: note == null ? null : note.slice(0, NOTE_MAX), data: copy(data) }]
        .filter((h) => h.version > version - HISTORY_KEEP)
      write(docKey(slug), { version, updated_at: at, data: copy(data) } satisfies LocalRow)
      write(histKey(slug), hist)
      return { ok: true, version }
    },
    async historyList(token, slug) {
      auth(token)
      return history(slug)
        .map(({ version, saved_at, note }) => ({ version, saved_at, note }))
        .sort((a, b) => b.version - a.version)
    },
    async historyGet(token, slug, version) {
      auth(token)
      const h = history(slug).find((x) => x.version === version)
      return h ? copy(h.data) : null
    },
  }
}

/** localStorage, looked up on use (not at import), so importing this module works outside a browser too */
const browserKV: VaultKV = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
}

export const guideApi: GuideApi = supabase ? new SupabaseGuide() : createLocalGuideApi(browserKV)
