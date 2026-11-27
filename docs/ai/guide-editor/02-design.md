# Design: guide-editor

## Overview
The plan's `days` and `phrases` move into `guide_docs.data` (010, already written). The app keeps the code-only parts of the
`Guide` (hero, flights, hotels, budget, ...) in `index.ts`, and puts a **stored doc** `{days, phrases}` on top of them.
Read order: `guide_get` → localStorage cache → bundled guide.json. Every doc goes through one normalizer, `normalizeDoc`
(shape check + `sanitizeRich` + URL/colour/tag allow-lists), before it reaches the UI. Views do no sanitizing of their own.
The trip context's `guide` becomes a `ShallowRef`. Editing happens on a client-side draft (stable ids, persisted to
localStorage), under `/t/:slug/edit/*`, unlocked with the vault token from 008. Saving uses optimistic `guide_save`.
**No new SQL.** 010 is enough (see "SQL").

## Fit with existing code
- Pure logic in `src/lib/*.ts` with `*.test.ts` next to it (Vitest, node env, no DOM). KV is injected the same way as `vault.ts`/`tripCache.ts`.
- Repo pattern: interface + Supabase impl + Local impl, singleton chosen by `supabase` (same as `vaultRepo.ts`). `VaultAuthError` is reused.
- Views under `src/views/trip/`, forms/sheets under `src/components/`. Thai UI text, English code. No new dependencies.
- `BookingsView.vue` is not refactored. The new unlock sheet reuses `vault.ts` helpers (`readToken`, `writeToken`, `clearVault`, `failureMessage`, `CODE_RE`), so it behaves and words things the same way.

## Architecture
```mermaid
flowchart LR
  subgraph Load["TripLayout (once per slug)"]
    B[guides slug: index.ts<br/>code parts + bundled days] --> M[materializeDoc]
    C[(localStorage<br/>gogo-guide-slug)] --> N
    R[guideApi.get = rpc guide_get] -->|data| N[normalizeDoc<br/>sanitizeRich + allow-lists]
    M --> N
    N --> G[mergeGuide base+doc]
    G --> S[ctx.guide ShallowRef<br/>ctx.guideMeta version/source]
    R -->|ok| W[writeGuideCache]
  end
  S --> V[DayView / Overview / NowCard / usePlanNow / PhrasesView / InfoView]
  subgraph Edit["/t/:slug/edit/*"]
    S --> D[toDraft ids] --> E[useGuideEditor draft<br/>persist gogo-guide-draft-slug]
    E -->|fromDraft + validateDoc| SV[guideApi.save = rpc guide_save token,expected]
    SV -->|ok v+1| A[ctx.applySaved doc,v] --> S
    U[VaultUnlockSheet / useVaultToken] --> E
    P[PhotoForm: compressImage → repo.uploadPhoto guide/tripId] --> E
  end
```

```mermaid
sequenceDiagram
  participant L as TripLayout
  participant K as guideCache
  participant API as guideApi
  L->>K: readGuideCache(slug) → normalizeDoc
  L->>L: ctx.guide = merge(base, cache ?? materialize(bundled)) (first paint, no spinner)
  L->>API: get(slug) (1 call)
  alt row
    API-->>L: {version,data} → normalizeDoc → ctx.guide, meta={v,'remote'}; writeGuideCache
  else null
    API-->>L: null → bundled, v=0, clearGuideCache
  else network error
    L->>L: keep cache/bundled, meta.source='cache'|'bundled'
  else PGRST202/42883
    L->>L: bundled, meta.error='ยังไม่ได้รัน SQL 010'
  end
```

```mermaid
sequenceDiagram
  participant Ed as useGuideEditor
  participant API as guideApi
  Ed->>Ed: validateDoc(fromDraft(draft)) (blocks on errors, warns ≥350 kB)
  Ed->>API: save(token, slug, doc, baseVersion, note)
  alt ok
    API-->>Ed: {ok,version} → ctx.applySaved, clear draft, toast "บันทึกแล้ว"
  else conflict
    API-->>Ed: {conflict,v} → banner "มีคนแก้ไปแล้ว (v5)" [โหลดล่าสุด][คัดลอกแผนของฉัน]
  else invalid
    API-->>Ed: "แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง", draft kept
  else VaultAuthError (28000)
    Ed->>Ed: forget token, keep draft, open unlock sheet → retry
  else network error
    Ed->>Ed: "ออฟไลน์ ยังไม่ได้บันทึก", draft kept, nothing queued
  end
```

