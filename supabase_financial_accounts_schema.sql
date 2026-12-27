-- Account directory (Cards tab > Accounts): logins and account numbers, tagged to cards and other
-- accounts. Run in the Supabase SQL editor; safe to rerun.
--
-- `password` is stored as readable text, not encrypted. Keep hints or dummy values in it, never
-- real passwords, PINs, recovery phrases or private keys.
--
-- Links are plain id lists: the app ignores ids whose card or account has since been deleted.
begin;
create table if not exists public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  category text not null default 'Bank' check (char_length(category) between 1 and 40),
  login_ids text[] not null default '{}' check (cardinality(login_ids) <= 10),
  password text check (password is null or char_length(password) <= 200),
  notes text check (notes is null or char_length(notes) <= 1000),
  card_ids uuid[] not null default '{}',
  cash_account_ids uuid[] not null default '{}',
  linked_account_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists financial_accounts_user_idx on public.financial_accounts(user_id, created_at, id);
alter table public.financial_accounts enable row level security;
revoke all on public.financial_accounts from anon, authenticated;
grant select, insert, update, delete on public.financial_accounts to authenticated;
grant all on public.financial_accounts to service_role;
drop policy if exists "Own financial accounts" on public.financial_accounts;
create policy "Own financial accounts" on public.financial_accounts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Connected AI assistants use OAuth tokens, which carry a client_id and otherwise inherit all of
-- the user's access. Only the app's own sign-in may touch this table.
drop policy if exists "No connected apps on financial accounts" on public.financial_accounts;
create policy "No connected apps on financial accounts" on public.financial_accounts as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null) with check ((select auth.jwt() ->> 'client_id') is null);

create or replace function public.touch_financial_account() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end;
$$;
drop trigger if exists touch_financial_account on public.financial_accounts;
create trigger touch_financial_account before update on public.financial_accounts for each row execute function public.touch_financial_account();
notify pgrst, 'reload schema';
commit;
