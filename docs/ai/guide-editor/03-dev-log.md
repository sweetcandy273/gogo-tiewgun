# Dev log: guide-editor
Batching (orchestrator): R1 = A{T1,T2,T3,T4} ∥ B{T7}; R2 = C{T5,T6a,T6b} ∥ D{T8,T10} ∥ E{T11,T12}; R3 = F{T9,T13,T14,T15}; then review gate + security audit; QA T16.
Dev agent = general-purpose (Vue/TS), reviewer = go-reviewer adapted / independent review agent.

## Rounds

## R1-B (T7)
Files (new only): `src/lib/useVaultToken.ts`, `src/lib/useVaultToken.test.ts` (24 tests, written first), `src/components/VaultUnlockSheet.vue`.
No other file touched; BookingsView unchanged (keeps its own copy).

Exported API:
- `useVaultToken(slug: string, deps?: VaultTokenDeps): VaultToken`
  - `VaultTokenDeps = { kv?: VaultKV; api?: Pick<VaultApi,'unlock'>; label?: () => string; online?: () => boolean }` (defaults: try/catch localStorage, `vaultApi`, `me.value || 'device'`, `navigator.onLine`)
  - `VaultToken = { token: Readonly<Ref<string|null>>; message: Ref<string|null>; unlocking: Readonly<Ref<boolean>>; remembered: Readonly<Ref<boolean>>; unlock(code): Promise<string|null>; forget(msg?): void; authed<T>(fn: (t: string) => Promise<T>): Promise<T|undefined> }`
- `EXPIRED_MESSAGE = 'หมดอายุ ใส่รหัสอีกครั้ง'`, `OFFLINE_UNLOCK_MESSAGE = 'ไม่มีเน็ต ต้องต่อเน็ตตอนปลดล็อก'`
- `VaultUnlockSheet.vue`: props `{ slug: string; title?: string; hint?: string }`, emits `unlocked(token: string)`, `close()`. Bottom sheet (same shell as BookingForm), 6-digit password input, messages from `failureMessage`, backdrop/X/ยกเลิก/Esc close, toast "จำเครื่องไม่ได้ ต้องใส่รหัสทุกครั้ง" when storage refused the token.

Behaviour / deviations from the design one-liner:
- State is shared per slug at module level (one token/message/unlocking ref per slug), re-synced from storage on each `useVaultToken` call, so sheet + editor see the same token. A token that storage refused stays in memory (`remembered=false`) until `forget`.
- `unlock` also exposes the message via `message` ref; non-6-digit codes never hit the server ('ใส่เลข 6 หลัก'); a second call while one runs returns null without calling the server.
- `authed` mirrors BookingsView: on `VaultAuthError` it clears the token (`clearVault`, which also drops the offline bookings copy, risk 6) and sets `message = EXPIRED_MESSAGE`, then **returns undefined (does not rethrow)**; T8 should detect auth expiry via `token.value === null` after an `undefined` result. Other errors are rethrown with the token kept.
- `npm ci` was run because `node_modules` was missing (lockfile only, no package changes).

## R1-A (T1–T4)
Dev: general-purpose agent (Vue/TS). Test-first per task (test written → seen failing → implemented → green).

### Files
- `src/trips/registry.ts` (types only): added `DayCard`, `DayPhoto`, `PhraseSection = Guide['phrases'][number]`; `Day.cards/photos` use them (same shape, backward compatible); DayItem.title/body comment now says "sanitized HTML (normalizeDoc)". `Day.city/date/tz`, `DayItem.tz` stay optional.
- `src/lib/guideDoc.ts` + `guideDoc.test.ts` (70 tests) — T1
- `src/lib/guideEdit.ts` + `guideEdit.test.ts` (26 tests) — T2
- `src/lib/guideCache.ts` + `guideCache.test.ts` (20 tests) — T3
- `src/lib/guideRepo.ts` + `guideRepo.test.ts` (24 tests) — T4
- `src/trips/qingdao-2027/guide.json`: one-time normalization (see below).

