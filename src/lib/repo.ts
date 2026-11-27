import { reactive } from 'vue'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { VaultAuthError } from './vaultRepo'
import type { CheckItem, Cloth, ClothInput, Expense, ExpenseInput, OutfitPick, Trip, TripInput } from './types'

export interface Repo {
  listTrips(): Promise<Trip[]>
  getTrip(slug: string): Promise<Trip | null>
  createTrip(input: TripInput): Promise<Trip>
  updateTrip(id: string, patch: Partial<TripInput>): Promise<Trip>
  /** soft delete: hide the trip (restorable) */
  trashTrip(id: string): Promise<void>
  restoreTrip(id: string): Promise<void>
  /**
   * delete for good (only offered from the trash). Supabase: rpc trip_delete(slug, vault token), because anon can no
   * longer DELETE trips (migration 011); throws VaultAuthError when the trip has a vault and the token is missing/bad.
   * Demo mode ignores `who`.
   */
  removeTrip(id: string, who?: { slug: string; token?: string | null }): Promise<void>
  listExpenses(tripId: string): Promise<Expense[]>
  createExpense(input: ExpenseInput): Promise<Expense>
  updateExpense(id: string, input: ExpenseInput): Promise<Expense>
  removeExpense(id: string): Promise<void>
  listClothes(tripId: string): Promise<Cloth[]>
  createCloth(input: ClothInput): Promise<Cloth>
  updateCloth(id: string, input: ClothInput): Promise<Cloth>
  removeCloth(c: Cloth): Promise<void>
  /** upload to bucket 'clothes' at `${prefix}${tripId}/<uuid>.jpg`; prefix must be '' or like 'guide/' (see photoPath) */
  uploadPhoto(tripId: string, blob: Blob, prefix?: string): Promise<{ url: string; path: string }>
  removePhoto(path: string): Promise<void>
  listPicks(tripId: string): Promise<OutfitPick[]>
  /** replace the picks of `day` among `scope` clothes (one person's) with `selected` */
  setPicks(tripId: string, day: string, scope: string[], selected: string[]): Promise<void>
  listChecks(tripId: string): Promise<CheckItem[]>
  /** insert or update one tick / own item (by trip + key) */
  saveCheck(row: CheckItem): Promise<void>
  saveChecks(rows: CheckItem[]): Promise<void>
  removeCheck(tripId: string, key: string): Promise<void>
  /** calls onChange when data changes on another device; returns unsubscribe */
  subscribe(onChange: () => void): () => void
  /** separate channel so a missing checklist table can't break the main one */
  subscribeChecks(onChange: () => void): () => void
}

/** Checklist kept in this browser (demo mode, or before migration 006 is run). */
const localChecks = {
  key: 'gogo-checks',
  all(): CheckItem[] {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(this.key) ?? '[]')
      return Array.isArray(v) ? (v as CheckItem[]) : []
    } catch { return [] }
  },
  write(v: CheckItem[]) { try { localStorage.setItem(this.key, JSON.stringify(v)) } catch { /* ignore */ } },
  list(tripId: string) { return this.all().filter((r) => r.trip_id === tripId) },
  save(rows: CheckItem[]) {
    const all = this.all()
    for (const r of rows) {
      const i = all.findIndex((x) => x.trip_id === r.trip_id && x.item_key === r.item_key)
      if (i >= 0) all[i] = { ...all[i], ...r }
      else all.push({ ...r, created_at: r.created_at ?? new Date().toISOString() })
    }
    this.write(all)
  },
  remove(tripId: string, key: string) { this.write(this.all().filter((r) => !(r.trip_id === tripId && r.item_key === key))) },
}

const CHECK_COLS = 'trip_id,item_key,label,done,done_by,created_at'

const TRIP_COLS_BASE = 'id,slug,name,start_date,end_date,currency,rate_to_thb'
export const TRIP_DELETE_NEEDS_SQL = 'ลบถาวรยังไม่ได้ ต้องรัน SQL 011 (เสริมความปลอดภัย) ใน Supabase ก่อน'
export const TRASH_NEEDS_SQL = 'ถังขยะยังใช้ไม่ได้ ต้องรัน SQL 009 ใน Supabase ก่อน'
const EXP_COLS_BASE = 'id,trip_id,spent_on,category,title,currency,amount,paid_by,split,note,created_at,updated_at'

/** Which optional DB migrations are applied (detected at runtime so the app keeps working before SQL is run). */
export const dbFeatures = reactive({ settled: true, outfits: true, clothMoney: true, checklist: true, trash: true })

