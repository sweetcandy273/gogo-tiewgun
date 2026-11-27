-- gogo เที่ยวกัน · 011 hardening after review R1 (security + code review of the guide editor)
-- Run once in Supabase > SQL Editor AFTER 008_vault.sql, 009_trip_trash.sql and 010_guide.sql. Safe to re-run.
-- (written by the dev agent, NOT executed against any database yet)
--
--   1. guide_save: first-save race -> clean {ok:false, reason:'conflict'} instead of a raw unique_violation (23505)
--   2. guide_save: record who saved (guide_docs.updated_by / guide_history.saved_by)
--   3. trips: anon can no longer DELETE a trip (it cascades into the guide, history and the vault) or change id/slug;
--      permanent delete goes through rpc trip_delete(p_slug, p_token) which needs the vault token when a vault exists
--   4. storage bucket 'clothes': anon can no longer overwrite or remove objects under guide/

-- ---------------------------------------------------------------- 2) who saved (columns exist since 010; kept idempotent)
alter table public.guide_docs    add column if not exists updated_by text;
alter table public.guide_history add column if not exists saved_by   text;

-- ---------------------------------------------------------------- 1) + 2) guide_save
-- Same contract as 010: {ok:true, version} | {ok:false, reason:'conflict', version} | {ok:false, reason:'invalid'}
create or replace function public.guide_save(
  p_token text, p_slug text, p_data jsonb, p_expected int, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_trip   uuid := public._vault_trip(p_token);
  v_id     uuid;
  v_by     text;
  cur      public.guide_docs;
begin
  select id into v_id from public.trips where slug = p_slug;
  if v_id is null or v_id <> v_trip then
    raise exception 'vault_unauthorized' using errcode = '28000';   -- token belongs to another trip
  end if;

  if p_data is null or coalesce(jsonb_typeof(p_data), '') <> 'object'
     or coalesce(jsonb_typeof(p_data -> 'days'), '') <> 'array'
     or coalesce(jsonb_typeof(p_data -> 'phrases'), '') <> 'array'
     or pg_column_size(p_data) > 400000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  -- who: the device label given at unlock plus the first 6 chars of the token hash (tells two "iPhone"s apart).
  -- Informational only (the label is typed by the client), never used for access decisions.
  select coalesce(nullif(label, ''), 'device') || ' #' || left(token_hash, 6) into v_by
    from public.vault_sessions where token_hash = encode(digest(p_token, 'sha256'), 'hex');

  select * into cur from public.guide_docs where trip_id = v_trip for update;   -- serialize editors
  if not found then
    if coalesce(p_expected, 0) <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', 0);
    end if;
    -- two first saves can pass the check above together: the primary key lets only one insert win
    insert into public.guide_docs (trip_id, version, data, updated_by) values (v_trip, 1, p_data, v_by)
      on conflict (trip_id) do nothing;
    if not found then
      select * into cur from public.guide_docs where trip_id = v_trip;
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', coalesce(cur.version, 1));
    end if;
    insert into public.guide_history (trip_id, version, data, note, saved_by)
      values (v_trip, 1, p_data, left(p_note, 200), v_by)
      on conflict (trip_id, version) do nothing;
    return jsonb_build_object('ok', true, 'version', 1);
  end if;

  if cur.version <> coalesce(p_expected, -1) then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', cur.version);
  end if;

  update public.guide_docs set version = cur.version + 1, data = p_data, updated_at = now(), updated_by = v_by
   where trip_id = v_trip;
  insert into public.guide_history (trip_id, version, data, note, saved_by)
    values (v_trip, cur.version + 1, p_data, left(p_note, 200), v_by);
  delete from public.guide_history where trip_id = v_trip and version <= cur.version + 1 - 30;
  return jsonb_build_object('ok', true, 'version', cur.version + 1);
end $$;

revoke all on function public.guide_save(text, text, jsonb, int, text) from public, anon, authenticated;
grant execute on function public.guide_save(text, text, jsonb, int, text) to anon, authenticated;

-- ---------------------------------------------------------------- 3) trips: no anon DELETE, no id/slug change
-- Choice (least invasive): keep the app's open read/insert/update behaviour exactly, and only
--   * split the single "open trips" (for all) policy into select / insert / update policies. There is NO delete
--     policy, so RLS refuses DELETE for anon and authenticated (the 009 trash only UPDATEs deleted_at).
--   * add a BEFORE UPDATE trigger that refuses a changed id or slug. A trigger is used instead of column-level
--     grants because the app's edit sends `slug` unchanged in the same UPDATE, which a column grant would reject,
--     and new columns would silently become read-only. Unchanged values pass.
drop policy if exists "open trips" on public.trips;
drop policy if exists "open trips select" on public.trips;
drop policy if exists "open trips insert" on public.trips;
drop policy if exists "open trips update" on public.trips;
create policy "open trips select" on public.trips for select to anon, authenticated using (true);
create policy "open trips insert" on public.trips for insert to anon, authenticated with check (true);
create policy "open trips update" on public.trips for update to anon, authenticated using (true) with check (true);
revoke delete on public.trips from anon, authenticated;   -- belt and braces next to the missing delete policy