### Exported signatures
guideDoc.ts
```ts
interface GuideDoc { days: Day[]; phrases: PhraseSection[] }
DATE_RE, TZ_RE, TIME_RE, ACCENT_RE; TAG_KINDS = ['ok','new','est','chk','nav'] as const; type TagKind
DOC_WARN_BYTES = 350_000; DOC_MAX_BYTES = 400_000
materializeDoc(g: Guide): GuideDoc
mergeGuide(base: Guide, doc: GuideDoc): Guide
safePhotoSrc(src: string, opts?: { allowData?: boolean }): string | null
normalizeDoc(v: unknown, opts?: { allowData?: boolean }): GuideDoc | null
validateDoc(d: GuideDoc): { path: string; msg: string }[]
docBytes(d: GuideDoc): number
```
guideEdit.ts
```ts
type DraftItem/DraftCard/DraftPhoto/DraftPhrase = X & { id: string }; type DraftDay; type DraftSection; interface Draft { days: DraftDay[]; phrases: DraftSection[] }
newId(): string
toDraft(d: GuideDoc, id?: () => string): Draft;  fromDraft(d: Draft): GuideDoc
normalizeDraft(v: unknown, opts?: { allowData?: boolean }, id?: () => string): Draft | null   // NEW (see deviations)
move<T>(list: T[], i: number, dir: -1 | 1): T[]
addDay(d: Draft, id?: () => string): Draft
removeDay(d: Draft, dayId: string): Draft;  countItems(d: Draft, dayId: string): number
moveItemToDay(d: Draft, fromDay: string, itemId: string, toDay: string): Draft
upsert<T extends {id:string}>(list: T[], v: T): T[];  removeById<T extends {id:string}>(list: T[], id: string): T[]
```
guideCache.ts (KV = `VaultKV` from vault.ts, default `localStorage`)
```ts
interface CachedGuide { version: number; savedAt: number; data: GuideDoc }
interface StoredDraft { baseVersion: number; draft: Draft; savedAt: number }
readGuideCache(slug, kv?, opts?: { allowData?: boolean }): CachedGuide | null      // key gogo-guide-<slug>, runs normalizeDoc
writeGuideCache(slug, version, data, kv?, now?: number): void
clearGuideCache(slug, kv?): void
readDraft(slug, kv?, opts?): StoredDraft | null                                     // key gogo-guide-draft-<slug>, runs normalizeDraft
writeDraft(slug, d: StoredDraft, kv?): boolean                                       // false = storage full/blocked
clearDraft(slug, kv?): void
```
guideRepo.ts
```ts
type GuideRemote; type GuideSaveResult; interface HistoryEntry; class GuideSqlMissingError; interface GuideApi  (as in design)
guideRpcError(e: { code?: string; message?: string }): Error   // 28000/vault_unauthorized → VaultAuthError (from vaultRepo); PGRST202/42883/"could not find the function" → GuideSqlMissingError; else Error(message) + .code
parseRemote(v: unknown): GuideRemote;  parseSaveResult(v: unknown): GuideSaveResult
createLocalGuideApi(kv: VaultKV, now?: () => number): GuideApi
guideApi: GuideApi
```

### Deviations from the design
1. `TIME_RE` is `/^$|\d{1,2}:\d{2}/` (empty, or contains an H:MM), not strict `^\d{2}:\d{2}`. The bundled plan uses labels like `~14:30`, `→ 07:00`, `16:00–19:05`; a strict rule would make validateDoc block the first import (AC-36/37). It matches what `now.ts parseStart` can read. Message: 'เวลาต้องเป็น HH:MM หรือเว้นว่าง'.
2. Added `normalizeDraft` (guideEdit.ts): a stored draft goes through `normalizeDoc` but keeps its ids (so `edit/day/:id` still works after a reload); missing/duplicate ids are replaced. Used by `readDraft` (Risk 1: draft resume passes the sanitize boundary).
3. Optional trailing params added (non-breaking): `toDraft/addDay(…, id?)`, `readGuideCache/readDraft(…, opts?: {allowData})` (demo data: photos), `writeGuideCache(…, now?)`, `createLocalGuideApi(kv, now?)`. `writeDraft` returns boolean (design: void).
4. Extra exports for tests: `guideRpcError`, `parseRemote`, `parseSaveResult`, `newId`, `TagKind`, `CachedGuide`, `StoredDraft`, Draft* types.
5. `validateDoc` also returns `{ path: '', msg: 'แผนใหญ่เกินไป' }` when docBytes > DOC_MAX_BYTES; date check also rejects impossible dates (2027-02-30). Day `title` and card `title` are plain text (rendered with `{{ }}`), so not passed through sanitizeRich; item title/body and card body are.
6. `materializeDoc` defaults `city` to `g.amapCity` when the day has none; `date` is omitted when unknown (cannot be invented).
7. Local demo api accepts any 64-hex token (what LocalVault issues); anything else → VaultAuthError. Storage keys `gogo-demo-guide-<slug>`, `gogo-demo-guide-history-<slug>`. Size check uses JSON UTF-8 bytes (server uses pg_column_size). `guideApi`'s demo KV looks up `localStorage` lazily so the module imports in node tests.
8. safePhotoSrc allows: `https://` URLs, `/path` (not `//`), plain relative paths without `:`, and `data:image/(png|jpeg|webp|gif);base64,…` only with allowData. Rejects whitespace, quotes, `<>`, backslash, backtick.

### guide.json one-time normalization (approved by user)
`normalize(materialize(qingdao))` differed only by sanitizeRich canonicalization; 2 strings rewritten with sanitizeRich, nothing else (file re-serialized with the same 1-space JSON format, diff = 2 lines):
- `days[0].cards[1].body`: whitespace between list items removed: `…</li> <li>รถไฟฟ้าสาย 3 …` → `…</li><li>รถไฟฟ้าสาย 3 …`
- `days[3].items[5].body`: `St. Michael's Cathedral` → `St. Michael&#39;s Cathedral` (renders identically via v-html)

### Results
- `npm test`: Test Files 19 passed (19), Tests 387 passed (387) (new: 140 in guideDoc/guideEdit/guideCache/guideRepo)
- `npm run typecheck` (vue-tsc -b): passes, no errors

## R2-C (T5, T6a, T6b)
Dev: general-purpose agent (Vue/TS). Tests first for useGuide and usePlanNow (written → failing → green).
Note: a duplicate dev briefly overwrote `useGuide.test.ts` at ~15:25 (coordinator stopped it). All four contested files
(useGuide.ts, useGuide.test.ts, tripContext.ts, TripLayout.vue) were re-read and restored to this round's version.

