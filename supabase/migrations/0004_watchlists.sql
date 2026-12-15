-- SHELRICKTECH Watchlist — per-user watchlists, settings and price alerts.
-- Run after 0001_init.sql, 0002_signals.sql and 0003_cloud_sync.sql in the
-- Supabase SQL Editor.
--
-- Backward compatible and idempotent: it only CREATEs a new table, its index,
-- its policies and a validation trigger. It does not alter, rewrite or delete
-- any existing table or row, and running it twice changes nothing.
--
-- One row per signed-in user (primary key user_id), so a sync can never create
-- duplicate records: the client upserts with on_conflict=user_id. Each row
-- holds the user's watchlists (symbols), default list, display settings and
-- price-alert rules with their trigger history, as one validated JSON
-- document. Prices and indicator values are never stored here.
--
-- Security: RLS limits every operation to the owner's own row; the anon role
-- has no access; the server validates the document shape and size (CHECK
-- constraints + trigger) so a modified client cannot store arbitrary data.

create table if not exists public.watchlist_state (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  doc jsonb not null,
  doc_version integer not null default 2,
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint watchlist_state_doc_object check (jsonb_typeof(doc) = 'object'),
  constraint watchlist_state_doc_size check (pg_column_size(doc) <= 262144),
  constraint watchlist_state_version check (doc_version between 1 and 100),
  constraint watchlist_state_lists_array check (jsonb_typeof(doc -> 'lists') = 'array' and jsonb_array_length(doc -> 'lists') between 1 and 50),
  constraint watchlist_state_alerts_array check (jsonb_typeof(coalesce(doc -> 'alerts', '[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(doc -> 'alerts', '[]'::jsonb)) <= 200)
);

create index if not exists watchlist_state_updated_idx on public.watchlist_state (updated_at desc);

-- Per-element validation the CHECK constraints cannot express.
create or replace function public.watchlist_state_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  l jsonb;
  a jsonb;
  s jsonb;
begin
  new.updated_at := now();
  for l in select * from jsonb_array_elements(new.doc -> 'lists') loop
    if jsonb_typeof(l) <> 'object'
       or jsonb_typeof(l -> 'id') <> 'string' or length(l ->> 'id') not between 1 and 64
       or jsonb_typeof(l -> 'name') <> 'string' or length(l ->> 'name') not between 1 and 40
       or jsonb_typeof(l -> 'symbols') <> 'array' or jsonb_array_length(l -> 'symbols') > 60 then
      raise exception 'watchlist_state: invalid list' using errcode = '22023';
    end if;
    for s in select * from jsonb_array_elements(l -> 'symbols') loop
      if jsonb_typeof(s) <> 'string' or (s #>> '{}') !~ '^[A-Za-z0-9./ _-]{1,24}$' then
        raise exception 'watchlist_state: invalid symbol' using errcode = '22023';
      end if;
    end loop;
  end loop;
  for a in select * from jsonb_array_elements(coalesce(new.doc -> 'alerts', '[]'::jsonb)) loop
    if jsonb_typeof(a) <> 'object'
       or jsonb_typeof(a -> 'id') <> 'string' or length(a ->> 'id') not between 1 and 64
       or (a ->> 'kind') not in ('PRICE_ABOVE','PRICE_BELOW','PCT_CHANGE','DAY_HIGH_BREAK','DAY_LOW_BREAK','RSI_ABOVE','RSI_BELOW','EMA_CROSS_UP','EMA_CROSS_DOWN','ATR_ABOVE')
       or jsonb_typeof(a -> 'display') <> 'string' or (a ->> 'display') !~ '^[A-Za-z0-9./ _-]{1,24}$'
       or (a ? 'threshold' and jsonb_typeof(a -> 'threshold') not in ('number','null'))
       or jsonb_typeof(coalesce(a -> 'history', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(a -> 'history', '[]'::jsonb)) > 20 then
      raise exception 'watchlist_state: invalid alert' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists watchlist_state_validate on public.watchlist_state;
create trigger watchlist_state_validate
  before insert or update on public.watchlist_state
  for each row execute function public.watchlist_state_validate();

alter table public.watchlist_state enable row level security;

revoke all on public.watchlist_state from anon, authenticated;
grant select, insert, update, delete on public.watchlist_state to authenticated;

drop policy if exists "watchlist_state_select_own" on public.watchlist_state;
create policy "watchlist_state_select_own" on public.watchlist_state
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "watchlist_state_insert_own" on public.watchlist_state;
create policy "watchlist_state_insert_own" on public.watchlist_state
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "watchlist_state_update_own" on public.watchlist_state;
create policy "watchlist_state_update_own" on public.watchlist_state
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "watchlist_state_delete_own" on public.watchlist_state;
create policy "watchlist_state_delete_own" on public.watchlist_state
  for delete to authenticated using (user_id = auth.uid());
