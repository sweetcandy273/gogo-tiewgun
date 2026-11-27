import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { docBytes, normalizeDoc, validateDoc, type GuideDoc } from './guideDoc'
import { clearDraft, readDraft, writeDraft } from './guideCache'
import { fromDraft, toDraft, type Draft } from './guideEdit'
import { guideApi, GuideSqlMissingError, type GuideApi, type GuideSaveResult, type HistoryEntry } from './guideRepo'
import { isNetworkError } from './outbox'
import { errMessage } from './repo'
import { supabase } from './supabase'
import { EXPIRED_MESSAGE, useVaultToken, type VaultToken } from './useVaultToken'
import type { VaultKV } from './vault'

/**
 * The plan editor: one store per trip slug at module level, so the draft survives moving between edit routes.
 * Every change is written to gogo-guide-draft-<slug> (survives reloads, crashes and failed saves).
 * Saving is online only: a failed save keeps the draft and is NEVER put in the outbox (no blind replay of a stale version).
 *
 * The trip context is injected (deps) instead of imported, so this file does not depend on tripContext/TripLayout.
 */

/** max length of a save note (the SQL keeps 200; the editor asks for a short label) */
export const NOTE_MAX = 80

export const EDITOR_MESSAGES = {
  invalid: 'แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง',
  offline: 'ออฟไลน์ ยังไม่ได้บันทึก',
  expired: EXPIRED_MESSAGE,
  missingVersion: 'ไม่พบเวอร์ชันนี้ หรือข้อมูลเสีย',
  conflict: (v: number) => `มีคนแก้ไปแล้ว (v${v})`,
} as const

export type EditorErrorKind = 'conflict' | 'invalid' | 'offline' | 'auth' | 'sql' | 'error'
export interface EditorError { kind: EditorErrorKind; message: string }

/** 'blocked' = validateDoc errors (nothing sent), 'busy' = a save is already running */
export type SaveOutcome = 'ok' | EditorErrorKind | 'blocked' | 'busy'

export type HistoryResult =
  | { ok: true; entries: HistoryEntry[] }
  | { ok: false; reason: Exclude<EditorErrorKind, 'conflict' | 'invalid'>; message: string }

export interface GuideEditorDeps {
  /** the doc the views currently show (already normalized): stored doc, or materializeDoc(bundled) when version is 0 */
  base(): GuideDoc
  /** version of base(); 0 = nothing stored yet (the first save imports the whole bundled plan) */
  version(): number
  /**
   * true once version() is the server's answer (guide_get finished). While false, a resumed draft is NOT compared
   * with version() (it may still be the bundled 0 or an older cache): the check runs later in sync(). Default true.
   */
  ready?(): boolean
  /** entries/keys dropped when the stored plan was normalized on load; the next save makes that loss permanent */
  dropped?(): number
  /** SQL 010 is not installed (guide_get said so): saving is pointless, so it is refused up front */
  sqlMissing?(): boolean
  /** a save succeeded: the trip context should now hold this doc and version (tripContext.applySaved) */
  onSaved(version: number, data: GuideDoc): void
  /** fetch the latest stored plan into the context (tripContext.reloadGuide); used by loadLatest() */
  reload?(): Promise<unknown>
  api?: GuideApi
  kv?: VaultKV
  vault?: VaultToken
  online?: () => boolean
  now?: () => number
  /** allow data:image photos (demo mode); defaults to "Supabase not configured" */
  allowData?: boolean
}

export interface GuideEditor {
  draft: Readonly<ShallowRef<Draft>>
  /** version the draft is based on (sent as expected_version) */
  baseVersion: Readonly<Ref<number>>
  dirty: Readonly<Ref<boolean>>
  saving: Readonly<Ref<boolean>>
  /** newer version on the server after a conflict (or a resumed draft from an older version), else null */
  conflict: Readonly<Ref<number | null>>
  /** last save/history failure, cleared by the next edit or successful save */
  error: Readonly<Ref<EditorError | null>>
  /** version just saved (for "บันทึกแล้ว"); cleared by the next edit */
  savedVersion: Readonly<Ref<number | null>>
  /** how many entries/keys of the stored plan were dropped on load (0 = nothing lost) */
  dropped: ComputedRef<number>
  /** true when start() picked up a draft stored on this device */
  resumed: Readonly<Ref<boolean>>
  /** false when the last draft write failed (storage blocked/full): edits only live in memory */
  draftStored: Readonly<Ref<boolean>>
  /** validateDoc of the draft (blocks saving) */
  errors: ComputedRef<{ path: string; msg: string }[]>
  /** JSON size of the draft (warn at DOC_WARN_BYTES) */
  bytes: ComputedRef<number>
  /** SQL 010 missing (from the trip context: guide_get said so): the save button must be disabled */
  sqlMissing: ComputedRef<boolean>
  /** no vault token: show VaultUnlockSheet, render no edit controls */
  needsUnlock: ComputedRef<boolean>
  /** call when an edit view mounts: first time loads the stored draft or the base; later keeps a dirty draft */
  start(): void
  /** re-check a resumed draft against the server version once it is known (call when the loading state changes) */
  sync(): void
  update(fn: (d: Draft) => Draft): void
  save(note?: string): Promise<SaveOutcome>
  /** reload from the server (deps.reload) and replace the draft; false if the reload failed (draft kept) */
  loadLatest(): Promise<boolean>
  /** drop the draft (memory + storage) and go back to the base */
  discard(): void
  history(): Promise<HistoryResult>
  /** fetch version v and save it as a new version (note 'restore vN'); the current draft is kept on failure */
  restore(version: number): Promise<SaveOutcome>
  /** the draft as JSON text (no ids) for "คัดลอกแผนของฉัน" */
  copyText(): string
}

