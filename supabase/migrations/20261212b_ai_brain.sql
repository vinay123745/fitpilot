-- Calros's brain: the app learns foods from the AI's own answers, so it can answer them itself next time.
--
-- How it learns: after the AI works out a meal ("2 aloo paratha and curd"), the AI function stores what one unit of
-- each food came to (per piece / bowl / cup, or per 100 g). Each person counts once per food, and a food is only
-- handed out to phones once 3 or more different people have logged it, so one person can't teach it something wrong.
-- Answers that don't add up (calories far from 4 x protein + 4 x carbs + 9 x fat) or that are far off what everyone
-- else logged are thrown away. No personal data is kept: only food names, units and nutrition values, plus a
-- one-way link from person to food so they're counted once.
--
-- Phones download the learned foods once a day (brain_pack) and log meals made of them without the AI and without
-- using a prompt.

create table if not exists public.brain_foods (
  k text primary key,                     -- food key | unit ("aloo paratha|piece", "curd|bowl", "paneer|g")
  name text not null,
  unit text not null default '',          -- '' = one serving, g = per 100 g or ml
  type text,
  n int not null default 0,               -- answers counted
  users int not null default 0,           -- different people
  kcal double precision not null default 0,   -- sums over n answers, per one unit
  p double precision not null default 0,
  c double precision not null default 0,
  f double precision not null default 0,
  last timestamptz not null default now()
);
create table if not exists public.brain_votes (
  k text not null references public.brain_foods(k) on delete cascade,
  uid uuid not null references auth.users (id) on delete cascade,   -- removed with the account
  at timestamptz not null default now(),
  primary key (k, uid)
);
alter table public.brain_foods enable row level security;
alter table public.brain_votes enable row level security;
revoke all on public.brain_foods, public.brain_votes from anon, authenticated;

-- learn: called only by the AI function (service role) with the foods of one AI answer
create or replace function public.brain_learn(items jsonb, who uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; key text; nm text; un text; ty text; kc double precision; pp double precision; cc double precision; ff double precision;
  cur public.brain_foods%rowtype; learned int := 0; est double precision;
begin
  if items is null or jsonb_typeof(items) <> 'array' or who is null then return 0; end if;
  for it in select * from jsonb_array_elements(items) limit 12 loop
    begin
      key := lower(coalesce(it->>'k', ''));
      un := coalesce(it->>'u', '');
      nm := left(coalesce(it->>'name', ''), 80);
      ty := nullif(left(coalesce(it->>'type', ''), 20), '');
      kc := (it->>'kcal')::double precision; pp := coalesce((it->>'p')::double precision, 0);
      cc := coalesce((it->>'c')::double precision, 0); ff := coalesce((it->>'f')::double precision, 0);
    exception when others then continue;
    end;
    -- the shape of a sensible answer
    if key !~ '^[a-z][a-z ]{1,58}[a-z]$' or un not in ('', 'g', 'piece', 'cup', 'bowl', 'plate', 'glass', 'scoop', 'slice', 'tbsp', 'tsp', 'serving') or nm = '' then continue; end if;
    if kc is null or kc <= 0 or kc > (case when un = 'g' then 900 else 3000 end) or pp < 0 or cc < 0 or ff < 0 then continue; end if;
    est := 4 * pp + 4 * cc + 9 * ff;
    if abs(est - kc) > greatest(25, 0.4 * kc) then continue; end if;
    key := key || '|' || un;
    select * into cur from public.brain_foods where k = key for update;
    if found then
      -- far off what everyone else logged: skip it
      if cur.n >= 5 and abs(kc - cur.kcal / cur.n) > 0.5 * (cur.kcal / cur.n) then continue; end if;
      if exists (select 1 from public.brain_votes where k = key and uid = who) then continue; end if;
      update public.brain_foods set n = n + 1, users = users + 1, kcal = kcal + kc, p = p + pp, c = c + cc, f = f + ff, last = now(),
        type = coalesce(type, ty) where k = key;
    else
      insert into public.brain_foods (k, name, unit, type, n, users, kcal, p, c, f) values (key, nm, un, ty, 1, 1, kc, pp, cc, ff);
    end if;
    insert into public.brain_votes (k, uid) values (key, who) on conflict do nothing;
    learned := learned + 1;
  end loop;
  return learned;
end $$;
revoke all on function public.brain_learn(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.brain_learn(jsonb, uuid) to service_role;

-- what phones download: foods at least 3 different people logged, as {"key|unit": [name, type, kcal, p, c, f, people]}
create or replace function public.brain_pack() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(name, type, round((kcal / n)::numeric, 1), round((p / n)::numeric, 1),
    round((c / n)::numeric, 1), round((f / n)::numeric, 1), users)), '{}'::jsonb)
  from (select * from public.brain_foods where users >= 3 order by users desc, last desc limit 5000) b
$$;
revoke all on function public.brain_pack() from public, anon;
grant execute on function public.brain_pack() to authenticated, service_role;

-- forget foods nobody has logged for a year, every Sunday at 04:20 UTC
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'calros-brain-cleanup';
    perform cron.schedule('calros-brain-cleanup', '20 4 * * 0', $c$delete from public.brain_foods where last < now() - interval '365 days'$c$);
  end if;
end $$;
