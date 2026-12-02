-- Run in the Supabase SQL editor to sync imported brokerage statements (Investments > Stocks >
-- Statements) to your account. One row per statement; only the figures the dashboard needs are
-- stored (no PDF, name, address or full account number).
create table if not exists public.broker_statements (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  account text not null check (char_length(account) between 1 and 120),
  end_date date not null,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists broker_statements_user_end on public.broker_statements (user_id, end_date desc);
alter table public.broker_statements enable row level security;
revoke all on public.broker_statements from anon;
grant select, insert, update, delete on public.broker_statements to authenticated;
drop policy if exists broker_statements_owner on public.broker_statements;
create policy broker_statements_owner on public.broker_statements
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