create or replace function public._trips_immutable_keys() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.id is distinct from old.id or new.slug is distinct from old.slug then
    raise exception 'trips.id and trips.slug cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trips_immutable_keys on public.trips;
create trigger trips_immutable_keys before update on public.trips
for each row execute function public._trips_immutable_keys();

-- permanent delete: the only way to remove a trip now.
-- Returns {ok:true} | {ok:false, reason:'not_found'}.
-- When the trip has a vault code (vault_config row) a valid vault token of THAT trip is required (else 28000,
-- the app asks for the code). A trip without a vault stays deletable by anyone, as before (the app still makes
-- you type the trip name for real trips).
create or replace function public.trip_delete(p_slug text, p_token text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id    uuid;
  v_vault uuid;
begin
  select id into v_id from public.trips where slug = p_slug;
  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select trip_id into v_vault from public.vault_config where trip_id = v_id;
  if v_vault is not null then
    if public._vault_trip(p_token) <> v_id then          -- _vault_trip raises 28000 on a bad / expired token
      raise exception 'vault_unauthorized' using errcode = '28000';
    end if;
  end if;
  delete from public.trips where id = v_id;               -- cascades: expenses, guide, history, vault_*
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.trip_delete(text, text) from public;
revoke all on function public.trip_delete(text, text) from anon, authenticated;
grant execute on function public.trip_delete(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- 4) storage: guide/ objects are not editable by anon
-- 002_outfits.sql allowed update/delete on every object of bucket 'clothes'. Re-create both so that objects whose
-- first folder is guide/ (guide/<tripId>/<uuid>.jpg) can no longer be overwritten or removed with the public key.
-- Insert (upload) and the public read are untouched; other prefixes keep the old behaviour.
drop policy if exists "clothes photos update" on storage.objects;
drop policy if exists "clothes photos delete" on storage.objects;
create policy "clothes photos update" on storage.objects for update to anon, authenticated
  using      (bucket_id = 'clothes' and coalesce((storage.foldername(name))[1], '') <> 'guide')
  with check (bucket_id = 'clothes' and coalesce((storage.foldername(name))[1], '') <> 'guide');
create policy "clothes photos delete" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'clothes' and coalesce((storage.foldername(name))[1], '') <> 'guide');

-- ---------------------------------------------------------------- rollback note (run manually only if needed)
--   drop trigger if exists trips_immutable_keys on public.trips;
--   drop function if exists public._trips_immutable_keys();
--   drop policy if exists "open trips select" on public.trips;
--   drop policy if exists "open trips insert" on public.trips;
--   drop policy if exists "open trips update" on public.trips;
--   create policy "open trips" on public.trips for all to anon, authenticated using (true) with check (true);
--   grant delete on public.trips to anon, authenticated;
--   drop function if exists public.trip_delete(text, text);
--   drop policy if exists "clothes photos update" on storage.objects;
--   drop policy if exists "clothes photos delete" on storage.objects;
--   create policy "clothes photos update" on storage.objects for update to anon, authenticated using (bucket_id = 'clothes') with check (bucket_id = 'clothes');
--   create policy "clothes photos delete" on storage.objects for delete to anon, authenticated using (bucket_id = 'clothes');
--   -- guide_save: re-run the guide_save definition from 010_guide.sql. The updated_by / saved_by columns are
--   -- harmless to keep (already created by 010).
