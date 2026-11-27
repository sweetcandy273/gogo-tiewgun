# Code review R1: guide-editor

Verdict: PASS (0 high, 1 medium, 5 low). No blocking defect found; fix the medium before release.

## Checks run
- `npm test`: 25 files, 515 tests passed.
- `npm run typecheck` (vue-tsc -b): clean.
- `npm run build`: succeeded (built in 1.13s).

## Focus areas

1. XSS: OK. Remote, cache, draft and history data all pass `normalizeDoc` (useGuide.ts:451/514, guideCache.ts:213/228, useGuideEditor.ts:289, applySaved:538).
   - Item title/body and card body go through `sanitizeRich`.
   - Accent must match `#RRGGBB` (guideDoc.ts:103).
   - Tag kind is limited to the 5 known kinds (guideDoc.ts:91).
   - Photo src goes through `safePhotoSrc`, which blocks `javascript:`, `//`, `http:` and non-demo `data:`.
   - I ran attack strings through `sanitizeRich` (`<img onerror>`, `<a href=javascript:>`, span with onclick, nested spans, `<<b>script>`). All came out as escaped text.
   - All `v-html` sites (DayView:51/54/74, MarkupField:69) get sanitized input. `withReadings` only matches `<span class="zh">` and escapes the reading.
   - No bypass found.
2. Round trip: `fromMarkup(toMarkup(x)) === x` for all 115 bundled title, body and card strings. The guide.json diff only canonicalizes (`&#39;`, removed whitespace between `</li>` and `<li>`). The v0 import equals the bundled plan (guideDoc.test.ts:74).
3. Wiring: OK. useTripEditor.ts:29 maps `onSaved(v, d)` to `applySaved(d, v)` correctly, and the interface is `applySaved(data, version)` (tripContext.ts:14).
4. Service worker: OK. The worker only handles GET (sw.template.js). RPCs are POST, so `guide_get`, `guide_save` and the history calls are never cached. Offline reads rely on the localStorage cache.
5. Token and code leaks: none found. Only `console.warn(fn, code)` (useGuide.ts:68, useGuideEditor.ts:199) logs, and it logs just the error code. Tokens only appear in RPC bodies. VaultAuthError is mapped in guideRepo.ts:273 and handled in `authed()` (token cleared, draft kept, unlock sheet reopened).
6. Save outcomes:
   - conflict and invalid are handled (useGuideEditor.ts:222-225).
   - An offline failure keeps the draft and is not queued.
   - An edit made during a save keeps the draft dirty (line 237).
   - Restore warns about a dirty draft (GuideHistorySheet:92).
   - The leave guard covers route leave and beforeunload.

## Findings

### M1 (medium): a resumed draft can raise a permanent false "conflict" before guide_get returns
- Location: src/lib/useGuideEditor.ts:177-179, src/components/GuideSaveBar.vue:46.
- Evidence:
  - `start()` compares `stored.baseVersion` with `d().version()` as soon as the view mounts. At that point the version may still be the bundled 0 or an older cache value.
  - A mismatch calls `setConflict(v)`, and nothing clears it when the real version arrives. `refresh()` skips dirty drafts.
  - `canSave` requires `conflict == null`, so Save stays disabled. The only ways out are "โหลดล่าสุด", which discards the draft, or copying it as text.
  - This happens when a draft exists but no cache does (cleared site data, cache write failed).
- Required fix: re-evaluate the conflict once `meta.loading` is false, for example by watching `meta.version` while dirty and setting or clearing `conflict` against `baseVersion`. Or skip the check while `ctx.meta.loading` is true. Add a test.

### L1 (low): silent normalization on load can drop data on the next save
- Location: src/lib/guideDoc.ts:85-113, 131-135.
- Evidence: `normalizeDoc` drops unknown keys and photos with an unsafe src, and coerces unknown tag kinds to `est`. The editor then saves the normalized result. The first save after such a stored doc loses that data without a warning. This is safe from XSS but not lossless.
- Required fix: at least warn in the editor when normalization changed the doc, or document the behavior. A blocking fix is not required.

### L2 (low): small touch targets
- Location: src/components/GuideSaveBar.vue:78 (error jump buttons have `py-1`, under 44px), src/components/GuideHistorySheet.vue:64 (close button `p-1.5`), GuideSaveBar.vue:87 (`!py-1.5`).
- Required fix: use `min-h-11`.

### L3 (low): dialogs have no focus trap and mostly lack role="dialog"
- Location: sheets such as ItemForm.vue:58-60 and PhotoForm.vue:72-74 (plain `div` and `form`). Only GuideHistorySheet has `role="dialog"` and `aria-modal`.
- Required fix: add `role="dialog"`, `aria-modal` and an initial focus.
- Note: I did not review ConfirmSheet, CardForm, PhrasesEditView or VaultUnlockSheet in depth.

### L4 (low): raw server error text is shown to the user
- Location: src/lib/useGuide.ts:465, useGuideRpcError (guideRepo.ts:277).
- Evidence: the PostgREST `message` for a non-network error is displayed as-is (editor header only). It contains no token, but it is unfriendly English.
- Required fix: map it to a generic Thai message and keep only the code in the log.

### L5 (low): `.claude/launch.json` is untracked
- Evidence: it contains only the dev server config (`npm run dev`, port 5173), with no secrets.
- Recommendation: either commit it deliberately as a team dev config or add `.claude/` to .gitignore. Do not commit by accident via `git add -A`.

## Not verified
- I did not run the app against a real Supabase.
- I did not test 360px rendering visually.
- I did not trace ACs 12-27 UI behavior beyond reading DayEditView, ItemForm and PhotoForm.
- I read the 010 SQL, and its checks look fine: same-trip token check, 400 kB limit, version lock, 30-row history trim.
