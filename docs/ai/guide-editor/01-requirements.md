# Requirements: guide-editor (แก้แผนเที่ยวบนเว็บ)

## Goal
Move the day-by-day plan (days) and phrase book (phrases) of a trip into Supabase so both travellers can add, edit, delete
and reorder them from the phone, protected by the existing 6-digit vault code. The plan must stay readable offline and
a wrong edit must be recoverable (history + restore).

## Actors
- Viewer: any traveller with the app. Reads the plan, no code needed.
- Editor: a traveller who unlocked the vault (same 6-digit code, device token from 008_vault). Both travellers can be editors.
- System: Postgres functions from 010_guide.sql (guide_get / guide_save / guide_history_list / guide_history_get), service worker, localStorage cache.

## Scope
In scope (v1)
- Stored document = `{ days, phrases }` in guide_docs.data (fields of guide.json plus explicit per-day `city`, `date`, `tz` and per-item `tz`).
- Read path: guide_get -> cache -> bundled guide.json fallback; Guide consumers use the merged result.
- Edit days: add, edit (label, title, transport, accent, city, date, tz), delete, reorder.
- Edit items: add, edit (time, title, body, zh, tags, minor, tz), delete, reorder within a day, move to another day.
- Edit cards (title, body, zh) and photos (src, caption): add, edit, delete, reorder.
- Edit phrase sections and phrases (section, grid, note; meaning, zh, pinyin, read): add, edit, delete, reorder.
- Text editing uses toMarkup/fromMarkup; all stored/rendered HTML goes through sanitizeRich.
- Save with optimistic version + note; history list; restore an old version (saved as a new version).
- Photo upload (reuse `clothes` bucket via repo.uploadPhoto + lib/image.ts) or pick an existing bundled/public URL.
- Demo mode (localStorage repo) for local dev, vault code 123456.

Out of scope (v1)
- hero, amapCity, drinks, flights, hotels, emergency, checklist, budget* : stay in `index.ts` code (the stored doc is merged over them).
- PDF export, multi-trip authoring UI, real-time collaboration / merge, per-user accounts, deleting photos from storage, new SQL beyond 010.
- Editing the vault code or the Bookings page.

## User stories
- US-1 As a Viewer, I want to read the latest plan, so that the app shows what we changed, even with no signal.
- US-2 As an Editor, I want to unlock editing with the 6-digit code, so that strangers cannot change the plan.
- US-3 As an Editor, I want to add, edit, delete and reorder days, so that the schedule matches reality.
- US-4 As an Editor, I want to add, edit, delete, reorder items and move them to another day, so that I can re-plan quickly.
- US-5 As an Editor, I want to edit cards and photos of a day, so that tips and pictures stay current.
- US-6 As an Editor, I want to edit phrase sections and phrases, so that I can add what we need to say.
- US-7 As an Editor, I want to save with a note and see/restore earlier versions, so that mistakes are reversible.
- US-8 As an Editor, I want to be told when the other traveller saved first, so that I do not overwrite their work silently.
- US-9 As the owner, I want the existing plan imported on the first save, so that nothing is retyped.

## Acceptance criteria
US-1 Read
- AC-01 Given guide_docs has no row for the slug (guide_get returns null), When the app loads, Then days/phrases come from bundled guide.json (with index-derived city/date/tz applied as today) and no error is shown.
- AC-02 Given guide_docs has version N, When the app loads online, Then days/phrases shown equal stored data, and hero/flights/hotels/emergency/checklist/budget still come from index.ts.
- AC-03 Given a successful guide_get, When the app later loads offline (airplane mode), Then the last fetched plan (cached with version) is shown instead of the bundled one.
- AC-04 Given guide_get fails with a network error and no cache exists, Then the bundled guide.json is shown.
- AC-05 Given the RPC is missing (PGRST202/42883), Then the bundled plan is shown and the editor shows "ยังไม่ได้รัน SQL 010".
- AC-06 Given stored data changes the days, Then OverviewView, DayView, NowCard, usePlanNow timeline, PhrasesView and TripsView update without a full page rebuild (guide context becomes reactive).
- AC-07 Given a day has date/tz stored, When usePlanNow runs, Then it uses stored date/tz, not the array index.