### Files
- `src/lib/useGuide.ts` + `useGuide.test.ts` (15 tests) - T5
- `src/lib/tripContext.ts` (TripCtx reactive guide + meta + applySaved + reloadGuide) - T5
- `src/views/trip/TripLayout.vue` (uses useGuideLoader; no longer imports `guides`) - T5
- `src/lib/usePlanNow.ts` + `usePlanNow.test.ts` (3 tests), `src/components/NowCard.vue`, `src/views/trip/OverviewView.vue` - T6a
- `src/views/trip/DayView.vue`, `PhrasesView.vue`, `InfoView.vue` - T6b
- BookingsView/ExpensesView/OutfitsView only use `trip`/`base` (unchanged). TripsView still uses the bundled registry.

### API
```ts
// useGuide.ts
type GuideSource = 'remote' | 'cache' | 'bundled'
interface GuideMeta { version: number; source: GuideSource; error: string | null; loading: boolean }
type FetchOutcome = { remote: GuideRemote } | { error: unknown }
interface ResolvedGuide { doc: GuideDoc; version: number; source: GuideSource; error?: string; cache: 'write' | 'clear' | 'keep' }
const SQL_MISSING_MESSAGE /* = GuideSqlMissingError message */, BROKEN_DOC_MESSAGE
bundledDoc(base: Guide, opts?: { allowData?: boolean }): GuideDoc            // normalizeDoc(materializeDoc(base))
resolveGuide(base: Guide, outcome: FetchOutcome, cache: CachedGuide | null, opts?): ResolvedGuide
interface GuideLoaderDeps { api?: GuideApi; kv?: VaultKV; guides?: Record<string, Guide>; allowData?: boolean }
interface GuideLoader {
  guide: Readonly<ShallowRef<Guide | null>>
  meta: Readonly<Ref<GuideMeta>>
  applySaved(data: GuideDoc, version: number): boolean
  reloadGuide(): Promise<void>
}
useGuideLoader(slug: MaybeRefOrGetter<string>, deps?: GuideLoaderDeps): GuideLoader
// tripContext.ts
interface TripCtx { trip: Ref<Trip>; guide: Readonly<ShallowRef<Guide | null>>; meta: Readonly<Ref<GuideMeta>>; base: string;
  applySaved(data: GuideDoc, version: number): boolean; reloadGuide(): Promise<void> }
// usePlanNow.ts
usePlanNow(guide: MaybeRefOrGetter<Guide | null>): { state: ComputedRef<NowState>; now: Ref<number>; timeline: ComputedRef<PlanPoint[]> }
```
resolveGuide matrix: row → normalized doc / remote version / write cache; row whose data fails normalizeDoc → bundled,
**remote version kept** (so a save replaces it instead of conflicting), BROKEN_DOC_MESSAGE, clear cache; null → bundled v0, clear cache;
GuideSqlMissingError → bundled v0 + SQL_MISSING_MESSAGE (cache ignored, kept); network error → cache ?? bundled, no error;
other error → cache ?? bundled + error message + `console.warn('guide_get', code)`.
Loader: first paint synchronous from cache ?? bundled (meta.loading=true), then exactly one `api.get`; a run counter drops
late answers (slug changed, reloadGuide, or applySaved happened meanwhile). `applySaved` runs normalizeDoc again
(idempotent), sets meta `{version, source:'remote', error:null}` and writes the cache; returns false and changes nothing
if the doc does not normalize or the slug has no bundled guide. `allowData` defaults to `isDemo`. Default KV is a
non-throwing localStorage wrapper.

### Deviations
1. `applySaved(data, version)`: design order (doc, v). The R2 brief said (version, data), but the design and the editor
   dev's `useGuideEditor.test.ts` both use (doc, version), so I followed those.
2. Loader method is `reloadGuide` (design: `reload`), the same name as on TripCtx. The loader also returns a boolean from applySaved.
3. `usePlanNow` also returns `timeline` (for tests), and uses `onScopeDispose` (guarded by getCurrentScope) instead of
   onBeforeUnmount, so it also works in an effect scope.
4. Views: `v-for` keys changed from content (label/title/src/zh/section/tag text) to indexes, because duplicate values in
   edited data would give duplicate keys. NowCard returns null if the current item no longer exists after a swap.
   DayView's v-html comment now describes the normalizeDoc invariant.
5. No new stale banner: TripLayout's existing offline banner already covers source='cache'. `meta.error` is for the editor (T9/T15).

### Results (15:28)
- `npm test`: 23 files / 456 tests pass. The only failing file is `src/lib/useGuideEditor.test.ts` (34 failing, T8, another dev mid-edit).
- `npm run typecheck`: 0 errors outside `src/lib/useGuideEditor.test.ts`. That file's errors are all in it, e.g. `Property 'message' does not exist on type 'GuideEditor'`.
- `npm run build`: fails only at its vue-tsc step for the same file. `npx vite build` on its own: `✓ built in 1.02s`.

## R2-E (T11, T12)
Dev: general-purpose agent (Vue/TS). Test-first for the pure parts (markupInsert, photoPick, repo prefix: tests written → seen failing → implemented → green).

### Files
- NEW `src/lib/markupInsert.ts` + `markupInsert.test.ts` (27 tests) — chip insertion helper (kept out of guideEdit.ts)
- NEW `src/lib/photoPick.ts` + `photoPick.test.ts` (8 tests) — upload flow rules for PhotoForm (offline / >5 MB / safe src) + bundled photo list
- NEW `src/components/MarkupField.vue`, `ItemForm.vue`, `CardForm.vue`, `PhotoForm.vue`
- CHANGED `src/lib/repo.ts` (uploadPhoto prefix, `photoPath`, `PHOTO_PREFIX_ERROR`, `SupabaseRepo`/`LocalRepo` exported, SupabaseRepo takes an optional client) + `repo.test.ts` (+18 tests)