## Modules (exported signatures)
**`src/trips/registry.ts`** (types only): export `PhraseSection = Guide['phrases'][number]`, `DayCard`, `DayPhoto`. Fix the comment on DayItem.title/body ("sanitized HTML").

**`src/lib/guideDoc.ts`** (pure)
```ts
export interface GuideDoc { days: Day[]; phrases: PhraseSection[] }
export const DATE_RE: RegExp, TZ_RE: RegExp, TIME_RE /* ^$|^\d{2}:\d{2} */, ACCENT_RE /* ^#[0-9a-fA-F]{6}$ */
export const TAG_KINDS = ['ok','new','est','chk','nav'] as const
export const DOC_WARN_BYTES = 350_000, DOC_MAX_BYTES = 400_000
export function materializeDoc(g: Guide): GuideDoc          // days/phrases with explicit city/date/tz (default '+08:00'); item tz kept
export function mergeGuide(base: Guide, doc: GuideDoc): Guide // {...base, days, phrases}
export function safePhotoSrc(src: string, opts?: { allowData?: boolean }): string | null // https:, same-origin '/...'; data:image/* only in demo
export function normalizeDoc(v: unknown, opts?: { allowData?: boolean }): GuideDoc | null
  // null if not {days[],phrases[]}; coerces each field to its type; title/body/card.body → sanitizeRich;
  // drops bad date/tz (undefined), bad accent → '#1F3A5F', unknown tag kind → 'est', photo with unsafe src dropped
export function validateDoc(d: GuideDoc): { path: string; msg: string }[] // Thai: label/title/meaning/zh/section required, date/tz/time format
export function docBytes(d: GuideDoc): number               // TextEncoder(JSON).length
```
**`src/lib/guideEdit.ts`** (pure draft ops; draft = doc where each day/item/card/photo/section/phrase has `id: string`)
```ts
export type Draft = ...; export function toDraft(d: GuideDoc, newId?: () => string): Draft; export function fromDraft(d: Draft): GuideDoc // strips ids
export function move<T>(list: T[], i: number, dir: -1 | 1): T[]           // up/down, no-op at edges
export function addDay(d: Draft): Draft                                    // city/date/tz from previous day, empty arrays
export function removeDay(d: Draft, dayId: string): Draft; export function countItems(d: Draft, dayId: string): number
export function moveItemToDay(d: Draft, fromDay: string, itemId: string, toDay: string): Draft
  // appends to target; effectiveTz = it.tz ?? from.tz ?? '+08:00'; set it.tz if ≠ target tz, else delete
export function upsert<T extends {id:string}>(list: T[], v: T): T[]; export function removeById<T extends {id:string}>(list: T[], id: string): T[]
```
**`src/lib/guideCache.ts`** (KV injected): `readGuideCache(slug, kv?) → {version, savedAt, data: GuideDoc} | null` (runs normalizeDoc),
`writeGuideCache(slug, version, data, kv?)` and `clearGuideCache(slug, kv?)` (quota errors swallowed),
`readDraft(slug, kv?) / writeDraft(slug, {baseVersion, draft, savedAt}, kv?) / clearDraft(slug, kv?)` (key `gogo-guide-draft-<slug>`).

**`src/lib/guideRepo.ts`**
```ts
export type GuideRemote = { version: number; updated_at: string; data: unknown } | null
export type GuideSaveResult = { ok: true; version: number } | { ok: false; reason: 'conflict'; version: number } | { ok: false; reason: 'invalid' }
export interface HistoryEntry { version: number; saved_at: string; note: string | null }
export class GuideSqlMissingError extends Error {}      // message 'ยังไม่ได้รัน SQL 010 (แผนเที่ยว) ใน Supabase'
export interface GuideApi {
  get(slug: string): Promise<GuideRemote>
  save(token: string, slug: string, data: GuideDoc, expected: number, note?: string): Promise<GuideSaveResult>
  historyList(token: string, slug: string): Promise<HistoryEntry[]>
  historyGet(token: string, slug: string, version: number): Promise<unknown | null>
}
export function createLocalGuideApi(kv: VaultKV): GuideApi  // demo: same semantics as 010 (version 0/conflict/invalid >400 kB/keep 30)
export const guideApi: GuideApi                              // supabase ? SupabaseGuide : createLocalGuideApi(localStorage)
```
Error mapping: 28000/`vault_unauthorized` → `VaultAuthError`, PGRST202/42883 → `GuideSqlMissingError`, everything else → Error with `.code`. Network errors are passed through so `isNetworkError` still works on them.

**`src/lib/useGuide.ts`**: `resolveGuide(base, {remote|error}, cache) → {doc, version, source:'remote'|'cache'|'bundled', error?}` (pure, tested) and `useGuideLoader(slug)` → `{ guide: ShallowRef<Guide|null>, meta: Ref<GuideMeta>, applySaved(doc, v), reload() }`.