/** Postgres/PostgREST "column or table does not exist" style errors. */
export function isMissingSchema(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null
  if (!e) return false
  if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(e.code ?? '')) return true
  return /does not exist|Could not find the/i.test(e.message ?? '')
}

const toTrip = (r: Record<string, unknown>): Trip => ({ ...(r as unknown as Trip), rate_to_thb: Number(r.rate_to_thb) })
const CLOTH_COLS_BASE = 'id,trip_id,owner,name,kind,photo_url,photo_path,note'
const toExpense = (r: Record<string, unknown>): Expense => ({ ...(r as unknown as Expense), amount: Number(r.amount), settled: r.settled === true })
const toCloth = (r: Record<string, unknown>): Cloth => ({
  ...(r as unknown as Cloth),
  price: r.price == null ? null : Number(r.price),
  paid_by: r.paid_by === 'tiw' ? 'tiw' : 'aum',
  settled: r.settled === true,
})

export const PHOTO_PREFIX_ERROR = 'ที่เก็บรูปไม่ถูกต้อง'
// one or more "segment/" parts; no "..", no leading "/", no empty segment
const PHOTO_PREFIX_RE = /^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*$/

/** Storage path inside bucket 'clothes': `${prefix}${tripId}/${id}.jpg` (prefix '' keeps the original scheme). */
export function photoPath(tripId: string, prefix = '', id: string = crypto.randomUUID()): string {
  if (!PHOTO_PREFIX_RE.test(prefix) || prefix.includes('..')) throw new Error(PHOTO_PREFIX_ERROR)
  return `${prefix}${tripId}/${id}.jpg`
}

export class SupabaseRepo implements Repo {
  /** client is injectable for tests; defaults to the configured one */
  constructor(private readonly client: SupabaseClient | null = supabase) {}
  private get db() {
    if (!this.client) throw new Error('Supabase is not configured')
    return this.client
  }

