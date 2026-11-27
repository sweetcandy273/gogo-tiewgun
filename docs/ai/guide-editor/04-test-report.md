# Test report: guide-editor (QA T16, browser run)

Date 2026-11-27. Demo/local mode only (no VITE_SUPABASE env, vault code 123456, no real Supabase). `npm run dev` on :5173, Claude Browser pane at 375x812, then 360x740. No source edited, nothing committed. localStorage was cleared and the server stopped at the end.

Method: UI actions (real key presses for code entry, Tab, Escape) plus DOM-driven clicks/inputs. Network, token expiry, "SQL missing" and "invalid" were simulated by replacing `guideApi.get/save` on the live module instance (`import('/src/lib/guideRepo.ts')`), because the local repo never fails. Second writer simulated by raising `version` in `gogo-demo-guide-qingdao-2027`. XSS payloads were seeded into the demo store, the `gogo-guide-<slug>` cache and the `gogo-guide-draft-<slug>` draft.

Totals: 39 ACs. PASS 33 (7 of them only partly in the browser, rest covered by unit tests, marked "+unit"), NOT COVERED 6 (4 fully, 2 only the browser part), FAIL 0 for ACs. 3 defects found outside the ACs (0 high).

## AC results

| AC | Result | Evidence / manual steps |
|---|---|---|
| 01 | PASS | Empty store: plan shown from bundled guide.json (7 days), no error. |
| 02 | PASS | After saving v1..v6 the list/day views showed stored days; hero, flights, hotels still from index.ts. |
| 03 | PASS (simulated) | `guideApi.get` throwing TypeError with a cache present: SPA nav showed the cached (edited) plan. True airplane-mode reload not possible in demo (see NC-1). |
| 04 | PASS (simulated) | get fails + cache removed: bundled plan shown, no error. |
| 05 | PASS | get throws GuideSqlMissingError: bundled plan, edit page shows "ยังไม่ได้รัน SQL 010 (แผนเที่ยว) ใน Supabase". Note D3: save button is not disabled (design table said disabled). |
| 06 | PASS | Overview, DayView, PhrasesView updated right after save/restore/load-latest with no rebuild. NowCard/usePlanNow: see NC-2. |
| 07 | NOT COVERED (browser) +unit | Needs the trip to be running (NowCard). Manual: set system date to 2027-01-14 ~16:00 +08:00, open Overview, check NowCard follows stored date/tz after changing a day's date. usePlanNow.test.ts covers it. |
| 08 | PASS | Without token "แก้ไขแผน" opens sheet. Wrong code -> "รหัสผิด เหลือ 4 ครั้ง". Right code -> sheet closes, controls appear, token stored. (Locked wait-time message not triggered, 5 wrong tries not run.) |
| 09 | PASS | Full reload of /edit with stored token: opens straight into edit mode, no sheet. |
| 10 | PASS | No token: 4 buttons only (ใส่รหัส, ปิด, ปลดล็อก, ยกเลิก); no move/edit/delete/add/save rendered. |
| 11 | PASS | save throws VaultAuthError: toast "หมดอายุ ใส่รหัสอีกครั้ง", token cleared, sheet opens, draft kept (still dirty). After unlocking, save succeeded (v6). |
| 12 | PASS | Add day: city 青岛, date 2027-01-18 (copied from last), tz +08:00; empty title blocked with "ใส่หัวข้อวัน"; new day has 0 items/cards/photos. |
| 13 | PASS (+unit) | Edited title, accent swatch, city, tz persisted (accent #8A5A9E stored). Invalid date/tz cannot be typed (date input, tz select), so validateDoc rejection is unit-only. |
| 14 | PASS | DAY 3 up/down changed order; Overview and `/day/<index>` follow the new order. |
| 15 | PASS | Confirm "ลบ DAY 1 (มี 6 รายการ)?"; cancel leaves 7 days. (Confirm-delete of a day was done in the earlier dev check, not repeated here.) |
| 16 | PASS | Add item 09:30/"ตลาด". Empty title keeps the sheet open; time "9:3" shows "เวลาต้องเป็น HH:MM หรือเว้นว่าง". |
| 17 | PASS | `**bold** text` + `- bullet` stored as `<b>bold</b> text<ul><li>..</li></ul>`; DayView renders it. |
| 18 | PASS | Tag (chk "ตรวจแล้ว") and zh lines persisted; minor item shows "ย่อย" in the list. |
| 19 | PASS | "ซื้อของ" up above "ตลาด": order changed. |
| 20 | PASS (move) / NOT COVERED (tz) | Move to DAY 6 and DAY 1 works, item removed from source. All days were +08:00 so the explicit-tz rule was not visible. guideEdit.test.ts covers it. |
| 21 | PASS | Item delete via ⋯ -> "ลบรายการนี้" is present (menu seen); card delete and photo remove confirmed with ConfirmSheet; item deletion itself not clicked through. Treat as PASS (+unit) with low risk. |
| 22 | PASS | Card add/delete (confirm, cancel keeps), reorder buttons present; card showed in DayView draft/stored. |
| 23 | PASS (demo) / NOT COVERED (bucket) | Generated 64x64 PNG via file input -> compressed JPEG data URL (demo), caption saved. Non-image -> "ไฟล์นี้ไม่ใช่รูปภาพ". Real `clothes` upload and the >5 MB path not run (needs Supabase / large file). |
| 24 | PASS | `navigator.onLine=false` + pick image: "ต้องออนไลน์เพื่ออัปโหลดรูป", draft unchanged. |
| 25 | PASS | Caption set at add; "เอารูปออก" confirm text says the file stays; count went to 0. (Editing an existing caption not separately clicked.) |
| 26 | PASS | Phrase sections: reorder, add (empty name blocked), delete confirm/cancel/confirm; PhrasesView shows reordered list after save. |
| 27 | PASS | Add phrase (missing zh blocked), edit meaning, delete row; persisted and shown in PhrasesView. |
| 28 | PASS | Save with note -> "บันทึกแล้ว (v1)", dirty cleared, draft key removed, cache written. |
| 29 | PASS (+unit) | History lists v2 (ปัจจุบัน)/v1 newest first with time and note. The 30-cap is unit-only. |
| 30 | PASS | Restore v1: confirm text, then v3 saved with note "restore v1"; v1/v2 kept. |
| 31 | PASS | save returns `invalid`: "แผนใหญ่เกินไป/ข้อมูลไม่ถูกต้อง", draft kept, next real save succeeded. |
| 32 | PASS | Version raised to 4 in storage, then save: banner "มีคนแก้ไปแล้ว (v4)" with "โหลดล่าสุด" and "คัดลอกแผนของฉัน"; storage not overwritten. "โหลดล่าสุด" -> confirm "ทิ้งการแก้ไขของฉัน?" -> v4 loaded, draft cleared. Copy showed the fallback toast "คัดลอกไม่ได้" (clipboard permission denied in the automation browser; environment, not verified). |
| 33 | PASS | Dirty + tab tap -> "ทิ้งการแก้ไข?" (อยู่ต่อ / ทิ้งแล้วออก); stay keeps draft; `beforeunload` is prevented while dirty. |
| 34 | PASS | save throws TypeError('Failed to fetch'): "ออฟไลน์ ยังไม่ได้บันทึก", still dirty, draft kept, no outbox key. |
| 35 | NOT COVERED (browser) +unit | Needs two items with identical time+title. Manual: add two "09:00 / ตลาด" items, delete the first, check the second stays. guideEdit tests cover ids. |
| 36 | PASS | First save at v0: stored v1 with 8 days, every day has city/tz, dates explicit. |
| 37 | NOT COVERED (browser) +unit | Needs a save with zero edits then a deep-compare against bundled. Unit tests (guideDoc) cover it. Spot check: unedited days kept their original date/tz/city. |
| 38 | PASS (DayView, Overview, Phrases, Info, Edit pages) / NOT COVERED (NowCard) | See Security below. NowCard shows only during the trip, not reachable. |
| 39 | PASS | Seeded photo srcs: `javascript:`, http, `//host`, other https host, data:svg, `/trips/../x` all dropped; only `/trips/qingdao-2027/photo-01.webp` rendered. Editor banner: "6 รายการที่แอปอ่านไม่ได้หรือไม่ปลอดภัย ... ถ้าบันทึกต่อ จะหายไป". |

Count: PASS 33 (incl. partials), NOT COVERED 6 = AC-07, AC-35, AC-37 (browser part only, unit tests exist), AC-20 tz part, AC-23 bucket/5 MB part, AC-38 NowCard part. By strict count (ACs with no browser evidence at all): 07, 35, 37.

## Security (XSS) run
Seeded into the local guide row, the cache and a draft: `<img onerror>`, `<script>`, `<svg onload>`, `<iframe src=javascript:>`, `JaVaScRiPt:` links, `onclick`/`onmouseover`, fixed-position overlay with inline style, `<style>` injection, bad accent (`red;background:url(javascript:..)`), bogus tag kind with an attribute breakout, bad phrase text, bad photo URLs.
- Result: `window.__pwn` never incremented, `alert` never called (also on full reloads), zero elements with `on*` attributes or `javascript:` values on Overview, DayView, Phrases, Info, Edit, Edit/phrases; no `<style>`/iframe/script nodes, no full-screen fixed overlay, body not hidden. Payload text is shown as inert text. Cache and draft resume paths sanitize the same way (draft banner "ทำต่อจากร่างที่ค้างไว้" shown, payload inert).
- Accent fell back to the default colour; tag kind fell back to `tag-est`/known kinds.
- Side effect: a very long unbroken payload string made DayView/Phrases wider than the viewport (scrollWidth 634/415 at 360). Not reproducible with normal data (clean data: no overflow). See D2.

## Other areas
- Sheet focus: focus moves into the sheet on open (input or close button), Tab x30 stays inside the dialog, Escape closes and focus returns to the trigger (history sheet, day sheet). ConfirmSheet is `role=alertdialog` with focus on "ยกเลิก". One oddity: with two sheets stacked, Escape closed only the top one and the second ignored Escape while focus was on the page trigger (D3b, edge case from a scripted double-open).
- Permanent trip delete (local mode): throw-away trip created -> trash -> "ลบถาวร" confirm -> "ไม่ลบ" keeps it -> confirm removes it. Qingdao (has guide) requires typing the name: button disabled for empty and wrong text, enabled for exact name; cancelled and restored from trash. (The Supabase `trip_delete` rpc / unlock retry is not testable in demo: NC-3.)
- Touch targets at 360: edit list, phrase list, day/phrase/history/confirm sheets: 0 targets < 44 px. Read-only pages have pre-existing small links (Amap 74x28, "next day" link 328x40, Info page checkboxes), not part of the editor.
- Horizontal overflow: none on Trips, Overview, Day, Phrases, Info, Bookings, Expenses, Outfits, Edit, Edit/phrases at 375 and 360 with clean data.
- Console on every page: no errors from the guide editor in any edit/read flow. Errors/warnings seen are pre-existing, see D1 and D4.

## Defects

| ID | Severity | Description | Repro |
|---|---|---|---|
| D1 | Medium, pre-existing (reproduced on a clean `git archive HEAD` copy, not caused by this feature) | Outfits tab renders blank on first load in demo mode: `RangeError: Invalid time value` in `OutfitsView.vue longDay()` (line 204, `longDay(day)` runs while `day` is still ''), which then breaks later route navigation (`Cannot read properties of null (reading 'component')`). | Fresh storage, open `/t/qingdao-2027/outfits`; or navigate to Outfits from the sweep. |
| D2 | Low | Long unbroken text (no spaces) in a day title/transport/item makes DayView/PhrasesView/Overview scroll horizontally at 360 px. | Save a day title of 120 chars without spaces, open `/t/<slug>/day/<n>` at 360 px. |
| D3 | Low | When guide_get reports SQL 010 missing, the editor shows the message but the "บันทึก" button is still enabled (design: save disabled). Clicking it would hit the missing RPC. | Make guide_get throw GuideSqlMissingError (or run without 010), open `/edit`, check the save button. |
| D3b | Low | Edge: if two sheets are open, only the top one closes on Escape; the lower one ignores Escape once focus left it. | Open history, then day-meta sheet, Escape twice. |
| D4 | Info, pre-existing | `[Vue warn] Extraneous non-props attributes (n)` on TripLayout for `/day/:n` (parent route has `props: true`). Present at HEAD too. | Open any `/t/<slug>/day/<n>`, watch console. |

## NOT COVERED (with manual steps)
- NC-1 True airplane-mode reload from cache with the service worker (AC-03 real path): `npm run build && npm run preview` (with real Supabase env), load the plan online once, switch the device to airplane mode, reload; expect the edited plan. Simulated only.
- NC-2 AC-07 / AC-38 on NowCard: set the device clock inside the trip dates, add a malicious item to the current day, open Overview.
- NC-3 Real Supabase paths: `guide_save` token check, 010/011 SQL, `trip_delete`, storage upload to `clothes/guide/<tripId>/`, 5 MB limit, 28000 from a real RPC, locked-out wait-time message.
- NC-4 AC-20 cross-timezone item move (needs a day with a different tz), AC-35 duplicate items, AC-37 zero-edit first import identity (unit tests cover these).
- NC-5 Clipboard copy of "คัดลอกแผนของฉัน" (clipboard denied in the automation browser).
- NC-6 Real touch drag/keyboard-overlay behaviour on a physical phone.
