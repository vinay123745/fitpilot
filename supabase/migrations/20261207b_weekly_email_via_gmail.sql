-- Weekly summary emails go out through Gmail (SMTP, port 465) from the Edge Function "weekly-summary".
-- The database builds the emails; pg_cron calls the function every Monday with a random secret kept in Vault.
create extension if not exists pgcrypto with schema extensions;

drop function if exists public.send_weekly_summaries();

-- the emails that are due: built here, marked as sent, handed to the function (only the server can call this)
create or replace function public.weekly_summary_batch(max_n int default 400)
returns table (email text, subject text, html text)
language plpgsql security definer set search_path = '' as $$
declare r record; wchange text;
begin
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
    limit greatest(1, least(max_n, 450))
  loop
    wchange := case when r.w_first is null then 'No weigh-ins this week'
                    when r.w_last = r.w_first then r.w_last || ' kg (no change)'
                    else r.w_last || ' kg (' || case when r.w_last > r.w_first then '+' else '' end || (r.w_last - r.w_first) || ' kg)' end;
    email := r.email;
    subject := 'Your FitPilot week: ' || r.days_logged || ' days logged, ' || r.workouts || ' workout' || case when r.workouts = 1 then '' else 's' end;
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
    update public.profiles set last_weekly_at = now() where id = r.id;
    return next;
  end loop;
  delete from public.daily_stats where day < current_date - 56;
end $$;

-- a send that failed goes back in the queue for the next run
create or replace function public.weekly_summary_failed(addr text) returns void
language sql security definer set search_path = '' as
$$ update public.profiles p set last_weekly_at = null from auth.users u where u.id = p.id and u.email = addr $$;

-- the function proves the call came from this database's own Monday job
create or replace function public.weekly_cron_secret_ok(s text) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from vault.decrypted_secrets where name = 'weekly_cron_secret' and decrypted_secret = s and length(s) >= 32) $$;

revoke all on function public.weekly_summary_batch(int), public.weekly_summary_failed(text), public.weekly_cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.weekly_summary_batch(int), public.weekly_summary_failed(text), public.weekly_cron_secret_ok(text) to service_role;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'weekly_cron_secret', 'FitPilot: Monday job → weekly-summary function')
where not exists (select 1 from vault.secrets where name = 'weekly_cron_secret');

-- every Monday at 03:30 UTC (9:00 in India): call the function, which sends through Gmail
create or replace function public.weekly_summary_kick() returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://lymvxofheywgxrtdqmzu.supabase.co/functions/v1/weekly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'weekly_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000) $$;
revoke all on function public.weekly_summary_kick() from public, anon, authenticated;

select cron.unschedule('fitpilot-weekly-summary') where exists (select 1 from cron.job where jobname = 'fitpilot-weekly-summary');
select cron.schedule('fitpilot-weekly-summary', '30 3 * * 1', 'select public.weekly_summary_kick()');
