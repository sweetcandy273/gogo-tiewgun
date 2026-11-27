# Brief: guide-editor (แก้แผนเที่ยวบนเว็บ)

## Raw request
ผู้ใช้: "ย้ายแผนทั้งหมดไปไว้ใน supabase แล้วถ้าจะแก้ไขจะต้องใส่รหัส" — เพิ่ม แก้ไข ลบ แผนได้จากเว็บ
(ตัวเลือกที่ 2 ที่ Claude เสนอไว้: แผนอยู่ในฐานข้อมูลทั้งหมด แก้ได้ทุกอย่าง รวมเพิ่มวัน สลับวัน ลำดับรายการ ย้ายรายการข้ามวัน
ต้องเขียนตัวนำเข้า, ออฟไลน์ต้องยังแสดงแผนได้)
2026-11-27: ผู้ใช้สั่ง "ทำต่อเลย" หลังเห็นสถานะ

## Already done (commit dad0f98)
- `supabase/migrations/010_guide.sql`: guide_docs (1 row per trip, jsonb `data`, int `version`), guide_history (last 30),
  RPC guide_get(slug) open read; guide_save(token, slug, data, expected_version, note) needs vault token (from 008_vault),
  optimistic versioning (conflict), validates data.days & data.phrases arrays, size <= 400 kB;
  guide_history_list / guide_history_get need token.
- `src/lib/richText.ts` (+ test): sanitizeRich allow-list (<b> <br/> <ul> <li> <span class=zh|mono|tag tag-*>), plainText,
  toMarkup/fromMarkup (phone-friendly markup: **bold** {zh:..} {chk:..} {est:..} {ok:..} {nav:..} {mono:..}, "- " bullets).
- Nothing in the app uses either yet.

## Conventions (project is NOT Go)
- Stack: Vue 3.5 `<script setup lang="ts">` + Vite 6 + TypeScript 5.9 + Tailwind 4 + Supabase JS 2 + vue-router 4. Netlify static.
  No backend server: all server logic = Postgres SQL functions in `supabase/migrations/NNN_*.sql`, run by hand in Supabase SQL editor.
- Layout: `src/lib/*.ts` pure helpers + repos (with `*.test.ts` Vitest next to them), `src/views/trip/*View.vue` pages under
  `TripLayout.vue` (provides `TripKey` ctx: `{ trip: Ref<Trip>, guide: Guide | null, base }` — guide is a NON-reactive snapshot today),
  `src/components/*.vue` forms/sheets, `src/trips/<slug>/` bundled guide data, `src/trips/registry.ts` types `Guide`, `Day`, `DayItem`.
- Repo pattern: interface + Supabase impl + Local (demo mode, localStorage) impl, exported singleton chosen by `supabase` being configured
  (see `src/lib/vaultRepo.ts`, `src/lib/repo.ts`). RPC errors mapped (28000 → VaultAuthError; PGRST202/42883 → "ยังไม่ได้รัน SQL ...").
- Vault unlock flow + device token: `src/lib/vault.ts` (readToken/writeToken per slug in localStorage `gogo-vault-<slug>`),
  UI in `src/views/trip/BookingsView.vue`. Demo-mode code is 123456.
- Offline: `src/lib/tripCache.ts` caches trip row in localStorage; service worker (`sw/`) precaches built files incl. photos.
  `src/lib/outbox.ts` has isNetworkError.
- Photos: Supabase storage bucket `clothes` (public read, anon upload images ≤5 MB), `repo.uploadPhoto(tripId, blob)`, `lib/image.ts` shrinks to JPEG.
- Guide consumers: TripLayout, OverviewView, DayView, PhrasesView, InfoView, NowCard, usePlanNow (buildTimeline from days),
  TripsView (hasGuide, cover), checklist (guide checklist keys), zhReadings (withReadings on HTML), tripDelete.
- `src/trips/qingdao-2027/index.ts` decorates guide.json days with city/date/tz BY INDEX (DATES array, first 2 items tz +07:00)
  → index-derived fields break if days are added/reordered; stored doc must carry them explicitly.
- DayItem.title/body are rendered with v-html (currently trusted bundled HTML). Data from DB is untrusted → must pass sanitizeRich.
- UI language Thai; code/comments English. Commands: `npm test`, `npm run typecheck`, `npm run build`.
- Go-specific agents/skills (go-developer, go-code-gate, gorm, api-test, resource-test) do not apply literally; adapted:
  dev = general-purpose agent following these conventions, review = independent reviewer agent, QA = vitest + typecheck + build + browser check (demo mode).

## Decisions log
- 2026-11-27 Gate 1: user said "ทำต่อเลย" → accept req-analyst recommended defaults, logged in 01-requirements.md.
- 2026-11-27 Pipeline adapted for Vue/TS (see Conventions).
- 2026-11-27 Gate 1 defaults accepted: v1 edits only days+phrases; photos = upload (clothes bucket, guide/<tripId>/) or bundled photo; conflict = reload prompt, no merge.
- 2026-11-27 Gate 2: user approved design ("อนุมัติ เริ่มเลย").
- 2026-11-27 15:27 forked session stopped its R2 C/D agents; original session [f1abb7] owns R2 onward (see its log).