**`src/lib/tripContext.ts`**: `TripCtx = { trip: Ref<Trip>; guide: Readonly<ShallowRef<Guide|null>>; meta: Readonly<Ref<GuideMeta>>; base: string; applySaved; reloadGuide }`.

**`src/lib/useVaultToken.ts`**: `useVaultToken(slug)` → `{ token: Ref<string|null>, unlock(code) → string|null (Thai msg on failure), forget(msg?), authed<T>(fn) }` (lifted from BookingsView logic; BookingsView keeps its own copy for now).

**`src/lib/useGuideEditor.ts`**: one editor store per slug at module level, so the draft survives navigation between edit routes.
`{ draft: Ref<Draft>, baseVersion, dirty, saving, conflict: Ref<number|null>, errors, bytes, start(ctx), update(fn: (d)=>Draft), save(note), loadLatest(), discard(), history(), restore(v) }`.
Every `update` also calls `writeDraft` (so edits survive reloads and crashes). `start` offers to resume a stored draft whose `baseVersion` matches.
The api, token and ctx are injected, so the store can be tested with `createLocalGuideApi` and a fake KV.

## Routes and components
Children of `/t/:slug` in `src/router.ts`: `edit` → `GuideEditView.vue` (list of days plus the phrases entry), `edit/day/:id` → `DayEditView.vue`, `edit/phrases` → `PhrasesEditView.vue`. They use the draft ids, so reordering never sends the user to the wrong day.
Components: `VaultUnlockSheet.vue`, `MarkupField.vue` (textarea + chips **B** / 中 / • / ต้องเช็ก / ประมาณ; uses toMarkup on load and fromMarkup on emit),
`DayMetaForm.vue`, `ItemForm.vue`, `CardForm.vue`, `PhotoForm.vue`, `PhraseSectionForm.vue` (section plus its phrase rows), `GuideSaveBar.vue` (sticky: dirty state, note ≤200, save, conflict banner), `GuideHistorySheet.vue`, `ConfirmSheet.vue`.

## Editor UX (mobile-first, 360 px, targets ≥44 px)
- **Entry**: a "แก้ไขแผน" pencil in DayView (goes to `edit/day/<id of day n>`) and in Overview's "แผนรายวัน" and PhrasesView (goes to `edit` / `edit/phrases`). Without a token the edit route only shows `VaultUnlockSheet`: same code input, `failureMessage`, "ไม่มีเน็ต ต้องต่อเน็ตตอนปลดล็อก". With a token it opens straight away (AC-08/09). When there is no token, no add/move/delete/save controls are rendered (AC-10).
- **Day list (`edit`)**: one row per day with ↑ ↓, ✎ (DayMetaForm sheet: label, title, transport, accent swatches, city, date `type=date`, tz select ±HH:MM), 🗑 (ConfirmSheet "ลบวัน X (มี N รายการ)?"), and "+ เพิ่มวัน" at the end. History button at the top.
- **Day page (`edit/day/:id`)**: items as compact cards (time + plainText title) with ↑ ↓ ✎ ⋯. The ⋯ menu has "ย้ายไปวัน…" (list of the other days) and "ลบ" (confirm). ItemForm has time (HH:MM), title and body via MarkupField, zh lines (one per line), tags (kind select + text, add/remove), a minor toggle, and an optional tz. Cards and photos are sections below with the same ↑ ↓ ✎ 🗑 pattern. PhotoForm offers "เลือกรูปจากเครื่อง" (refused offline with "ต้องออนไลน์เพื่ออัปโหลดรูป"; `compressImage`, then >5 MB is refused, then `repo.uploadPhoto(trip.id, blob, 'guide/')`) or "รูปในทริป" (a grid of the bundled `/trips/<slug>/*.webp` already used by the guide/hero/hotels), plus a caption.
- **Phrases (`edit/phrases`)**: sections with ↑ ↓ ✎ 🗑 (name required, grid toggle, note), and phrase rows inside (meaning, zh, pinyin, read; meaning and zh required).
- **Save bar** (sticky above the tab bar): "ยังไม่บันทึก · 123 kB". The size turns amber at ≥350 kB. Errors from `validateDoc` are listed and tapping one jumps to that day. There is an optional note field and a save button. Conflict shows a banner with "โหลดล่าสุด" (confirm "ทิ้งการแก้ไขของฉัน?") and "คัดลอกแผนของฉัน" (copies the draft as JSON text). Offline shows "ออฟไลน์ ยังไม่ได้บันทึก" and nothing goes into the outbox.
- **Leaving**: `onBeforeRouteLeave` in each edit view confirms "ทิ้งการแก้ไข?" when `dirty` and the target is outside `edit*`. `beforeunload` is set while dirty. If the user confirms, the draft is cleared.
- **History**: a sheet listing up to 30 entries, newest first: `vN · d MMM HH:mm · note`. "กู้คืน" asks for confirmation (with a warning if the draft is dirty), then `historyGet` → `normalizeDoc` → `save(expected=baseVersion, note='restore vN')`.

