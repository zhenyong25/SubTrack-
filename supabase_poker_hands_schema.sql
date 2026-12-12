-- Poker hand histories for SubTrack (Poker > Hands)
-- Run this in the Supabase SQL editor. Safe to run again.
--
-- poker_hand_histories: one row per tournament per user, holding that tournament's GGPoker hand
-- histories as gzip-compressed, base64-encoded text (about a tenth of the raw size: a month of
-- ~10,000 hands is roughly 2-3 MB). The app keeps a copy in the browser for speed and syncs it
-- both ways, so hands imported on one device appear on every device you sign in on.
--
-- Until this is run the app keeps imported hands on the device only.

create table if not exists public.poker_hand_histories (
  user_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null check (tournament_id ~ '^[0-9]+$'), -- the GG tournament number
  tournament_name text not null default '',
  played_from timestamp, -- first and last hand, local time as written in the files
  played_to timestamp,
  hand_count integer not null default 0 check (hand_count >= 0),
  hands_gz text not null, -- base64 of the gzip of the hand texts, joined by blank lines
  updated_at timestamptz not null default now(),
  primary key (user_id, tournament_id)
);

create index if not exists poker_hand_histories_user_played_idx on public.poker_hand_histories (user_id, played_from);

revoke all on public.poker_hand_histories from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.poker_hand_histories to authenticated;

create or replace function public.set_poker_hand_histories_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_poker_hand_histories_updated_at on public.poker_hand_histories;
create trigger set_poker_hand_histories_updated_at
before update on public.poker_hand_histories
for each row
execute function public.set_poker_hand_histories_updated_at();

alter table public.poker_hand_histories enable row level security;

drop policy if exists "Users can read own poker hand histories" on public.poker_hand_histories;
create policy "Users can read own poker hand histories"
on public.poker_hand_histories
for select to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users can insert own poker hand histories" on public.poker_hand_histories;
create policy "Users can insert own poker hand histories"
on public.poker_hand_histories
for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can update own poker hand histories" on public.poker_hand_histories;
create policy "Users can update own poker hand histories"
on public.poker_hand_histories
for update to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own poker hand histories" on public.poker_hand_histories;
create policy "Users can delete own poker hand histories"
on public.poker_hand_histories
for delete to authenticated
using (auth.uid() = user_id);