### APIs
```ts
// markupInsert.ts
MARKUP_KINDS = ['bold','zh','chk','est','ok','nav','mono','list'] as const; type MarkupKind
insertAtCursor(text, selStart, selEnd, kind): { text: string; cursor: number }
//  inline kinds wrap the selection (`**sel**`, `{zh:sel}`; '*' resp. '{}' stripped from sel); empty selection → cursor inside the marker
//  'list' prefixes every touched line with "- " (existing bullets untouched); indices clamped, reversed selection normalized

// photoPick.ts
OFFLINE_UPLOAD_MESSAGE = 'ต้องออนไลน์เพื่ออัปโหลดรูป'; TOO_BIG_MESSAGE; BAD_SRC_MESSAGE; MAX_PHOTO_BYTES = 5 MiB; GUIDE_PHOTO_PREFIX = 'guide/'
interface PhotoDeps { online(): boolean; compress(f: File): Promise<Blob>; upload(tripId, blob, prefix?): Promise<{url,path}>; allowData: boolean }
uploadGuidePhoto(tripId, file, deps): Promise<string>   // src passing safePhotoSrc, or rejects with a Thai message
bundledPhotos(slug, srcs: readonly (string|null|undefined)[]): string[]   // unique safe '/trips/<slug>/...' only

// repo.ts
Repo.uploadPhoto(tripId: string, blob: Blob, prefix?: string): Promise<{ url: string; path: string }>  // impls: prefix = ''
photoPath(tripId, prefix = '', id = crypto.randomUUID()): string  // `${prefix}${tripId}/${id}.jpg`, bucket stays 'clothes'
PHOTO_PREFIX_ERROR = 'ที่เก็บรูปไม่ถูกต้อง'  // prefix must be '' or one+ "segment/" ([A-Za-z0-9_-][A-Za-z0-9_.-]*/); '..', leading '/', '//', '\', spaces, scheme rejected
```

### Components
| Component | Props | Emits |
|---|---|---|
| `MarkupField` | `modelValue: string` (sanitized HTML), `id?`, `label?`, `rows?=4`, `placeholder?`, `maxlength?=4000`, `preview?=true`, `chips?: MarkupKind[]` (default all) | `update:modelValue(html)` = fromMarkup(text) |
| `ItemForm` | `item: DraftItem \| null` (null = new) | `save(item: DraftItem)` (same id when editing, `newId()` when new), `delete()`, `close()` |
| `CardForm` | `card: DraftCard \| null` | `save(card: DraftCard)`, `delete()`, `close()` |
| `PhotoForm` | `tripId: string`, `slug: string`, `photo: DraftPhoto \| null`, `bundled?: readonly (string\|null\|undefined)[]` | `save(photo: DraftPhoto)`, `delete()`, `close()` |

- All four forms: bottom sheet shell of BookingForm/ClothForm, Thai labels, targets ≥44 px (`min-h-11`/`size-11`), backdrop / X / Esc close, two-step delete confirm in the form (only when editing).
- MarkupField: text = toMarkup(modelValue) on load; re-loads only when modelValue changes from outside (its own echo keeps the cursor). Chips use `@pointerdown.prevent` so the textarea keeps focus/selection. Preview is `v-html` of fromMarkup output (sanitizeRich, allow-list) in `.rich`.
- ItemForm: time (text, TIME_RE), optional tz (TZ_RE), title (MarkupField rows 2, chips B/中/ต้องเช็ก/ประมาณ, no preview), body (MarkupField), zh one per line (trimmed, empties dropped), tags rows (kind select TAG_KINDS with Thai labels + text, add/remove; empty-text rows dropped on save), minor checkbox. Messages = validateDoc's: 'เวลาต้องเป็น HH:MM หรือเว้นว่าง', 'ใส่ชื่อรายการ', 'เขตเวลาต้องเป็น +HH:MM'. `tz` key omitted when empty.
- PhotoForm: "เลือกรูปจากเครื่อง" → uploadGuidePhoto (offline refused before compress; compressImage; >5 MB refused; `repo.uploadPhoto(tripId, blob, 'guide/')`; network error → offline message; result must pass safePhotoSrc with allowData = isDemo). "รูปในทริป" grid from `bundled` (T13 passes e.g. hero.src, hotel photos, existing day photos). Draft changes only on "ตกลง" (upload failure leaves it unchanged, AC-24). Remove = `delete` event (storage file kept, AC-25).

### Deviations
1. Storage path: PhotoForm passes prefix `'guide/'` (as in 02-design Editor UX), so the file is `clothes/guide/<tripId>/<uuid>.jpg` (= the Gate-1 decision "guide/<tripId>/"). The task text said prefix `guide/${tripId}/`, which with "prefix + existing scheme" would give `guide/<tripId>/<tripId>/…`; not done.
2. Extra new file `src/lib/photoPick.ts` (pure, tested) so the AC-23/24/39 rules are unit-tested instead of living only in the .vue.
3. `SupabaseRepo` / `LocalRepo` are now exported and SupabaseRepo has `constructor(client = supabase)` so the Supabase path can be tested with a fake client. `repo` singleton and OutfitsView's `uploadPhoto(trip.id, blob)` unchanged (path stays `<tripId>/<uuid>.jpg`).
4. LocalRepo validates the prefix too (same error), then returns a data: URL as before.
5. CardForm requires a title or a body ('ใส่หัวข้อหรือรายละเอียดการ์ด'); validateDoc has no card rule, so an empty card can't be created from the form but is still valid in a doc.
6. ItemForm also edits the optional `tz` (design Editor UX) although T11's line did not list it.