## Security
- One sanitize boundary: `normalizeDoc` runs on remote, cache, history and bundled docs. `fromMarkup` (already sanitized) runs on edit. The ctx invariant: **every HTML string in `ctx.guide.days` is `sanitizeRich` output**. `withReadings` only inserts escaped text. `v-html` stays in the views, and their comment is updated to describe this invariant.
- Other fields are rendered with `{{ }}`. `accent` feeds `:style`, so it is limited to hex (`ACCENT_RE`). Tag `kind` feeds a class, so it is limited to `TAG_KINDS`. `photo.src` must pass `safePhotoSrc` (AC-39); the bundled sources `/trips/...` and storage `https://*.supabase.co/...` both pass.
- The token is never logged. Only the 010 RPCs are called. Any reader can see the whole doc, so it must not contain secrets (A7).

## Error handling (UI)
| Source | Shown | State |
|---|---|---|
| get: network | (stale note only if source=cache) | cache/bundled |
| get/save: GuideSqlMissingError | "ยังไม่ได้รัน SQL 010" in editor | bundled, save disabled |
| save: conflict v | "มีคนแก้ไปแล้ว (vN)" | draft kept |
| save: invalid | "แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง" | draft kept |
| any: VaultAuthError | "หมดอายุ ใส่รหัสอีกครั้ง" + sheet | token cleared, draft kept |
| save: network | "ออฟไลน์ ยังไม่ได้บันทึก" | draft kept, not queued |
| upload: offline / >5 MB / not image | Thai toast | draft unchanged |
Unexpected RPC errors are logged with `console.warn(code)` only.

## SQL
**None needed.** 010 already covers get, save (token, version, 400 kB), history list and history get. Restore is done client-side as a new save. `supabase.rpc` sends POST, so the service worker (which only caches GET `/rest/v1/`) never serves a stale plan. The localStorage cache is the offline source. Storage uploads under `guide/<tripId>/` are allowed by the existing `clothes` insert policy (bucket check only), so no policy change is needed.

## Trade-offs
- I chose a whole-doc jsonb with version over per-row tables, because it is already built, makes restore trivial, and keeps one save = one call. The cost is that a conflict means reloading, with no merge (accepted at Gate 1).
- Normalize at the boundary rather than in each view, so there is one tested place, views stay unchanged, and no consumer can be missed.
- Separate edit routes rather than inline editing in DayView: the read-only views stay simple and fast offline, and the edit UI can be thumb-sized.
- I am not extracting the unlock UI out of BookingsView in v1, to avoid regressions in a working page. A later task can switch it to `useVaultToken`.
- Up/down buttons instead of drag (A8). Drag would need a library or a lot of pointer code.

