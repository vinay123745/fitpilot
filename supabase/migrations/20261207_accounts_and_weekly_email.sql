-- FitPilot phone app: email accounts (Supabase Auth), the weekly summary email setting, each day's totals for that email,
-- deleting your own account (Google Play requires it), and the Monday email sent through Resend.
-- Nothing here holds a secret: the Resend API key goes into Supabase Vault by hand (see supabase/README.md).

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- one row per person: their email settings
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  weekly_email boolean not null default true,
  tz text check (tz is null or length(tz) <= 64),
  last_weekly_at timestamptz,
  created_at timestamptz not null default now()
);

-- one row per person per day: only the day's totals, nothing about what was eaten
create table if not exists public.daily_stats (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null check (day > current_date - 60 and day <= current_date + 1),
  kcal int check (kcal between 0 and 30000),
  protein int check (protein between 0 and 2000),
  burned int check (burned between 0 and 20000),
  workouts int check (workouts between 0 and 20),
  weight_kg numeric(5,1) check (weight_kg is null or weight_kg between 20 and 400),
  kcal_target int check (kcal_target is null or kcal_target between 500 and 10000),
  protein_target int check (protein_target is null or protein_target between 0 and 1000),
  logged boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.profiles enable row level security;
alter table public.daily_stats enable row level security;

-- each signed-in person sees and changes only their own rows; nobody else's, and nothing at all when signed out
drop policy if exists "own profile read" on public.profiles;
drop policy if exists "own profile write" on public.profiles;
drop policy if exists "own profile update" on public.profiles;
create policy "own profile read" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "own profile write" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "own profile update" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "own stats read" on public.daily_stats;
drop policy if exists "own stats write" on public.daily_stats;
drop policy if exists "own stats update" on public.daily_stats;
create policy "own stats read" on public.daily_stats for select to authenticated using ((select auth.uid()) = user_id);
create policy "own stats write" on public.daily_stats for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own stats update" on public.daily_stats for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.profiles, public.daily_stats from anon;
revoke all on public.profiles, public.daily_stats from authenticated;
grant select, insert, update on public.daily_stats to authenticated;
-- the app may only set the email switch and the time zone; when the last email went out is the server's to record
grant select on public.profiles to authenticated;
grant insert (id, weekly_email, tz), update (weekly_email, tz) on public.profiles to authenticated;

-- a profile row is made with every new account (weekly email on)
create or replace function public.fp_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists fp_on_new_user on auth.users;
create trigger fp_on_new_user after insert on auth.users for each row execute function public.fp_new_user();

-- delete my account: removes the login and, through the foreign keys, the profile and every day's totals
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- the Monday email: last 7 days for everyone who has it on and logged something; sent through Resend
create or replace function public.fp_esc(t text) returns text language sql immutable set search_path = '' as
$$ select replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') $$;

create or replace function public.send_weekly_summaries() returns int
language plpgsql security definer set search_path = '' as $$
declare
  key text; sent int := 0; r record; html text; subj text; wchange text; batch jsonb := '[]'::jsonb;
begin
  select decrypted_secret into key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if key is null then raise notice 'FitPilot: resend_api_key is not in Vault, no weekly emails sent'; return 0; end if;
  for r in
    select u.id, u.email, coalesce(nullif(u.raw_user_meta_data ->> 'name', ''), 'there') as name,
           count(*) filter (where s.logged) as days_logged,
           round(avg(s.kcal) filter (where s.logged)) as avg_kcal, max(s.kcal_target) as kcal_target,
           round(avg(s.protein) filter (where s.logged)) as avg_protein, max(s.protein_target) as protein_target,
           coalesce(sum(s.workouts), 0) as workouts, coalesce(sum(s.burned), 0) as burned,
           (array_agg(s.weight_kg order by s.day) filter (where s.weight_kg is not null))[1] as w_first,
           (array_agg(s.weight_kg order by s.day desc) filter (where s.weight_kg is not null))[1] as w_last
    from auth.users u
    join public.profiles p on p.id = u.id and p.weekly_email
    join public.daily_stats s on s.user_id = u.id and s.day between current_date - 7 and current_date - 1
    where u.email_confirmed_at is not null and (p.last_weekly_at is null or p.last_weekly_at < now() - interval '6 days')
    group by u.id, u.email, u.raw_user_meta_data
  loop
    wchange := case when r.w_first is null then 'No weigh-ins this week'
                    when r.w_last = r.w_first then r.w_last || ' kg (no change)'
                    else r.w_last || ' kg (' || case when r.w_last > r.w_first then '+' else '' end || (r.w_last - r.w_first) || ' kg)' end;
    subj := 'Your FitPilot week: ' || r.days_logged || ' days logged, ' || r.workouts || ' workout' || case when r.workouts = 1 then '' else 's' end;
    html := '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#10201a">'
      || '<h2 style="color:#0F3B2C;margin:0 0 4px">Hi ' || public.fp_esc(r.name) || ', here''s your week</h2>'
      || '<p style="color:#4a5a54;margin:0 0 18px">' || to_char(current_date - 7, 'DD Mon') || ' to ' || to_char(current_date - 1, 'DD Mon') || '</p>'
      || '<table style="width:100%;border-collapse:collapse;font-size:15px">'
      || '<tr><td style="padding:10px 0;border-bottom:1px solid #e4ece8">Days with food logged</td><td style="text-align:right;font-weight:bold">' || r.days_logged || ' of 7</td></tr>'
      || '<tr><td style="padding:10px 0;border-bottom:1px solid #e4ece8">Average calories</td><td style="text-align:right;font-weight:bold">' || coalesce(r.avg_kcal::text, '–') || coalesce(' / ' || r.kcal_target || ' kcal', ' kcal') || '</td></tr>'
      || '<tr><td style="padding:10px 0;border-bottom:1px solid #e4ece8">Average protein</td><td style="text-align:right;font-weight:bold">' || coalesce(r.avg_protein::text, '–') || coalesce(' / ' || r.protein_target || ' g', ' g') || '</td></tr>'
      || '<tr><td style="padding:10px 0;border-bottom:1px solid #e4ece8">Workouts done</td><td style="text-align:right;font-weight:bold">' || r.workouts || '</td></tr>'
      || '<tr><td style="padding:10px 0;border-bottom:1px solid #e4ece8">Exercise burned</td><td style="text-align:right;font-weight:bold">' || r.burned || ' kcal</td></tr>'
      || '<tr><td style="padding:10px 0">Weight</td><td style="text-align:right;font-weight:bold">' || wchange || '</td></tr></table>'
      || '<p style="margin:22px 0 0">Open FitPilot to see this week''s plan.</p>'
      || '<p style="color:#8a9893;font-size:12px;margin-top:28px">You get this because weekly summaries are on for your FitPilot account. Turn them off in FitPilot › Settings › Account. General fitness guidance, not medical advice.</p></div>';
    batch := batch || jsonb_build_array(jsonb_build_object('from', 'FitPilot <hello@fitpilotcoach.com>', 'to', jsonb_build_array(r.email), 'subject', subj, 'html', html));
    update public.profiles set last_weekly_at = now() where id = r.id;
    sent := sent + 1;
    if jsonb_array_length(batch) = 100 then   -- Resend takes up to 100 emails in one request
      perform net.http_post(url := 'https://api.resend.com/emails/batch', headers := jsonb_build_object('Authorization', 'Bearer ' || key, 'Content-Type', 'application/json'), body := batch, timeout_milliseconds := 20000);
      batch := '[]'::jsonb;
    end if;
  end loop;
  if jsonb_array_length(batch) > 0 then
    perform net.http_post(url := 'https://api.resend.com/emails/batch', headers := jsonb_build_object('Authorization', 'Bearer ' || key, 'Content-Type', 'application/json'), body := batch, timeout_milliseconds := 20000);
  end if;
  delete from public.daily_stats where day < current_date - 56;   -- only recent totals are kept
  return sent;
end $$;
revoke all on function public.send_weekly_summaries() from public, anon, authenticated;
revoke all on function public.fp_new_user() from public, anon, authenticated;

-- every Monday at 03:30 UTC (9:00 in India)
select cron.unschedule('fitpilot-weekly-summary') where exists (select 1 from cron.job where jobname = 'fitpilot-weekly-summary');
select cron.schedule('fitpilot-weekly-summary', '30 3 * * 1', 'select public.send_weekly_summaries()');
