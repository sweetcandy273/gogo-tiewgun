# Review r1: security (guide-editor) - written by orchestrator from api-security-auditor report

Verdict: CONDITIONAL PASS. Critical 0, High 1, Medium 1, Low 6. No exploitable XSS found.
Client + 010 RPCs are sound; "only vault holders can edit" is weakened by PRE-EXISTING open policies.

## High
H1. anon can DELETE trips (schema.sql:38 policy "open trips"); 010 `on delete cascade` wipes guide_docs/guide_history/vault_*. Also UPDATE trips.slug hijack. Fix: new migration revoking delete + slug/id update for anon; permanent delete via security-definer RPC with vault token; consider FK restrict on guide_history. (pre-existing policy, needs user decision)
## Medium
M1. Storage policy on bucket `clothes` checks only bucket_id (002_outfits.sql:50-52); anon can overwrite/remove guide/<tripId>/*.jpg. Fix: block anon update/delete under guide/, upload via RPC-issued signed URL. (pre-existing policy)
## Low
L1. 010_guide.sql:70-77 first-save race -> raw 23505 shown in UI; use insert on conflict do nothing / catch unique_violation -> conflict.
L2. No updated_by/saved_by recorded (010_guide.sql:75,86).
L3. No server-side content validation; clients must always use normalizeDoc (document it).
L4. 008_vault.sql:118-124 five wrong codes lock new-device unlock (admin vault_reset_lock exists). Accepted.
L5. guideDoc.ts:71-73 safePhotoSrc accepts any https host; CSP img-src limits to *.supabase.co. Restrict to project origin and /trips/.
L6. dev deps vulnerabilities (tinypool, vitest/minimatch); prod clean.
## Passed
XSS allow-list/normalizeDoc on all paths; RPC search_path pinned, parameterized, revoke all, uniform 28000, 256-bit token; size cap, history cap 30; no token in URL/log; SW does not cache POST RPC.