US-2 Unlock
- AC-08 Given no valid vault token, When the user taps "แก้ไขแผน", Then the 6-digit unlock sheet appears (same behaviour/messages as BookingsView: wrong code shows remaining attempts, locked shows wait time).
- AC-09 Given a valid token (readToken), When the user taps "แก้ไขแผน", Then edit mode opens with no code prompt.
- AC-10 Given no token, Then no edit controls (add/delete/move/save) are rendered and guide_save is never called.
- AC-11 Given a guide_save/history call returns 28000 (token expired/invalid), Then the token is cleared, unsaved local edits are kept, and the unlock sheet reappears; after unlocking the user can save again.

US-3 Days
- AC-12 Given edit mode, When "เพิ่มวัน" is tapped, Then a new day with empty items/cards/photos and a required label/title is appended; city/date/tz default from the previous day.
- AC-13 Given a day, When the user changes label/title/transport/accent/city/date/tz, Then the draft updates; an invalid date (not YYYY-MM-DD) or tz (not +HH:MM/-HH:MM) shows an error and blocks save.
- AC-14 Given 7 days, When day 3 is moved up/down (or drag), Then draft order changes, and the DayView route/index links still open the right day.
- AC-15 Given a day with items, When "ลบวัน" is tapped, Then a confirm dialog shows the item count; confirming removes it, cancelling changes nothing.

US-4 Items
- AC-16 Given a day, When an item is added with time "09:30" and title "ตลาด", Then it appears; title is required, time must match HH:MM or be empty.
- AC-17 Given an item, When body is edited as `**bold**` and `- bullet`, Then the stored value is sanitized HTML (<b>, <ul><li>) and renders the same in DayView.
- AC-18 Given an item, When tags (kind + text), zh lines and minor are edited, Then they persist and DayView shows them (minor items shown as minor).
- AC-19 Given items A,B,C, When B moves up, Then order is B,A,C.
- AC-20 Given item X on day 2, When "ย้ายไปวัน 3" is chosen, Then X is removed from day 2 and appended to day 3; if the day tz differs the item keeps/gets an explicit tz so its absolute time is unchanged.
- AC-21 Given an item, When deleted and confirmed, Then it is removed from the draft.

US-5 Cards / photos
- AC-22 Given a day, When a card (title, body, zh[]) is added/edited/deleted/reordered, Then DayView reflects it after save.
- AC-23 Given a photo is chosen from the device, When saved, Then it is shrunk (lib/image.ts), uploaded to the `clothes` bucket, and photo.src is its public URL; a file > 5 MB after shrinking or non-image is rejected with a Thai message.
- AC-24 Given offline, When the user picks a photo, Then upload is refused with "ต้องออนไลน์เพื่ออัปโหลดรูป" and the draft is unchanged.
- AC-25 Given a photo, When caption is edited or the photo removed from the day, Then the draft updates (storage file is not deleted).

US-6 Phrases
- AC-26 Given edit mode, When a section is added/renamed/deleted/reordered, Then PhrasesView shows it after save; section name is required.
- AC-27 Given a section, When a phrase (meaning, zh, pinyin, read) is added/edited/deleted/reordered, Then it persists; meaning and zh are required.

US-7 History
- AC-28 Given edits, When "บันทึก" is tapped (optional note <= 200 chars), Then guide_save is called with the loaded version and, on ok:true, the app holds the new version, clears the dirty flag and shows "บันทึกแล้ว".
- AC-29 Given 3 saves, When "ประวัติ" is opened, Then up to 30 versions are listed newest first with time and note.
- AC-30 Given a history entry, When "กู้คืน" is confirmed, Then guide_history_get fetches it and the app saves it as a new version (note "restore vN"); the old versions remain.
- AC-31 Given the draft is invalid per guide_save (reason 'invalid', e.g. > 400 kB), Then the user sees "แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง" and the draft is kept.

US-8 Conflict / safety
- AC-32 Given the editor loaded version 4 and the other traveller saved version 5, When the first saves, Then guide_save returns conflict, the app shows "มีคนแก้ไปแล้ว (v5)" with "โหลดล่าสุด" (discards or exports the draft as text) and does not overwrite.
- AC-33 Given unsaved changes, When the user leaves the page or closes edit mode, Then a confirm "ทิ้งการแก้ไข?" is shown.
- AC-34 Given a save while offline (network error), Then the draft is kept, an error "ออฟไลน์ ยังไม่ได้บันทึก" is shown, and nothing is queued in the outbox (no blind replay of stale versions).
- AC-35 Given a day/item key is rendered, Then edits never lose items that exist in the draft even when two items have identical title/time (stable ids per entry during editing).