### Results
- `npm test`: Test Files 1 failed | 23 passed (24), Tests 31 failed | 456 passed (487). All 31 failures are in `src/lib/useGuideEditor.test.ts` (another dev's in-progress T-file; `TypeError: it.zh is not iterable` at guideEdit.ts:35 from its partial fixtures). Excluding it: Test Files 23 passed (23), Tests 456 passed (456).
- `npm run typecheck`: only errors are in `src/lib/useGuideEditor.test.ts` (TS2739 missing zh/tags/minor, pinyin/read in fixtures); none in R2-E files.
- Not checked in a browser yet (components are not mounted by any view until T13).

## R2-D (T8, T10)
Dev: general-purpose agent (Vue/TS). Test-first: `useGuideEditor.test.ts` (31 tests) written before `useGuideEditor.ts`.
Files (new only): `src/lib/useGuideEditor.ts`, `src/lib/useGuideEditor.test.ts`, `src/components/GuideSaveBar.vue`, `src/components/GuideHistorySheet.vue`.
No Round-1 lib file changed. tripContext / TripLayout / views / router are NOT imported or touched.
Note: a duplicate developer briefly overwrote `useGuideEditor.test.ts` (with `message` / `exportText` fields that this API does not have). The file was rewritten to match this implementation. The R2-E note above about 31 failures in this file refers to the state before this round finished.

### useGuideEditor API (`src/lib/useGuideEditor.ts`)
```ts
useGuideEditor(slug: string, deps: GuideEditorDeps): GuideEditor   // one store per slug at module level; the latest deps win
interface GuideEditorDeps {
  base(): GuideDoc                                // normalized doc currently shown (stored doc, or materializeDoc(bundled) at v0)
  version(): number                               // its version (ctx.meta.value.version); 0 = nothing stored
  onSaved(version: number, data: GuideDoc): void  // wire to ctx.applySaved(data, version)  (note the argument order)
  reload?(): Promise<unknown>                     // wire to ctx.reloadGuide
  api?: GuideApi; kv?: VaultKV; vault?: VaultToken; online?: () => boolean; now?: () => number
  allowData?: boolean                             // default !supabase (demo data: photos)
}
interface GuideEditor {
  draft: ShallowRef<Draft>; baseVersion: Ref<number>; dirty: Ref<boolean>; saving: Ref<boolean>
  conflict: Ref<number|null>; error: Ref<EditorError|null>; savedVersion: Ref<number|null>
  resumed: Ref<boolean>; draftStored: Ref<boolean>
  errors: ComputedRef<{path,msg}[]>; bytes: ComputedRef<number>; needsUnlock: ComputedRef<boolean>
  start(): void; update(fn: (d: Draft) => Draft): void; save(note?: string): Promise<SaveOutcome>
  loadLatest(): Promise<boolean>; discard(): void; history(): Promise<HistoryResult>
  restore(version: number): Promise<SaveOutcome>; copyText(): string
}
type EditorErrorKind = 'conflict'|'invalid'|'offline'|'auth'|'sql'|'error'; interface EditorError { kind; message }
type SaveOutcome = 'ok' | EditorErrorKind | 'blocked' | 'busy'
type HistoryResult = { ok: true; entries: HistoryEntry[] } | { ok: false; reason: 'offline'|'auth'|'sql'|'error'; message: string }
export const NOTE_MAX = 200, EDITOR_MESSAGES = { invalid, offline, expired, missingVersion, conflict(v) }
```
Wiring for T9/T13: `useGuideEditor(slug, { base: () => fromGuide(ctx.guide.value), version: () => ctx.meta.value.version, onSaved: (v, d) => ctx.applySaved(d, v), reload: ctx.reloadGuide })`.
`base()` must return the normalized GuideDoc (`{ days, phrases }` of ctx.guide; at v0 that is the materialized bundled plan), so the first save imports the whole plan (AC-36).

### Behaviour
- `start()`: the first call reads a stored draft (`readDraft`, sanitized). If its `baseVersion` equals `version()` the draft is resumed (dirty, `resumed=true`). If it is older, it is still resumed, but `conflict = version()` and the "มีคนแก้ไปแล้ว (vN)" banner is set (saving would conflict anyway). With no stored draft, it starts from `toDraft(base())`. Later calls keep a dirty draft, or refresh from base when clean (this picks up applied saves/reloads).
- `update(fn)` sets dirty, clears `savedVersion` and any non-conflict error, then calls `writeDraft`. `draftStored=false` when storage refused the draft.
- `save(note)`: the note is trimmed, capped at 200, and sent as undefined when empty. It returns 'blocked' when `validateDoc` has errors (no call is made) and 'busy' while a save is running. With no token it returns 'auth' and makes no call. Otherwise it calls `vault.authed(api.save(token, slug, doc, baseVersion, note))`:
  ok → baseVersion=v, dirty=false, clearDraft, savedVersion=v, onSaved(v, doc). If the draft was edited while the save ran, it stays dirty and is re-stored with the new baseVersion.
  conflict → `conflict=v`. invalid → 'แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง'. undefined from authed (VaultAuthError, token cleared) → 'auth' with 'หมดอายุ ใส่รหัสอีกครั้ง', and `needsUnlock` becomes true. isNetworkError → 'ออฟไลน์ ยังไม่ได้บันทึก'. GuideSqlMissingError → 'sql'. Anything else → 'error' with `console.warn(fn, code)`. Every failure keeps the draft, and the outbox is never used.
- `loadLatest()` awaits `deps.reload()`, then resets from base. If the reload fails, it keeps the draft and returns false.
- `restore(v)`: `historyGet` → `normalizeDoc` (the sanitize boundary) → save with expected=baseVersion and note `restore vN`. On ok the draft becomes the restored plan. On any failure the current draft is untouched. A missing version gives 'ไม่พบเวอร์ชันนี้ หรือข้อมูลเสีย'.
- `history()` sorts newest first.

### Components
- `GuideSaveBar.vue` props: `{ dirty: boolean; saving?; bytes: number; errors?: {path,msg}[]; error?: EditorError|null; conflict?: number|null; savedVersion?: number|null; needsUnlock?: boolean; draftStored?: boolean }`.
  Emits: `save(note: string)`, `reload()` (only after the inline "ทิ้งการแก้ไขของฉัน?" confirm), `copy()`, `unlock()`, `history()`, `jump(path)`.
  It is sticky at `bottom: calc(4.25rem + safe-area)` (above the trip tab bar) and shows "ยังไม่บันทึก · N kB" (amber at ≥350 kB), "บันทึกแล้ว (vN)", a list of validation errors you can tap, the offline/invalid/auth/sql messages, and the conflict banner with [โหลดล่าสุด] [คัดลอกแผนของฉัน]. The note field is ≤200 and cleared after a save. Save is disabled during errors, a conflict or a save. When `needsUnlock` is set, the save button becomes "ใส่รหัส".
- `GuideHistorySheet.vue` props: `{ load: () => Promise<HistoryResult>; current?: number; dirty?: boolean; busy?: boolean }`. Emits: `restore(version)`, `unlock()`, `close()`.
  It uses the same bottom-sheet shell as BookingForm and lists up to 30 entries newest first as `vN · d MMM HH:mm · note`, with the current version marked "ปัจจุบัน". "กู้คืน" opens an inline confirm, which warns when the draft is dirty. Failures show the message plus "ใส่รหัส" (auth) or "ลองใหม่".
  The parent should call `editor.restore(v)` and close the sheet itself. Copying to the clipboard is done by the parent: `copyText(editor.copyText())` from lib/copy.

### Deviations
1. The conflict button says "โหลดล่าสุด" (AC-32 and the design), not "โหลดใหม่" as written in the task prompt.
2. `onSaved(version, data)` has the version first (as in the task prompt), and `ctx.applySaved(data, version)` has the data first, so the wiring swaps them.
3. `conflict` / `error` / `savedVersion` / `resumed` / `draftStored` / `needsUnlock` were added to the design's store shape. `history()` returns a HistoryResult union instead of throwing.
4. A stale stored draft (older baseVersion) is resumed and flagged as a conflict, rather than being silently dropped.
5. The components take plain props/emits, not the editor object, so they stay testable and decoupled.

### Results
- `npm test`: Test Files 24 passed (24), Tests 487 passed (487) (31 in useGuideEditor.test.ts)
- `npm run typecheck` (vue-tsc -b): no errors
- `npm run build`: ✓ built
- Not checked in a browser: nothing mounts GuideSaveBar or GuideHistorySheet until T9/T13.

## R3-F (T9, T13, T14, T15)
Dev: general-purpose agent (Vue/TS). Test-first for the pure part (`editNav.test.ts` written → seen failing → implemented → green).

### Files
- NEW `src/lib/editNav.ts` + `editNav.test.ts` (28 tests): `isEditPath`, `leaveNeedsConfirm`, `dayName`, `parseDayIndex`, `dayIdAt`, `errorTarget`, `describeErrors`, `tzOptions`, `accentOptions`, `DEFAULT_ACCENTS`
- NEW `src/lib/useTripEditor.ts` (composable shared by the 3 edit views: ctx → useGuideEditor wiring, unlock/history sheet state, save/reload/copy/restore/jump handlers, leave guard + beforeunload)
- NEW `src/components/ConfirmSheet.vue` (props `title, message?, confirmLabel?, cancelLabel?, danger?=true`; emits `confirm`, `cancel`), `DayMetaForm.vue` (props `day: DraftDay, isNew?, usedAccents?`; emits `save(day)`, `close`), `PhraseSectionForm.vue` (props `section: DraftSection|null`; emits `save(section)`, `delete`, `close`)
- NEW `src/views/trip/GuideEditView.vue` (T9), `DayEditView.vue` (T13), `PhrasesEditView.vue` (T14)
- CHANGED `src/router.ts` (3 routes), `TripLayout.vue` (quick button hidden on edit routes), `DayView.vue` / `OverviewView.vue` / `PhrasesView.vue` (entry buttons, T15)

### Routes (children of /t/:slug)
- `edit` (name `edit`) → GuideEditView; `edit?day=n` (from DayView) opens `edit/day/<id of draft day n>` when the draft is clean, else highlights/scrolls to row n.
- `edit/day/:id` (name `edit-day`, props) → DayEditView; unknown id → same index in the draft if ids were rebuilt, else `replace(/edit)`.
- `edit/phrases` (name `edit-phrases`) → PhrasesEditView.

### Behaviour
- Wiring: `useGuideEditor(slug, { base: () => ({days, phrases} of ctx.guide), version: () => ctx.meta.value.version, onSaved: (v, d) => ctx.applySaved(d, v), reload: ctx.reloadGuide })`.
- `editor.start()` is called once per slug (module-level set), then again only when the stored version moved on and the draft is clean (watch on `ctx.meta.version`). Reason: `start()` on a clean draft rebuilds it with fresh ids, which would break `edit/day/:id` links when moving between edit views.
- No token: unlock sheet opens on mount (AC-08); the views still show the draft read-only with a "ใส่รหัส" card, and no ↑↓/edit/add/delete/save controls are rendered (AC-10). The save bar shows only when unlocked or when a dirty draft exists (then its button is "ใส่รหัส", AC-11). A save/history 'auth' outcome reopens the sheet.
- Leave guard (AC-33): `onBeforeRouteLeave` → ConfirmSheet "ทิ้งการแก้ไข?" when dirty and the target is outside `/edit*`; on confirm the draft is discarded in `onUnmounted` (discarding earlier rebuilt ids and DayEditView's follow-redirect cancelled the navigation; found in the browser check). `beforeunload` is set while dirty.
- Save-bar errors are prefixed with where they are ("DAY 3 รายการที่ 4: ...", `describeErrors`); tapping one jumps to that day / the phrases page.
- "คัดลอกแผนของฉัน": `navigator.clipboard.writeText` + toast 'คัดลอกแผนของฉันแล้ว'; falls back to `copyText` (lib/copy) only on failure, because copyText's toast would print the whole JSON.
- DayEditView: items (↑↓, tap = ItemForm, ⋯ menu = edit / "ย้ายไปวัน…" via `moveItemToDay` / delete with ConfirmSheet), cards (↑↓, tap = CardForm, 🗑 confirm), photos (↑↓, tap = PhotoForm, 🗑 confirm "เอารูปนี้ออกจากวัน?"), "แก้หัววัน" (DayMetaForm). PhotoForm bundled list = hero.src + hotel photos + all draft day photos.
- GuideEditView: day rows (tap → day page; ↑↓ ✎ 🗑 toolbar), "เพิ่มวัน" opens DayMetaForm with `addDay`'s candidate and appends only on save (then opens the new day), delete confirm shows the item count (AC-15), resumed-draft banner with "ทิ้งร่าง", `meta.error` (SQL missing) banner, link to the phrases editor.
- PhraseSectionForm edits the section and its phrase rows in one sheet (add/remove/↑↓ rows; empty rows dropped; meaning + zh required per non-empty row).

### Deviations
1. PhrasesView's entry button says "แก้ไขคำศัพท์" (not "แก้ไขแผน") since it opens the phrases editor; DayView/Overview say "แก้ไขแผน".
2. DayView links to `edit?day=n` (index), not straight to `edit/day/<id>`: read views have no draft ids. GuideEditView maps index → id.
3. Phrase add/edit/delete/reorder happens inside PhraseSectionForm (per design "section plus its phrase rows"), not as separate rows on the page.
4. Extra composable `useTripEditor.ts` (not in the design) to avoid repeating the wiring in three views.
5. DayMetaForm validates through `validateDoc` on the single day (same messages as the save check); empty city/date/tz keys are omitted.

### Browser check (demo mode, 375×812, Claude Browser pane, `npm run dev`)
Overview "แก้ไขแผน" → /edit → unlock sheet → 123456 → controls appear; reorder DAY 3 ↓ (order changed); open day → ItemForm opens; ⋯ → ย้ายไป DAY 4 (11 items left); save with note → "บันทึกแล้ว (v1)", URL id kept; edit + tap tab → "ทิ้งการแก้ไข?" → confirm → Overview shows saved order, draft key cleared, quick button back (hidden on edit routes); DayView day/4 "แก้ไขแผน" → edit/day/<id> of the same day; PhrasesView "แก้ไขคำศัพท์" → section form → add phrase → save v2 → history lists v2 (ปัจจุบัน) / v1 "test move" → restore v1 → v3, phrase gone; token removed → /edit shows 0 move/delete buttons, no save, unlock sheet open; add day (form, new day page opens), draft survives full reload, delete day confirm → 7 days. No console errors, no horizontal scroll at 375 px.
Not checked: photo upload from device (needs a file picker), conflict banner (needs a second writer), offline save, 360 px width specifically.

### Results
- `npm test`: Test Files 25 passed (25), Tests 515 passed (515) (+28 editNav)
- `npm run typecheck`: no errors
- `npm run build`: ✓ built in 1.14s

## Review fixes R1
Dev: general-purpose agent, test-first (tests written/adjusted with each change). No commit, no DB connection; 011 is written but NOT run.

- A (code M1) `useGuideEditor`: new deps `ready()` and a `sync()` method. A resumed draft is compared with the server version only when `ready()` (guide_get finished OK, wired in `useTripEditor` as `!loading && source==='remote'`); before that no conflict is raised and Save works (the server decides). `sync()` runs when the loading state changes and sets a real conflict or clears a false one (only one that came from the resume check, never one from a save). Tests: 5 new in useGuideEditor.test.ts.
- B (code L1) `normalizeDocReport` (guideDoc.ts) counts dropped entries/keys (unsafe photos, non-object rows, unknown keys). `resolveGuide` puts it in `GuideMeta.dropped` (remote doc only), editor exposes `dropped`, `GuideSaveBar` shows an amber line "N รายการที่แอปอ่านไม่ได้หรือไม่ปลอดภัย ... ถ้าบันทึกต่อ จะหายไป". Cache/draft paths are not counted (they were normalized earlier).
- C (code L2/L3) touch targets `min-h-11` / `size-11` in GuideSaveBar (error rows, unlock button), GuideHistorySheet and VaultUnlockSheet close buttons. New `v-sheet` directive (`lib/sheetFocus.ts`): focus into the sheet on open, small Tab trap, focus restored on close. Applied to ItemForm, CardForm, DayMetaForm, PhotoForm, PhraseSectionForm (now `role="dialog" aria-modal aria-label`), ConfirmSheet, VaultUnlockSheet, GuideHistorySheet and the DayEditView item menu. Escape already closed all of them. Pure parts tested (sheetFocus.test.ts); not checked in a browser.
- D (code L4) `guideRpcError` returns `GUIDE_ERROR_MESSAGE` ("ระบบขัดข้อง ลองใหม่อีกครั้ง") for every non-network error, code kept on the error (console.warn only); guide_get failures show `LOAD_FAILED_MESSAGE`. `SupabaseGuide.save` maps 23505 to `{ok:false, reason:'conflict', version}` (version from guide_get, fallback 1). New test file guideRepoSupabase.test.ts (fake client via vi.mock).
- E (sec L5) `safePhotoSrc` accepts only `/trips/...` (no `..`), `https://<VITE_SUPABASE_URL origin>/storage/v1/object/public/...`, and demo data: images. Relative paths ("trips/x.webp") and other https hosts are now refused (no bundled data used them). Tests updated; `origin` option for tests.
- F (sec L1/L2, H1, M1) `supabase/migrations/011_guide_hardening.sql` (not run): guide_save with `insert ... on conflict do nothing` + FOUND check; `updated_by`/`saved_by` = "label #tokenhash6" (columns already exist from 010, `add column if not exists` kept); trips: "open trips" split into select/insert/update policies (no delete policy + revoke delete) and a BEFORE UPDATE trigger refusing id/slug changes (chosen over column grants because TripForm sends `slug` unchanged in the UPDATE and new columns would silently become read-only); `trip_delete(p_slug, p_token)` security definer, pinned search_path, requires a vault token of that trip only when `vault_config` exists for it; storage update/delete policies on `clothes` exclude the `guide/` folder. Rollback note at the bottom.
- G (H1 app) `Repo.removeTrip(id, who?)`: SupabaseRepo calls rpc `trip_delete` (never a direct DELETE); 28000 -> VaultAuthError, function missing -> `TRIP_DELETE_NEEDS_SQL` ("ต้องรัน SQL 011"). `deleteTripForGood` (tripDelete.ts) + TripsView: uses the stored vault token, opens VaultUnlockSheet on VaultAuthError and retries with the new token. LocalRepo unchanged. Tests in repo.test.ts and tripDelete.test.ts. Until 011 is run, permanent delete from the app shows the "run SQL 011" message.
- H (code L5) `.claude/launch.json` is left untracked and `.gitignore` is unchanged, as instructed. It only holds the dev-server config (no secrets): do not `git add -A` by accident; decide later whether to commit it or ignore `.claude/`.

## Round 4 improvements
Dev: test-first (tests written and seen failing before each change). No commit, no DB connection, `.claude/` untouched.

1. Save note. The `p_note` param already exists in 010/011 (`guide_save(..., p_note text default null)`, `left(p_note, 200)`), so NO new migration. `NOTE_MAX` is now 80 (useGuideEditor, input maxlength + counter near the limit in GuideSaveBar). The local demo api keeps the SQL's 200 cap (same as the server); the editor never sends more than 80. History rows show the note (wraps to 2 lines); restore rows keep `restore vN`. The field is cleared on a successful save (watch on `savedVersion`) and kept when the save fails. Tests: note round trip through local history, 80-char cap.
2. Undo after delete. `guideEdit.ts`: `takeOut` / `canRestore` / `restoreRemoved` (snapshot = node + index, ids kept, index clamped, refuses when the parent day is gone or the id already exists). `lib/useUndo.ts` (6 s timer, one pending undo, newer delete replaces it, `visible` false when it can no longer be restored) is wired in `useTripEditor` as `undo`. `components/UndoSnackbar.vue` (role=status, button min 44px) is mounted in GuideEditView (day), DayEditView (item, card, photo; menu, row and form deletes), PhrasesEditView (section). Existing ConfirmSheets are kept. Phrase rows inside PhraseSectionForm are not committed until the form is saved, so they have no undo. Tests: guideEdit (10), useUndo (4, fake timers).
3. QA defects. (a) `overflow-wrap:anywhere` on `.card`, `.rich`, PageHeader title/sub, DayView/PhrasesView headings and captions, `min-w-0` on grid/flex items; Chinese chips (`.rich .zh`, `.zh-chip`) became `inline-block; max-width:100%` instead of `nowrap`, so they stay whole when they fit and wrap only when longer than the line. (b) `useGuideEditor.sqlMissing` (dep `sqlMissing`, wired to `meta.error === SQL_MISSING_MESSAGE`): save returns 'sql' without calling the api, GuideSaveBar disables the button and shows "ยังไม่ได้รัน SQL 010". (c) `sheetFocus.ts`: sheet stack + a capture-phase document Escape listener; if focus is not inside the top sheet, the key is redirected to the top sheet only (`escapeTarget`, tested). Normal case (focus in top sheet) is unchanged.

Not checked in a browser: 360 px layout with long unbroken titles, the chip `inline-block` change across other pages, snackbar position over the save bar, stacked-sheet Escape in a real browser.