  private get tripCols() { return dbFeatures.trash ? TRIP_COLS_BASE + ',deleted_at' : TRIP_COLS_BASE }
  /** run once; if the deleted_at column is missing, switch the trash off and retry without it */
  private async withTrashFallback<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      if (dbFeatures.trash && isMissingSchema(e) && /deleted_at/.test((e as { message?: string }).message ?? '')) {
        dbFeatures.trash = false
        return fn()
      }
      throw e
    }
  }

  async listTrips() {
    return this.withTrashFallback(async () => {
      const { data, error } = await this.db.from('trips').select(this.tripCols)
        .order('start_date', { ascending: false, nullsFirst: true })
      if (error) throw error
      return ((data ?? []) as unknown as Record<string, unknown>[]).map(toTrip)
    })
  }
  async getTrip(slug: string) {
    return this.withTrashFallback(async () => {
      const { data, error } = await this.db.from('trips').select(this.tripCols).eq('slug', slug).maybeSingle()
      if (error) throw error
      return data ? toTrip(data as unknown as Record<string, unknown>) : null
    })
  }
  async createTrip(input: TripInput) {
    return this.withTrashFallback(async () => {
      const { data, error } = await this.db.from('trips').insert(input).select(this.tripCols).single()
      if (error) throw error
      return toTrip(data as unknown as Record<string, unknown>)
    })
  }
  async updateTrip(id: string, patch: Partial<TripInput>) {
    return this.withTrashFallback(async () => {
      const { data, error } = await this.db.from('trips').update(patch).eq('id', id).select(this.tripCols).single()
      if (error) throw error
      return toTrip(data as unknown as Record<string, unknown>)
    })
  }
  private async setDeleted(id: string, at: string | null) {
    if (!dbFeatures.trash) throw new Error(TRASH_NEEDS_SQL)
    const { error } = await this.db.from('trips').update({ deleted_at: at }).eq('id', id)
    if (error) {
      if (isMissingSchema(error)) { dbFeatures.trash = false; throw new Error(TRASH_NEEDS_SQL) }
      throw error
    }
  }
  async trashTrip(id: string) { await this.setDeleted(id, new Date().toISOString()) }
  async restoreTrip(id: string) { await this.setDeleted(id, null) }
  async removeTrip(_id: string, who?: { slug: string; token?: string | null }) {
    if (!who?.slug) throw new Error('ไม่พบทริปนี้')
    const { data, error } = await this.db.rpc('trip_delete', { p_slug: who.slug, p_token: who.token ?? null })
    if (error) {
      const e = error as { code?: string; message?: string }
      if (e.code === '28000' || /vault_unauthorized/.test(e.message ?? '')) throw new VaultAuthError()
      // function not created yet → migration 011 not run (the old direct DELETE is blocked by 011 anyway)
      if (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? '')) {
        throw new Error(TRIP_DELETE_NEEDS_SQL)
      }
      throw error
    }
    const r = (data ?? {}) as { ok?: boolean; reason?: string }
    if (r.ok !== true) throw new Error(r.reason === 'not_found' ? 'ไม่พบทริปนี้ (อาจถูกลบไปแล้ว)' : 'ลบไม่สำเร็จ')
  }

  private get expCols() { return dbFeatures.settled ? EXP_COLS_BASE + ',settled' : EXP_COLS_BASE }
  private expRow(input: ExpenseInput): Partial<ExpenseInput> {
    if (dbFeatures.settled) return input
    const { settled: _ignored, ...rest } = input
    return rest
  }
  /** run once; if the settled column is missing, switch it off and retry without it */
  private async withIsPaidFallback<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      if (dbFeatures.settled && isMissingSchema(e)) {
        dbFeatures.settled = false
        return fn()
      }
      throw e
    }
  }

  async listExpenses(tripId: string) {
    return this.withIsPaidFallback(async () => {
      const { data, error } = await this.db.from('expenses').select(this.expCols).eq('trip_id', tripId)
        .order('spent_on', { ascending: false }).order('created_at', { ascending: false })
      if (error) throw error
      return ((data ?? []) as unknown as Record<string, unknown>[]).map(toExpense)
    })
  }
  async createExpense(input: ExpenseInput) {
    return this.withIsPaidFallback(async () => {
      const { data, error } = await this.db.from('expenses').insert(this.expRow(input)).select(this.expCols).single()
      if (error) throw error
      return toExpense(data as unknown as Record<string, unknown>)
    })
  }
  async updateExpense(id: string, input: ExpenseInput) {
    return this.withIsPaidFallback(async () => {
      const { data, error } = await this.db.from('expenses').update(this.expRow(input)).eq('id', id).select(this.expCols).single()
      if (error) throw error
      return toExpense(data as unknown as Record<string, unknown>)
    })
  }
  async removeExpense(id: string) {
    const { error } = await this.db.from('expenses').delete().eq('id', id)
    if (error) throw error
  }

  private get clothCols() { return dbFeatures.clothMoney ? CLOTH_COLS_BASE + ',price,paid_by,settled' : CLOTH_COLS_BASE }
  private clothRow(input: ClothInput): Partial<ClothInput> {
    if (dbFeatures.clothMoney) return input
    const { price: _p, paid_by: _b, settled: _s, ...rest } = input
    return rest
  }
  private async withClothFallback<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      // only fall back when the base table exists but the money columns don't
      if (dbFeatures.clothMoney && isMissingSchema(e) && /price|paid_by|settled/.test((e as { message?: string }).message ?? '')) {
        dbFeatures.clothMoney = false
        return fn()
      }
      throw e
    }
  }

  async listClothes(tripId: string) {
    return this.withClothFallback(() => this._listClothes(tripId))
  }
  private async _listClothes(tripId: string) {
    const { data, error } = await this.db.from('clothes').select(this.clothCols).eq('trip_id', tripId)
      .order('created_at', { ascending: true })
    if (error) throw error
    return ((data ?? []) as unknown as Record<string, unknown>[]).map(toCloth)
  }
  async createCloth(input: ClothInput) {
    return this.withClothFallback(async () => {
      const { data, error } = await this.db.from('clothes').insert(this.clothRow(input)).select(this.clothCols).single()
      if (error) throw error
      return toCloth(data as unknown as Record<string, unknown>)
    })
  }
  async updateCloth(id: string, input: ClothInput) {
    return this.withClothFallback(async () => {
      const { data, error } = await this.db.from('clothes').update(this.clothRow(input)).eq('id', id).select(this.clothCols).single()
      if (error) throw error
      return toCloth(data as unknown as Record<string, unknown>)
    })
  }
  async removeCloth(c: Cloth) {
    const { error } = await this.db.from('clothes').delete().eq('id', c.id)
    if (error) throw error
    if (c.photo_path) await this.removePhoto(c.photo_path).catch(() => { /* orphan file is harmless */ })
  }
  async uploadPhoto(tripId: string, blob: Blob, prefix = '') {
    const path = photoPath(tripId, prefix)
    const { error } = await this.db.storage.from('clothes').upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (error) throw error
    const { data } = this.db.storage.from('clothes').getPublicUrl(path)
    return { url: data.publicUrl, path }
  }
  async removePhoto(path: string) {
    const { error } = await this.db.storage.from('clothes').remove([path])
    if (error) throw error
  }
  async listPicks(tripId: string) {
    const { data, error } = await this.db.from('outfit_picks').select('trip_id,day,cloth_id').eq('trip_id', tripId)
    if (error) throw error
    return (data ?? []) as OutfitPick[]
  }
  async setPicks(tripId: string, day: string, scope: string[], selected: string[]) {
    if (scope.length) {
      const { error } = await this.db.from('outfit_picks').delete().eq('trip_id', tripId).eq('day', day).in('cloth_id', scope)
      if (error) throw error
    }
    if (selected.length) {
      const rows = selected.map((cloth_id) => ({ trip_id: tripId, day, cloth_id }))
      const { error } = await this.db.from('outfit_picks').upsert(rows, { onConflict: 'day,cloth_id' })
      if (error) throw error
    }
  }

  async listChecks(tripId: string) {
    if (!dbFeatures.checklist) return localChecks.list(tripId)
    const { data, error } = await this.db.from('checklist').select(CHECK_COLS).eq('trip_id', tripId)
    if (error) {
      if (isMissingSchema(error)) { dbFeatures.checklist = false; return localChecks.list(tripId) }
      throw error
    }
    return (data ?? []).map((r) => ({ ...(r as CheckItem), done: r.done === true }))
  }
  async saveCheck(row: CheckItem) { await this.saveChecks([row]) }
  async saveChecks(rows: CheckItem[]) {
    if (!rows.length) return
    if (!dbFeatures.checklist) return localChecks.save(rows)
    const clean = rows.map(({ trip_id, item_key, label, done, done_by }) => ({ trip_id, item_key, label, done, done_by }))
    const { error } = await this.db.from('checklist').upsert(clean, { onConflict: 'trip_id,item_key' })
    if (error) {
      if (isMissingSchema(error)) { dbFeatures.checklist = false; return localChecks.save(rows) }
      throw error
    }
  }
  async removeCheck(tripId: string, key: string) {
    if (!dbFeatures.checklist) return localChecks.remove(tripId, key)
    const { error } = await this.db.from('checklist').delete().eq('trip_id', tripId).eq('item_key', key)
    if (error) throw error
  }
  subscribeChecks(onChange: () => void): () => void {
    const ch: RealtimeChannel = this.db
      .channel(`gogo-checks-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'checklist' }, onChange)
      .subscribe()
    return () => { void this.db.removeChannel(ch) }
  }

  subscribe(onChange: () => void): () => void {
    const ch: RealtimeChannel = this.db
      .channel(`gogo-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clothes' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'outfit_picks' }, onChange)
      .subscribe()
    return () => { void this.db.removeChannel(ch) }
  }
}

