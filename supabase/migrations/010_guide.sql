-- gogo เที่ยวกัน · แผนเที่ยว (guide) เก็บใน Supabase แก้ได้เมื่อใส่รหัสตู้จอง
-- Run once in Supabase > SQL Editor AFTER 008_vault.sql (it reuses the vault device token).
--
--   * anyone with the app can READ the plan (guide_get), like the other tables
--   * only a device that unlocked the vault (same 6-digit code) can WRITE (guide_save / guide_restore)
--   * every save keeps a copy in guide_history (last 30), so a wrong edit can be restored
--   * saves are optimistic: send the version you loaded, a stale version is refused ("conflict")
--
-- The app ships a copy of the plan (src/trips/<slug>/guide.json). Until the first save from the app,
-- nothing is stored here and the app shows that copy. After the first save, THIS table is the truth.

create table if not exists public.guide_docs (
  trip_id    uuid primary key references public.trips(id) on delete cascade,
  version    int  not null default 1,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.guide_history (
  trip_id    uuid not null references public.trips(id) on delete cascade,
  version    int  not null,
  data       jsonb not null,
  saved_at   timestamptz not null default now(),
  saved_by   text,
  note       text,
  primary key (trip_id, version)
);

alter table public.guide_docs    enable row level security;
alter table public.guide_history enable row level security;
-- (no policies on purpose: tables are reachable only through the functions below)
revoke all on public.guide_docs, public.guide_history from anon, authenticated;

-- ---------------------------------------------------------------- read (open)
-- Returns null when nothing has been saved yet.
create or replace function public.guide_get(p_slug text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r public.guide_docs;
begin
  select g.* into r from public.guide_docs g join public.trips t on t.id = g.trip_id where t.slug = p_slug;
  if not found then return null; end if;
  return jsonb_build_object('version', r.version, 'updated_at', r.updated_at, 'data', r.data);
end $$;

-- ---------------------------------------------------------------- write (vault token)
-- p_expected = the version the editor loaded (0 = nothing saved yet).
-- Returns {ok:true, version} | {ok:false, reason:'conflict', version} | {ok:false, reason:'invalid'}
create or replace function public.guide_save(
  p_token text, p_slug text, p_data jsonb, p_expected int, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_trip   uuid := public._vault_trip(p_token);
  v_id     uuid;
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

  select * into cur from public.guide_docs where trip_id = v_trip for update;   -- serialize editors
  if not found then
    if coalesce(p_expected, 0) <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', 0);
    end if;
    insert into public.guide_docs (trip_id, version, data) values (v_trip, 1, p_data);
    insert into public.guide_history (trip_id, version, data, note) values (v_trip, 1, p_data, left(p_note, 200));
    return jsonb_build_object('ok', true, 'version', 1);
  end if;

  if cur.version <> coalesce(p_expected, -1) then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', cur.version);
  end if;

  update public.guide_docs set version = cur.version + 1, data = p_data, updated_at = now()
   where trip_id = v_trip;
  insert into public.guide_history (trip_id, version, data, note) values (v_trip, cur.version + 1, p_data, left(p_note, 200));
  delete from public.guide_history where trip_id = v_trip and version <= cur.version + 1 - 30;
  return jsonb_build_object('ok', true, 'version', cur.version + 1);
end $$;

-- last 30 saves, newest first (no payload, to keep it small)
create or replace function public.guide_history_list(p_token text, p_slug text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_trip uuid := public._vault_trip(p_token);
begin
  if not exists (select 1 from public.trips where slug = p_slug and id = v_trip) then
    raise exception 'vault_unauthorized' using errcode = '28000';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('version', version, 'saved_at', saved_at, 'note', note) order by version desc)
      from public.guide_history where trip_id = v_trip
  ), '[]'::jsonb);
end $$;

-- the stored payload of one old version (the app then saves it as a new version)
create or replace function public.guide_history_get(p_token text, p_slug text, p_version int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_trip uuid := public._vault_trip(p_token);
  r public.guide_history;
begin
  if not exists (select 1 from public.trips where slug = p_slug and id = v_trip) then
    raise exception 'vault_unauthorized' using errcode = '28000';
  end if;
  select * into r from public.guide_history where trip_id = v_trip and version = p_version;
  if not found then return null; end if;
  return r.data;
end $$;

-- ---------------------------------------------------------------- privileges
revoke all on function public.guide_get(text)                         from public, anon, authenticated;
revoke all on function public.guide_save(text, text, jsonb, int, text) from public, anon, authenticated;
revoke all on function public.guide_history_list(text, text)           from public, anon, authenticated;
revoke all on function public.guide_history_get(text, text, int)       from public, anon, authenticated;

grant execute on function public.guide_get(text)                         to anon, authenticated;
grant execute on function public.guide_save(text, text, jsonb, int, text) to anon, authenticated;
grant execute on function public.guide_history_list(text, text)           to anon, authenticated;
grant execute on function public.guide_history_get(text, text, int)       to anon, authenticated;