interface Store {
  deps: GuideEditorDeps
  started: boolean
  draft: ShallowRef<Draft>
  baseVersion: Ref<number>
  dirty: Ref<boolean>
  saving: Ref<boolean>
  conflict: Ref<number | null>
  error: Ref<EditorError | null>
  savedVersion: Ref<number | null>
  resumed: Ref<boolean>
  draftStored: Ref<boolean>
  vault: ShallowRef<VaultToken | null>
  /** the current `conflict` came from comparing a resumed draft with the plan (not from a save), so sync() may clear it */
  resumeConflict: boolean
}

// localStorage looked up on use and guarded (node tests, private mode)
const safeKV: VaultKV = {
  getItem: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => { try { localStorage.removeItem(k) } catch { /* ignore */ } },
}
const defaultOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine)
const EMPTY: Draft = { days: [], phrases: [] }

const stores = new Map<string, Store>()

export function useGuideEditor(slug: string, deps: GuideEditorDeps): GuideEditor {
  let st = stores.get(slug)
  if (!st) {
    st = {
      deps, started: false, draft: shallowRef(EMPTY), baseVersion: ref(0), dirty: ref(false), saving: ref(false),
      conflict: ref(null), error: ref(null), savedVersion: ref(null), resumed: ref(false), draftStored: ref(true),
      vault: shallowRef(null), resumeConflict: false,
    }
    stores.set(slug, st)
  }
  const s = st
  s.deps = deps // latest wiring wins (the view may re-create its deps)
  s.vault.value = deps.vault ?? useVaultToken(slug)

  const d = () => s.deps
  const api = () => d().api ?? guideApi
  const kv = () => d().kv ?? safeKV
  const online = () => (d().online ?? defaultOnline)()
  const now = () => (d().now ?? Date.now)()
  const allowData = () => d().allowData ?? !supabase
  const vault = () => s.vault.value!

  const doc = computed(() => fromDraft(s.draft.value))
  const errors = computed(() => validateDoc(doc.value))
  const bytes = computed(() => docBytes(doc.value))
  const dropped = computed(() => d().dropped?.() ?? 0)
  const sqlMissing = computed(() => d().sqlMissing?.() ?? false)
  const needsUnlock = computed(() => !s.vault.value?.token.value)

  function persist(): void {
    s.draftStored.value = writeDraft(slug, { baseVersion: s.baseVersion.value, draft: s.draft.value, savedAt: now() }, kv())
  }

  function resetFromBase(): void {
    s.draft.value = toDraft(d().base())
    s.baseVersion.value = d().version()
    s.dirty.value = false
    s.conflict.value = null
    s.resumeConflict = false
    s.error.value = null
    s.resumed.value = false
    s.draftStored.value = true
    clearDraft(slug, kv())
  }

  function start(): void {
    if (s.started) {
      if (!s.dirty.value) resetFromBase()
      return
    }
    s.started = true
    const stored = readDraft(slug, kv(), { allowData: allowData() })
    if (!stored) { resetFromBase(); return }
    s.draft.value = stored.draft
    s.baseVersion.value = stored.baseVersion
    s.dirty.value = true
    s.resumed.value = true
    s.error.value = null
    s.conflict.value = null
    s.resumeConflict = false
    sync()
  }

  /**
   * A resumed draft whose base differs from the server version cannot be saved: say so up front. Only judged once
   * the version is authoritative (ready); before that nothing is flagged, so a draft started before guide_get /
   * the cache answered is never stuck with a false conflict, and later it is checked (or cleared) here.
   */
  function sync(): void {
    if (!s.resumed.value || s.saving.value) return
    if (!(d().ready?.() ?? true)) return
    const v = d().version()
    if (s.baseVersion.value !== v) { setConflict(v); s.resumeConflict = true; return }
    if (s.resumeConflict) { s.conflict.value = null; s.error.value = null; s.resumeConflict = false }
  }

  function setConflict(v: number): void {
    s.resumeConflict = false
    s.conflict.value = v
    s.error.value = { kind: 'conflict', message: EDITOR_MESSAGES.conflict(v) }
  }

  function update(fn: (x: Draft) => Draft): void {
    s.draft.value = fn(s.draft.value)
    s.dirty.value = true
    s.savedVersion.value = null
    if (s.error.value && s.error.value.kind !== 'conflict') s.error.value = null
    persist()
  }

  /** maps a thrown error (not VaultAuthError: authed() handles it) to a UI error */
  function failure(e: unknown, fn: string): EditorError {
    if (e instanceof GuideSqlMissingError) return { kind: 'sql', message: e.message }
    if (isNetworkError(e, online())) return { kind: 'offline', message: EDITOR_MESSAGES.offline }
    console.warn(fn, (e as { code?: string } | null)?.code ?? '')
    return { kind: 'error', message: errMessage(e) }
  }

  const authFailure = (): EditorError => ({ kind: 'auth', message: vault().message.value ?? EDITOR_MESSAGES.expired })

  /** one guide_save call; on ok the context gets the doc and the draft becomes `next` (unless edited meanwhile) */
  async function send(data: GuideDoc, note: string | undefined, next: () => Draft): Promise<SaveOutcome> {
    if (s.saving.value) return 'busy'
    if (!vault().token.value) { s.error.value = authFailure(); return 'auth' }
    s.saving.value = true
    const sent = s.draft.value
    const expected = s.baseVersion.value
    let r: GuideSaveResult | undefined
    try {
      r = await vault().authed((t) => api().save(t, slug, data, expected, note))
    } catch (e) {
      s.error.value = failure(e, 'guide_save')
      return s.error.value.kind
    } finally {
      s.saving.value = false
    }
    if (r === undefined) { s.error.value = authFailure(); return 'auth' }
    if (!r.ok) {
      if (r.reason === 'conflict') { setConflict(r.version); return 'conflict' }
      s.error.value = { kind: 'invalid', message: EDITOR_MESSAGES.invalid }
      return 'invalid'
    }
    s.baseVersion.value = r.version
    s.conflict.value = null
    s.resumeConflict = false
    s.error.value = null
    s.resumed.value = false
    if (s.draft.value === sent) {
      s.draft.value = next()
      s.dirty.value = false
      s.savedVersion.value = r.version
      s.draftStored.value = true
      clearDraft(slug, kv())
    } else {
      persist() // edited while saving: still dirty, now based on the new version
    }
    d().onSaved(r.version, data)
    return 'ok'
  }

  async function save(note?: string): Promise<SaveOutcome> {
    if (s.saving.value) return 'busy'
    if (errors.value.length) return 'blocked'
    if (sqlMissing.value) {
      if (!s.error.value) s.error.value = { kind: 'sql', message: new GuideSqlMissingError().message }
      return 'sql'
    }
    const n = note?.trim().slice(0, NOTE_MAX) || undefined
    const sent = s.draft.value
    return send(doc.value, n, () => sent)
  }

  async function loadLatest(): Promise<boolean> {
    try {
      await d().reload?.()
    } catch (e) {
      s.error.value = failure(e, 'guide_get')
      return false
    }
    resetFromBase()
    return true
  }

  function discard(): void {
    resetFromBase()
    s.savedVersion.value = null
  }

  async function history(): Promise<HistoryResult> {
    try {
      const entries = await vault().authed((t) => api().historyList(t, slug))
      if (entries === undefined) return { ok: false, reason: 'auth', message: authFailure().message }
      return { ok: true, entries: [...entries].sort((a, b) => b.version - a.version) }
    } catch (e) {
      const f = failure(e, 'guide_history_list')
      return { ok: false, reason: f.kind as Exclude<EditorErrorKind, 'conflict' | 'invalid'>, message: f.message }
    }
  }

  async function restore(version: number): Promise<SaveOutcome> {
    if (s.saving.value) return 'busy'
    let raw: unknown
    try {
      raw = await vault().authed((t) => api().historyGet(t, slug, version))
    } catch (e) {
      s.error.value = failure(e, 'guide_history_get')
      return s.error.value.kind
    }
    if (raw === undefined) { s.error.value = authFailure(); return 'auth' }
    const old = normalizeDoc(raw, { allowData: allowData() })
    if (!old) { s.error.value = { kind: 'invalid', message: EDITOR_MESSAGES.missingVersion }; return 'invalid' }
    // on failure send() leaves the current draft untouched; on ok the draft becomes the restored plan
    return send(old, `restore v${version}`, () => toDraft(old))
  }

  function copyText(): string {
    return JSON.stringify(doc.value, null, 1)
  }

  return {
    draft: s.draft, baseVersion: s.baseVersion, dirty: s.dirty, saving: s.saving, conflict: s.conflict, error: s.error,
    savedVersion: s.savedVersion, resumed: s.resumed, draftStored: s.draftStored, dropped, errors, bytes, needsUnlock, sqlMissing,
    start, sync, update, save, loadLatest, discard, history, restore, copyText,
  }
}