US-9 Import
- AC-36 Given no stored row (expected_version 0), When the first save is made, Then the saved document is the full bundled plan (with explicit city/date/tz/item tz materialized) plus the user's edits, and version becomes 1.
- AC-37 Given the first import without edits, Then the stored days/phrases deep-equal the bundled result of index.ts (so the app looks identical before and after).

Security (render)
- AC-38 Given stored title/body contains `<script>`, `<img onerror=...>`, `javascript:` or unknown classes, When rendered anywhere (DayView, NowCard, Overview, PhrasesView), Then they are stripped/neutralized by sanitizeRich and nothing executes.
- AC-39 Given photo.src is not https/own-origin/relative path, Then it is not rendered as an image src.

## Non-functional
- Offline: latest fetched plan cached in localStorage (`gogo-guide-<slug>`, with version, savedAt) and used when fetch fails; editing requires online (save), drafts may be edited offline but not saved. Service worker precaching of bundled assets unchanged. Cache write failure (quota) must not break the page.
- Security: no direct table access; only the 010 RPCs; guide_save requires token of the same trip; sanitize on render (and on save via fromMarkup/sanitizeRich); never log the token or code; photo URLs restricted (AC-39).
- Data safety: optimistic versioning, last 30 versions kept, restore = new version, confirm before destructive actions, draft preserved on every failed save.
- Size: doc <= 400 kB (server limit); client warns at 350 kB.
- Mobile-first: all editing by thumb on a 360 px screen; Thai labels; move up/down buttons (drag is optional); tap targets >= 44 px; markup helper chips for bold/zh/bullet.
- Performance: guide_get <= 1 call per app load; first paint uses cache/bundled data, then swaps (no blocking spinner).
- Observability: errors shown in Thai toasts; console.warn for unexpected RPC errors only. Tests: Vitest for pure helpers (merge/migrate, move/reorder, validate, cache), repo with Local impl; `npm test`, `npm run typecheck`, `npm run build` must pass.

## Data
- GuideDoc (stored): `{ days: Day[], phrases: PhraseSection[] }` + server fields version, updated_at.
- Day: label, title, transport, accent, city, date (YYYY-MM-DD), tz (+HH:MM), items[], cards[], photos[].
- DayItem: time, title (html), body (html), zh[], tags[{kind,text}], minor, tz?.
- Card: title, body, zh[]. Photo: src, caption.
- PhraseSection: section, grid?, note?, items[{meaning, zh, pinyin, read}].
- History entry: version, saved_at, note. Local cache: {version, savedAt, data}.
- Editing-only: stable client ids per day/item/card/phrase (not stored, or stored as optional `id` ignored by readers).

## Assumptions
- A1 hero, flights, hotels, emergency, checklist, budget, drinks, amapCity stay in index.ts for v1; stored doc is merged over them (days and phrases replaced).
- A2 One editor session at a time per device; no merge, version conflict only (reload).
- A3 Photos: upload to the existing `clothes` bucket (public read) under a `guide/<tripId>/` path; storage files are never deleted by the app.
- A4 Per-day city/date/tz and item tz are materialized into the stored doc at first save (AC-36).
- A5 Readings (zhReadings withReadings) still apply on render to stored HTML; new Chinese text without a reading falls back gracefully.
- A6 Checklist keys derived from guide checklist are unaffected because checklist stays in code.
- A7 Any viewer can read all stored data; the doc must contain no secrets (bookings stay in the vault).
- A8 Reorder uses up/down buttons; drag-and-drop is a later nicety.
- A9 No new SQL migration; 010 is applied by hand before use.
- A10 Edit UI lives under the trip (route `/t/:slug/edit` or sheet from Overview); exact placement is a design decision.

## Open questions
1. Should hero/flights/hotels/budget/checklist be editable? Default: no, out of scope for v1 (A1); revisit as v2 by adding keys to the stored doc.
2. Photo source? Default: both: upload from device (shrunk, `clothes` bucket) and pick from the bundled trip photos list; no deletion from storage.
3. Conflict handling? Default: on version conflict show reload prompt, keep the draft text visible/copyable, no automatic merge.