## Task breakdown
Tests first in every task (Vitest, node env, fake KV). Each task ends with `npm test && npm run typecheck`.
| T | Goal / files | ACs | Tests first | Deps |
|---|---|---|---|---|
| T1 | `src/lib/guideDoc.ts`(+test), `src/trips/registry.ts` types | 01,02,07,13,16,26,27,36,37,38,39 | normalize(materialize(qingdao)) deep-equals materialize(qingdao) (if it does not, normalize guide.json once and record it); XSS fixtures (`<script>`, `<img onerror>`, `javascript:` src, bad class, bad accent/kind) neutralized; validate messages; materialize gives explicit city/date/tz on every day | – |
| T2 | `src/lib/guideEdit.ts`(+test) | 12,14,15,19,20,21,22,25,26,27,35 | B up gives B,A,C; addDay copies city/date/tz; moveItemToDay with tz +07:00→+08:00 sets item tz; duplicate title/time items keep distinct ids; to/fromDraft round-trip | T1 |
| T3 | `src/lib/guideCache.ts`(+test) | 03,04, NFR quota | throwing KV never throws; corrupt JSON gives null; draft read/write | T1 |
| T4 | `src/lib/guideRepo.ts`(+test with Local) | 05,11,28,29,30,31,32,36 | Local: v0 save gives 1; stale gives conflict; >400 kB gives invalid; history newest-first capped at 30; rpcError mapping table | T1 |
| T5 | `src/lib/useGuide.ts`(+test), `src/lib/tripContext.ts`, `TripLayout.vue` | 01–05,06 | resolveGuide matrix: row / null / network+cache / network-no-cache / sql-missing | T1,T3,T4 |
| T6a | `usePlanNow.ts` (accept getter, computed timeline), `NowCard.vue`, `OverviewView.vue` | 06,07,38 | usePlanNow recomputes when the guide ref changes | T5 |
| T6b | `DayView.vue`, `PhrasesView.vue`, `InfoView.vue` (`guide.value`, computed days) | 06,14,38 | typecheck plus browser check | T5 |
| T7 | `src/lib/useVaultToken.ts`(+test), `components/VaultUnlockSheet.vue` | 08,09,11 | wrong/locked messages; authed() clears the token on VaultAuthError | – |
| T8 | `src/lib/useGuideEditor.ts`(+test) | 10,11,28,30,31,32,33,34,36 | save ok clears dirty and calls applySaved; conflict/invalid/network/auth keep the draft and never enqueue; restore saves with note 'restore vN'; first save with v0 imports the full bundled doc | T2,T3,T4,T7 |
| T9 | `router.ts`, `GuideEditView.vue`, `components/DayMetaForm.vue`, `components/ConfirmSheet.vue` | 10,12,13,14,15,33 | – (browser) | T5,T8 |
| T10 | `components/GuideSaveBar.vue`, `components/GuideHistorySheet.vue` | 28,29,30,31,32,34 | – | T8 |
| T11 | `components/MarkupField.vue`, `components/ItemForm.vue`, `components/CardForm.vue` | 16,17,18,22 | the chip-insertion helper (pure, in guideEdit if needed) | T1 |
| T12 | `components/PhotoForm.vue`, `src/lib/repo.ts` (`uploadPhoto(tripId, blob, prefix='')`) | 23,24,25,39 | path prefix test in repo.test | T1 |
| T13 | `DayEditView.vue` (lists, ↑↓, move to day, delete) | 19,20,21,22,25,35 | – | T9,T11,T12 |
| T14 | `PhrasesEditView.vue`, `components/PhraseSectionForm.vue` | 26,27 | – | T9 |
| T15 | Entry buttons: `DayView.vue`, `OverviewView.vue`, `PhrasesView.vue` | 08,09,10 | – | T6a,T6b,T9 |
| T16 | QA: `npm run build`, demo-mode browser run of every AC, XSS doc seeded into the Local repo, airplane-mode reload | all | – | all |

**Parallel groups** (tasks in a group share no files):
- G1: T1, T7
- G2: T2, T3, T4, T11, T12
- G3: T5, T8
- G4: T6a, T6b, T9, T10
- G5: T13, T14
- G6: T15
- then T16

T15 runs after T6a and T6b because it touches the same views.

## Risks
1. **XSS through v-html**. The invariant could be broken by a new code path that skips `normalizeDoc`, for example history restore or the draft resume. Mitigation: `mergeGuide` only accepts the `GuideDoc` returned by `normalizeDoc`, the XSS fixture tests cover every entry point, and the draft resume goes through `normalizeDoc` too.
2. **Losing edits**. A tab reload, a 28000 error, a conflict or going offline could each throw away a draft. Mitigation: the draft is persisted on every change, it is never cleared except on success or an explicit discard, there is a "copy my plan" export, and leaving asks for confirmation.
3. **Index-derived fields**. The DATES-by-index decoration only exists for the bundled fallback. Stored docs carry explicit city/date/tz; AC-37 tests this. Reordering days does not re-sort dates automatically, and validate does not force them into order (the user owns that).
4. **SW / caching**. Old app builds served from the SW cache still read `ctx.guide` as non-reactive. That is harmless, because a new SW gets the new build. RPC calls are POST, so they are never cached by the SW. Photos uploaded to storage get cached on first view, so offline they only work if they were viewed online once.
5. **400 kB payload**. The doc is about 60 kB today. Demo-mode data: URLs could blow the limit, which is why they are only allowed in demo. The bar warns at 350 kB, and the server's `invalid` is shown clearly. `pg_column_size` (jsonb) differs a little from the JSON byte count, so the client only warns and the server decides.
6. **`clearVault` also wipes the offline booking copy** when a 28000 happens during an edit. This matches BookingsView's behaviour and is acceptable.
7. **One-time normalization**: if `sanitizeRich` changes any bundled string, AC-37 fails. T1 detects this, and the fix is to normalize guide.json once.
