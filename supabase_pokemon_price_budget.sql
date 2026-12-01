-- Run in the Supabase SQL editor. Keeps PokemonPriceTracker usage inside its free tier
-- (100 credits a day) - see server/pokemonPriceBudget.ts. The count is shared by every user,
-- because they all spend the same API key.

create table if not exists public.pokemon_price_api_usage (
  day date primary key,
  credits integer not null default 0 check (credits >= 0),
  updated_at timestamptz not null default now()
);

-- One row per card per day that was paid for, so a card is fetched at most once a day.
create table if not exists public.pokemon_price_api_fetches (
  day date not null,
  source_key text not null check (char_length(source_key) between 1 and 200),
  primary key (day, source_key)
);

-- Nobody reads or writes these directly; only the functions below do.
alter table public.pokemon_price_api_usage enable row level security;
alter table public.pokemon_price_api_fetches enable row level security;
revoke all on public.pokemon_price_api_usage, public.pokemon_price_api_fetches from anon, authenticated;

-- Grants `credits` only if today's total stays within the cap (100 minus a 10-credit reserve).
-- Atomic: the conditional UPDATE means two callers can't both take the last credits.
create or replace function public.claim_pokemon_price_credits(kind text, source_key text, credits integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  daily_cap constant integer := 90; -- keep in step with PPT_DAILY_CAP
  today date := (now() at time zone 'utc')::date;
  used integer;
begin
  if auth.uid() is null then
    return jsonb_build_object('granted', false, 'reason', 'signed_out');
  end if;
  if kind not in ('sets', 'search', 'refresh') or credits is null or credits < 1 or credits > 10 then
    raise exception 'invalid claim';
  end if;
  if kind = 'refresh' then
    if source_key is null then raise exception 'refresh needs a source key'; end if;
    insert into pokemon_price_api_fetches (day, source_key) values (today, source_key) on conflict do nothing;
    if not found then
      return jsonb_build_object('granted', false, 'reason', 'already_today');
    end if;
  end if;

  insert into pokemon_price_api_usage (day, credits) values (today, 0) on conflict (day) do nothing;
  update pokemon_price_api_usage u set credits = u.credits + claim_pokemon_price_credits.credits, updated_at = now()
    where u.day = today and u.credits + claim_pokemon_price_credits.credits <= daily_cap
    returning u.credits into used;

  if used is null then
    -- Over budget: release the card's slot so it can be fetched once credits are available again.
    if kind = 'refresh' then delete from pokemon_price_api_fetches f where f.day = today and f.source_key = claim_pokemon_price_credits.source_key; end if;
    select u.credits into used from pokemon_price_api_usage u where u.day = today;
    return jsonb_build_object('granted', false, 'reason', 'over_budget', 'used', used, 'left', greatest(0, daily_cap - used));
  end if;
  return jsonb_build_object('granted', true, 'used', used, 'left', daily_cap - used);
end;
$$;

-- PPT's own X-RateLimit-Daily-Remaining header is the truth. If it says less is left than our count
-- does (calls made from the PPT dashboard, a reset at a different hour), move our count up to match.
create or replace function public.sync_pokemon_price_remaining(remaining integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare today date := (now() at time zone 'utc')::date;
begin
  if auth.uid() is null or remaining is null or remaining < 0 or remaining > 100 then return; end if;
  insert into pokemon_price_api_usage (day, credits) values (today, 100 - remaining)
    on conflict (day) do update set credits = greatest(pokemon_price_api_usage.credits, excluded.credits), updated_at = now();
end;
$$;

-- Daily price points per card and grade, shared by everyone: the same card costs the same for all.
-- This is the chart's history - PPT's free tier keeps only 3 days, so the app records its own.
create table if not exists public.pokemon_price_points (
  source_key text not null check (char_length(source_key) between 1 and 200),
  day date not null,
  grade text not null check (grade ~ '^(Raw|PSA (10|[1-9]))$'),
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  sales integer check (sales >= 0),
  last_sale date,
  confidence text,
  primary key (source_key, day, grade)
);
alter table public.pokemon_price_points enable row level security;
revoke all on public.pokemon_price_points from anon, authenticated;
grant select on public.pokemon_price_points to authenticated;
drop policy if exists pokemon_price_points_read on public.pokemon_price_points;
create policy pokemon_price_points_read on public.pokemon_price_points for select to authenticated using (true);

-- Writes today's points for a card, only after a refresh for that card was granted today.
create or replace function public.record_pokemon_price_points(source_key text, points jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare today date := (now() at time zone 'utc')::date;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if jsonb_typeof(points) <> 'array' or jsonb_array_length(points) > 12 then raise exception 'invalid points'; end if;
  if not exists (select 1 from pokemon_price_api_fetches f where f.day = today and f.source_key = record_pokemon_price_points.source_key) then
    raise exception 'no refresh was granted for this card today';
  end if;
  insert into pokemon_price_points (source_key, day, grade, amount, currency, sales, last_sale, confidence)
  select record_pokemon_price_points.source_key, today, p.grade, p.amount, coalesce(p.currency, 'USD'), p.sales, p.last_sale, left(p.confidence, 20)
    from jsonb_to_recordset(points) as p(grade text, amount numeric, currency text, sales integer, last_sale date, confidence text)
  on conflict on constraint pokemon_price_points_pkey do update set amount = excluded.amount, currency = excluded.currency, sales = excluded.sales, last_sale = excluded.last_sale, confidence = excluded.confidence;
end;
$$;

revoke all on function public.record_pokemon_price_points(text, jsonb) from public, anon;
grant execute on function public.record_pokemon_price_points(text, jsonb) to authenticated;

revoke all on function public.claim_pokemon_price_credits(text, text, integer) from public, anon;
revoke all on function public.sync_pokemon_price_remaining(integer) from public, anon;
grant execute on function public.claim_pokemon_price_credits(text, text, integer) to authenticated;
grant execute on function public.sync_pokemon_price_remaining(integer) to authenticated;
