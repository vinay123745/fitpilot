-- FitPilot online AI: who may ask how many questions.
--   Pro (and the trial): 50 prompts a day; Pro + Form Check and Pro + Unlimited Form Check: 100 a day; then 1 rewarded ad = 1 prompt.
--   Free: every prompt costs 2 rewarded ads.
-- The app never decides this itself: it asks the database for a prompt (start_prompt), gets a short-lived pass (ticket),
-- and the AI function only answers with a valid pass. Days follow the person's own time zone.

create table if not exists public.ai_allowance (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  free_used int not null default 0 check (free_used between 0 and 1000),
  credits int not null default 0 check (credits between 0 and 1000),
  ads_partial int not null default 0 check (ads_partial between 0 and 10),
  ads_today int not null default 0 check (ads_today between 0 and 1000),
  last_ad_at timestamptz,
  primary key (user_id, day)
);
create table if not exists public.ai_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created timestamptz not null default now(),
  calls int not null default 0,
  paid_with text not null check (paid_with in ('daily', 'ad'))
);
create index if not exists ai_tickets_user on public.ai_tickets (user_id, created desc);

alter table public.ai_allowance enable row level security;
alter table public.ai_tickets enable row level security;
drop policy if exists "own allowance read" on public.ai_allowance;
create policy "own allowance read" on public.ai_allowance for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.ai_allowance, public.ai_tickets from anon, authenticated;
grant select on public.ai_allowance to authenticated;

-- the settings in one place
create or replace function public.fp_ai_rules() returns jsonb language sql immutable set search_path = '' as
$$ select '{"pro_daily": 50, "form_daily": 100, "free_ads_per_prompt": 2, "pro_ads_per_prompt": 1, "max_ads_per_day": 60, "min_seconds_between_ads": 12}'::jsonb $$;

-- today in the person's time zone (India when unknown)
create or replace function public.fp_today(uid uuid) returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select nullif(p.tz, '') from public.profiles p where p.id = uid and p.tz in (select name from pg_timezone_names)), 'Asia/Kolkata'))::date $$;

-- the plan's prompts a day: free 0, Pro and the trial 50, both Form Check plans 100 (the app sends its plan as the tier)
create or replace function public.fp_daily(tier text) returns int language sql immutable set search_path = '' as $$
  select case when tier in ('form', 'formu') then (public.fp_ai_rules() ->> 'form_daily')::int
              when tier in ('pro', 'trial') then (public.fp_ai_rules() ->> 'pro_daily')::int else 0 end $$;

create or replace function public.fp_status(a public.ai_allowance, tier text) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'tier', tier,
    'daily_left', greatest(0, public.fp_daily(tier) - coalesce(a.free_used, 0)),
    'daily_total', public.fp_daily(tier),
    'credits', coalesce(a.credits, 0),
    'ads_partial', coalesce(a.ads_partial, 0),
    'ads_per_prompt', case when tier <> 'free' then (public.fp_ai_rules() ->> 'pro_ads_per_prompt')::int else (public.fp_ai_rules() ->> 'free_ads_per_prompt')::int end,
    'ads_left_today', greatest(0, (public.fp_ai_rules() ->> 'max_ads_per_day')::int - coalesce(a.ads_today, 0))) $$;

create or replace function public.fp_row(uid uuid) returns public.ai_allowance language plpgsql security definer set search_path = '' as $$
declare d date := public.fp_today(uid); r public.ai_allowance;
begin
  insert into public.ai_allowance (user_id, day) values (uid, d) on conflict do nothing;
  select * into r from public.ai_allowance where user_id = uid and day = d for update;
  return r;
end $$;

-- what's left today (the strip above the message box)
create or replace function public.my_allowance(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if tier not in ('free', 'trial', 'pro', 'form', 'formu') then tier := 'free'; end if;
  r := public.fp_row(uid);
  return public.fp_status(r, tier);
end $$;

-- one prompt: Pro's daily allowance first, then a prompt earned from ads; otherwise say how many ads are needed
create or replace function public.start_prompt(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance; how text; t uuid; st jsonb;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if tier not in ('free', 'trial', 'pro', 'form', 'formu') then tier := 'free'; end if;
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

-- a rewarded ad was watched to the end: Free needs 2 for a prompt, Pro 1. Capped per day and spaced out.
create or replace function public.ad_watched(tier text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.ai_allowance; per int; rules jsonb := public.fp_ai_rules();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if tier not in ('free', 'trial', 'pro', 'form', 'formu') then tier := 'free'; end if;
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

-- the AI function's check: a pass is good for 5 minutes and a few AI calls (one prompt can need two)
create or replace function public.use_ticket(t uuid, uid uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.ai_tickets set calls = calls + 1 where id = t and user_id = uid and created > now() - interval '5 minutes' and calls < 4 returning calls into n;
  return n is not null;
end $$;

-- the AI couldn't answer at all: the prompt goes back
create or replace function public.refund_ticket(t uuid) returns void language plpgsql security definer set search_path = '' as $$
declare k public.ai_tickets; d date;
begin
  delete from public.ai_tickets where id = t and calls <= 1 returning * into k;
  if k.id is null then return; end if;
  d := public.fp_today(k.user_id);
  if k.paid_with = 'daily' then update public.ai_allowance set free_used = greatest(0, free_used - 1) where user_id = k.user_id and day = d;
  else update public.ai_allowance set credits = credits + 1 where user_id = k.user_id and day = d; end if;
end $$;

revoke all on function public.fp_today(uuid), public.fp_row(uuid), public.fp_status(public.ai_allowance, text), public.use_ticket(uuid, uuid), public.refund_ticket(uuid) from public, anon, authenticated;
grant execute on function public.use_ticket(uuid, uuid), public.refund_ticket(uuid) to service_role;
revoke all on function public.my_allowance(text), public.start_prompt(text), public.ad_watched(text) from public, anon;
grant execute on function public.my_allowance(text), public.start_prompt(text), public.ad_watched(text) to authenticated;

-- old allowance rows are cleared every night
select cron.unschedule('fitpilot-ai-cleanup') where exists (select 1 from cron.job where jobname = 'fitpilot-ai-cleanup');
select cron.schedule('fitpilot-ai-cleanup', '15 21 * * *', $$delete from public.ai_allowance where day < current_date - 14; delete from public.ai_tickets where created < now() - interval '1 day'$$);

-- AI providers that are resting (busy, today's free limit used, wrong key...) and the paid-answers counter, shared by
-- every copy of the AI function. Only the server reads or writes this.
create table if not exists public.ai_rest (
  k text primary key,          -- "gemini" or "gemini:gemini-2.5-flash", or "paid:2026-12-07"
  until timestamptz,
  n int not null default 0,
  why text
);
alter table public.ai_rest enable row level security;
revoke all on public.ai_rest from anon, authenticated;

create or replace function public.ai_paid_bump(lim int) returns boolean language plpgsql security definer set search_path = '' as $$
declare key text := 'paid:' || current_date; v int;
begin
  insert into public.ai_rest as r (k, n) values (key, 0) on conflict do nothing;
  update public.ai_rest as r set n = r.n + 1 where r.k = key and r.n < lim returning r.n into v;
  delete from public.ai_rest as r where r.k like 'paid:%' and r.k < 'paid:' || (current_date - 3);
  return v is not null;
end $$;
revoke all on function public.ai_paid_bump(int) from public, anon, authenticated;
grant execute on function public.ai_paid_bump(int) to service_role;
grant select, insert, update, delete on public.ai_rest to service_role;
grant select on public.ai_tickets to service_role;