/** Demo mode: everything lives only in this browser's localStorage. */
export class LocalRepo implements Repo {
  private read<T>(key: string, fallback: T[]): T[] {
    try {
      const raw = localStorage.getItem(key)
      const v: unknown = raw ? JSON.parse(raw) : null
      return Array.isArray(v) ? (v as T[]) : fallback
    } catch {
      return fallback
    }
  }
  private write(key: string, v: unknown) {
    try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* blocked or full */ }
  }
  private trips(): Trip[] {
    return this.read<Trip>('gogo-demo-trips', [{
      id: 'demo-qingdao', slug: 'qingdao-2027', name: 'ชิงเต่า 青岛',
      start_date: '2027-01-13', end_date: '2027-01-18', currency: 'CNY', rate_to_thb: 4.6,
    }])
  }
  private expenses(): Expense[] { return this.read<Expense>('gogo-demo-expenses', []) }

  async listTrips() { return this.trips().sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? '')) }
  async getTrip(slug: string) { return this.trips().find((t) => t.slug === slug) ?? null }
  async createTrip(input: TripInput) {
    const all = this.trips()
    if (all.some((t) => t.slug === input.slug)) throw new Error('ชื่อลิงก์ทริปนี้มีแล้ว')
    const t: Trip = { ...input, id: crypto.randomUUID() }
    this.write('gogo-demo-trips', [...all, t])
    return t
  }
  async updateTrip(id: string, patch: Partial<TripInput>) {
    const all = this.trips()
    const i = all.findIndex((t) => t.id === id)
    if (i < 0) throw new Error('ไม่พบทริปนี้')
    all[i] = { ...all[i], ...patch }
    this.write('gogo-demo-trips', all)
    return all[i]
  }
  async trashTrip(id: string) { this.setDeleted(id, new Date().toISOString()) }
  async restoreTrip(id: string) { this.setDeleted(id, null) }
  private setDeleted(id: string, at: string | null) {
    const all = this.trips()
    const i = all.findIndex((t) => t.id === id)
    if (i < 0) throw new Error('ไม่พบทริปนี้')
    all[i] = { ...all[i], deleted_at: at }
    this.write('gogo-demo-trips', all)
  }
  async removeTrip(id: string) {
    this.write('gogo-demo-trips', this.trips().filter((t) => t.id !== id))
    this.write('gogo-demo-expenses', this.expenses().filter((e) => e.trip_id !== id))
  }

  async listExpenses(tripId: string) {
    return this.expenses().filter((e) => e.trip_id === tripId).map((e) => ({ ...e, settled: e.settled === true }))
      .sort((a, b) => (b.spent_on + (b.created_at ?? '')).localeCompare(a.spent_on + (a.created_at ?? '')))
  }
  async createExpense(input: ExpenseInput) {
    const now = new Date().toISOString()
    const e: Expense = { ...input, id: crypto.randomUUID(), created_at: now, updated_at: now }
    this.write('gogo-demo-expenses', [...this.expenses(), e])
    return e
  }
  async updateExpense(id: string, input: ExpenseInput) {
    const all = this.expenses()
    const i = all.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('ไม่พบรายการนี้')
    all[i] = { ...all[i], ...input, updated_at: new Date().toISOString() }
    this.write('gogo-demo-expenses', all)
    return all[i]
  }
  async removeExpense(id: string) {
    this.write('gogo-demo-expenses', this.expenses().filter((x) => x.id !== id))
  }
  private clothes(): Cloth[] { return this.read<Cloth>('gogo-demo-clothes', []) }
  private picks(): OutfitPick[] { return this.read<OutfitPick>('gogo-demo-picks', []) }
  async listClothes(tripId: string) {
    return this.clothes().filter((c) => c.trip_id === tripId)
      .map((c) => ({ ...c, price: c.price ?? null, paid_by: c.paid_by ?? 'aum', settled: c.settled === true }))
  }
  async createCloth(input: ClothInput) {
    const c: Cloth = { ...input, id: crypto.randomUUID() }
    this.write('gogo-demo-clothes', [...this.clothes(), c])
    return c
  }
  async updateCloth(id: string, input: ClothInput) {
    const all = this.clothes()
    const i = all.findIndex((c) => c.id === id)
    if (i < 0) throw new Error('ไม่พบเสื้อผ้าชิ้นนี้')
    all[i] = { ...all[i], ...input }
    this.write('gogo-demo-clothes', all)
    return all[i]
  }
  async removeCloth(c: Cloth) {
    this.write('gogo-demo-clothes', this.clothes().filter((x) => x.id !== c.id))
    this.write('gogo-demo-picks', this.picks().filter((p) => p.cloth_id !== c.id))
  }
  async uploadPhoto(tripId: string, blob: Blob, prefix = '') {
    photoPath(tripId, prefix) // same prefix rule as Supabase
    // demo: keep the (already compressed) image inline
    const url = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(r.error ?? new Error('อ่านรูปไม่ได้'))
      r.readAsDataURL(blob)
    })
    return { url, path: '' }
  }
  async removePhoto() {}
  async listPicks(tripId: string) { return this.picks().filter((p) => p.trip_id === tripId) }
  async setPicks(tripId: string, day: string, scope: string[], selected: string[]) {
    const drop = new Set(scope)
    const keep = this.picks().filter((p) => !(p.trip_id === tripId && p.day === day && drop.has(p.cloth_id)))
    this.write('gogo-demo-picks', [...keep, ...selected.map((cloth_id) => ({ trip_id: tripId, day, cloth_id }))])
  }
  async listChecks(tripId: string) { return localChecks.list(tripId) }
  async saveCheck(row: CheckItem) { localChecks.save([row]) }
  async saveChecks(rows: CheckItem[]) { localChecks.save(rows) }
  async removeCheck(tripId: string, key: string) { localChecks.remove(tripId, key) }
  subscribe() { return () => {} }
  subscribeChecks() { return () => {} }
}

export const repo: Repo = supabase ? new SupabaseRepo() : new LocalRepo()

export function errMessage(err: unknown): string {
  let msg = 'เกิดข้อผิดพลาด'
  if (err instanceof Error) msg = err.message
  else if (err && typeof err === 'object' && 'message' in err) msg = String((err as { message: unknown }).message)
  // new clothes types need supabase/migrations/007_cloth_kinds.sql
  if (msg.includes('clothes_kind_check')) return 'หมวดนี้ยังใช้ไม่ได้ ต้องรัน SQL 007 (หมวดชุดนอน/ชุดสนามบิน) ใน Supabase ก่อน'
  return msg
}
