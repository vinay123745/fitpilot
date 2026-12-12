-- Accounts and limits, part 2: the server decides each person's plan, and the coach chat has basic abuse protection.
--
-- 1. Checked purchases. The app sends each Google Play purchase to the "verify-purchase" function, which asks Google
--    Play itself and stores the result here. Once the switch in fp_settings is on, prompts a day come from what Google
--    confirmed (Pro 50, both Form Check plans 100), not from what the phone says. Trial: 15 days from the account's start.
--    The switch starts OFF so nobody loses their plan before the Google Play key is set up and tested:
--      update public.fp_settings set value = jsonb_set(value, '{verify}', 'true') where key = 'purchases';
-- 2. Chat strikes. Messages the chat function blocks count as strikes: 3 in a day pause the chat for an hour, 6 for a day.

create table if not exists public.fp_settings (key text primary key, value jsonb not null);
insert into public.fp_settings (key, value) values ('purchases', '{"verify": false, "trial_days": 15}') on conflict (key) do nothing;
alter table public.fp_settings enable row level security;
revoke all on public.fp_settings from anon, authenticated;
grant select, insert, update on public.fp_settings to service_role;

create table if not exists public.play_purchases (
  token text primary key,                                   -- Google Play purchase token (one account per purchase)
  user_id uuid not null references auth.users (id) on delete cascade,
  product_id text not null,
  tier text not null check (tier in ('pro', 'form', 'formu')),
  state text not null,                                      -- Google's subscriptionState without the prefix: ACTIVE, IN_GRACE_PERIOD, ON_HOLD, CANCELED, EXPIRED, PAUSED
  expires_at timestamptz not null,
  order_id text,
  verified_at timestamptz not null default now()
);
create index if not exists play_purchases_user on public.play_purchases (user_id, expires_at desc);
alter table public.play_purchases enable row level security;
revoke all on public.play_purchases from anon, authenticated;
grant select, insert, update, delete on public.play_purchases to service_role;

-- the plan to use for this person: with checks off, what the app says; with checks on, what Google Play confirmed
create or replace function public.fp_tier_for(uid uuid, claimed text) returns text language plpgsql stable security definer set search_path = '' as $$
declare s jsonb; best text; created timestamptz;
begin
  if claimed is null or claimed not in ('free', 'trial', 'pro', 'form', 'formu') then claimed := 'free'; end if;
  select value into s from public.fp_settings where key = 'purchases';
  if not coalesce((s ->> 'verify')::boolean, false) then return claimed; end if;
  select p.tier into best from public.play_purchases p
    where p.user_id = uid and p.expires_at > now() and p.state in ('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED')
    order by case p.tier when 'formu' then 3 when 'form' then 2 else 1 end desc limit 1;
  if best is not null then return best; end if;
  select u.created_at into created from auth.users u where u.id = uid;
  if claimed = 'trial' and created is not null and created > now() - make_interval(days => coalesce((s ->> 'trial_days')::int, 15)) then return 'trial'; end if;
  return 'free';
end $$;
revoke all on function public.fp_tier_for(uuid, text) from public, anon, authenticated;

-- the prompt allowance now asks fp_tier_for (same as before while the switch is off)
create or replace function public.my_allowance(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  tier := public.fp_tier_for(uid, tier);   -- the plan the server has checked, once purchase checks are on
  r := public.fp_row(uid);
  return public.fp_status(r, tier);
end $$;

create or replace function public.start_prompt(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance; how text; t uuid; st jsonb;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  tier := public.fp_tier_for(uid, tier);   -- the plan the server has checked, once purchase checks are on
  r := public.fp_row(uid);
  if r.free_used < public.fp_daily(tier) then
    update public.ai_allowance set free_used = free_used + 1 where user_id = uid and day = r.day returning * into r; how := 'daily';
  elsif r.credits > 0 then
    update public.ai_allowance set credits = credits - 1 where user_id = uid and day = r.day returning * into r; how := 'ad';
  else
    st := public.fp_status(r, tier);
    return st || jsonb_build_object('ok', false, 'ads_needed', (st ->> 'ads_per_prompt')::int - r.ads_partial);
  end if;
  insert into public.ai_tickets (user_id, paid_with) values (uid, how) returning id into t;
  delete from public.ai_tickets where user_id = uid and created < now() - interval '1 day';
  return public.fp_status(r, tier) || jsonb_build_object('ok', true, 'ticket', t, 'paid_with', how);
end $$;

create or replace function public.ad_watched(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance; per int; rules jsonb := public.fp_ai_rules();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  tier := public.fp_tier_for(uid, tier);   -- the plan the server has checked, once purchase checks are on
  per := case when tier <> 'free' then (rules ->> 'pro_ads_per_prompt')::int else (rules ->> 'free_ads_per_prompt')::int end;
  r := public.fp_row(uid);
  if r.ads_today >= (rules ->> 'max_ads_per_day')::int then
    return public.fp_status(r, tier) || jsonb_build_object('ok', false, 'reason', 'daily_cap'); end if;
  if r.last_ad_at is not null and r.last_ad_at > now() - make_interval(secs => (rules ->> 'min_seconds_between_ads')::int) then
    return public.fp_status(r, tier) || jsonb_build_object('ok', false, 'reason', 'too_soon'); end if;
  update public.ai_allowance set ads_today = ads_today + 1, last_ad_at = now(),
    credits = credits + case when ads_partial + 1 >= per then 1 else 0 end,
    ads_partial = case when ads_partial + 1 >= per then 0 else ads_partial + 1 end
  where user_id = uid and day = r.day returning * into r;
  return public.fp_status(r, tier) || jsonb_build_object('ok', true);
end $$;

revoke all on function public.my_allowance(text), public.start_prompt(text), public.ad_watched(text) from public, anon;
grant execute on function public.my_allowance(text), public.start_prompt(text), public.ad_watched(text) to authenticated;

-- chat strikes
create table if not exists public.chat_strikes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  day date not null default current_date,
  strikes int not null default 0,
  blocked_until timestamptz
);
alter table public.chat_strikes enable row level security;
revoke all on public.chat_strikes from anon, authenticated;
grant select, insert, update, delete on public.chat_strikes to service_role;

create or replace function public.chat_blocked_until(uid uuid) returns timestamptz language sql stable security definer set search_path = '' as $$
  select blocked_until from public.chat_strikes where user_id = uid and blocked_until > now() $$;

create or replace function public.chat_strike(uid uuid) returns timestamptz language plpgsql security definer set search_path = '' as $$
declare r public.chat_strikes;
begin
  insert into public.chat_strikes as c (user_id, day, strikes) values (uid, current_date, 1)
    on conflict (user_id) do update set strikes = case when c.day = current_date then c.strikes + 1 else 1 end, day = current_date
    returning * into r;
  if r.strikes >= 6 then update public.chat_strikes set blocked_until = now() + interval '24 hours' where user_id = uid returning * into r;
  elsif r.strikes >= 3 then update public.chat_strikes set blocked_until = greatest(coalesce(blocked_until, now()), now() + interval '1 hour') where user_id = uid returning * into r;
  end if;
  return r.blocked_until;
end $$;
revoke all on function public.chat_blocked_until(uuid), public.chat_strike(uuid) from public, anon, authenticated;
grant execute on function public.chat_blocked_until(uuid), public.chat_strike(uuid) to service_role;
