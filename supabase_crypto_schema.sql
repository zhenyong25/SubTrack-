-- Crypto tracking schema for SubTrack
-- Run this in the Supabase SQL editor.
--
-- crypto_sources: where crypto is held - public wallet addresses (scanned on-chain by the app)
--                 and exchange accounts. Exchange API keys are NOT stored here.
-- crypto_exchange_keys: read-only exchange API keys, encrypted by the app's server, so any
--                 signed-in device can sync. Until this table exists, keys stay in the browser.
-- crypto_transactions: each exchange account's transaction history, synced from the app.
--
-- Until this is run the app keeps wallets on the device only. Safe to run again.

create extension if not exists pgcrypto;

create table if not exists public.crypto_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('wallet', 'exchange')),
  label text not null,
  address text,
  chains text[],
  exchange text,
  custom_tokens jsonb,
  color text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'wallet' and address is not null) or (kind = 'exchange' and exchange is not null))
);

create index if not exists crypto_sources_user_id_idx on public.crypto_sources (user_id);

-- What was put into each wallet or exchange, for profit and return: one total in its own
-- currency, and the date it was invested from (optional).
alter table public.crypto_sources add column if not exists invested_amount numeric check (invested_amount is null or invested_amount >= 0);
alter table public.crypto_sources add column if not exists invested_currency text;
alter table public.crypto_sources add column if not exists invested_since date;

-- crypto_transactions: an exchange account's history (deposits, card buys, converts, trades...),
-- read with its read-only key. The id is "<source id>:<kind>:<exchange's id>", so syncing again
-- never doubles a record. Amounts are text, exactly as the exchange reports them.
create table if not exists public.crypto_transactions (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null references public.crypto_sources(id) on delete cascade,
  type text not null,
  occurred_at timestamptz not null,
  in_asset text,
  in_amount text,
  out_asset text,
  out_amount text,
  fee_asset text,
  fee_amount text,
  note text,
  created_at timestamptz not null default now()
);

-- What a record was worth when it happened, as the exchange reported it (Coinbase gives this).
alter table public.crypto_transactions add column if not exists value_amount text;
alter table public.crypto_transactions add column if not exists value_currency text;

create index if not exists crypto_transactions_source_idx on public.crypto_transactions (user_id, source_id, occurred_at);

-- crypto_exchange_keys: an exchange's READ-ONLY API key, encrypted by the app's server with a
-- secret only the server has (EXCHANGE_KEY_SECRET - see server/exchangeKeyVault.ts), so every
-- device the user signs into can sync. This table alone can't be decrypted.
create table if not exists public.crypto_exchange_keys (
  source_id uuid primary key references public.crypto_sources(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.crypto_sources to authenticated;
grant select, insert, update, delete on public.crypto_transactions to authenticated;
grant select, insert, update, delete on public.crypto_exchange_keys to authenticated;

alter table public.crypto_exchange_keys enable row level security;

drop policy if exists "Users can manage own exchange keys" on public.crypto_exchange_keys;
create policy "Users can manage own exchange keys"
on public.crypto_exchange_keys
for all
using (auth.uid() = user_id)
with check (
  auth.uid() = user_id
  and exists (select 1 from public.crypto_sources s where s.id = source_id and s.user_id = auth.uid())
);

alter table public.crypto_transactions enable row level security;

drop policy if exists "Users can read own crypto transactions" on public.crypto_transactions;
create policy "Users can read own crypto transactions"
on public.crypto_transactions
for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert own crypto transactions" on public.crypto_transactions;
create policy "Users can insert own crypto transactions"
on public.crypto_transactions
for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update own crypto transactions" on public.crypto_transactions;
create policy "Users can update own crypto transactions"
on public.crypto_transactions
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own crypto transactions" on public.crypto_transactions;
create policy "Users can delete own crypto transactions"
on public.crypto_transactions
for delete
using (auth.uid() = user_id);

create or replace function public.set_crypto_sources_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_crypto_sources_updated_at on public.crypto_sources;
create trigger set_crypto_sources_updated_at
before update on public.crypto_sources
for each row
execute function public.set_crypto_sources_updated_at();

alter table public.crypto_sources enable row level security;

drop policy if exists "Users can read own crypto sources" on public.crypto_sources;
create policy "Users can read own crypto sources"
on public.crypto_sources
for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert own crypto sources" on public.crypto_sources;
create policy "Users can insert own crypto sources"
on public.crypto_sources
for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update own crypto sources" on public.crypto_sources;
create policy "Users can update own crypto sources"
on public.crypto_sources
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own crypto sources" on public.crypto_sources;
create policy "Users can delete own crypto sources"
on public.crypto_sources
for delete
using (auth.uid() = user_id);
