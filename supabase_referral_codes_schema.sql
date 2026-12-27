-- Referral and invite codes from apps, kept for sharing with friends. Run in the Supabase SQL editor; safe to rerun.
begin;
create table if not exists public.referral_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  app text not null check (char_length(trim(app)) between 1 and 80),
  code text check (code is null or char_length(code) <= 200),
  link text check (link is null or (char_length(link) <= 1000 and link ~* '^https?://')),
  reward text check (reward is null or char_length(reward) <= 300),
  category text check (category is null or char_length(category) <= 40),
  expires_on date,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (nullif(trim(coalesce(code, '')), '') is not null or link is not null)
);
create index if not exists referral_codes_user_idx on public.referral_codes(user_id, created_at, id);
alter table public.referral_codes enable row level security;
revoke all on public.referral_codes from anon, authenticated;
grant select, insert, update, delete on public.referral_codes to authenticated;
grant all on public.referral_codes to service_role;
drop policy if exists "Own referral codes" on public.referral_codes;
create policy "Own referral codes" on public.referral_codes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.touch_referral_code() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end;
$$;
drop trigger if exists touch_referral_code on public.referral_codes;
create trigger touch_referral_code before update on public.referral_codes for each row execute function public.touch_referral_code();
notify pgrst, 'reload schema';
commit;
