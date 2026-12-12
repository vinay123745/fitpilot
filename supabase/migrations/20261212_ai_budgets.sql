-- AI budgets: counts how much of each free AI key's allowance has been used (per minute, day and month), so the AI
-- function can stop every key a little before its limit and spread the rest across the day. Only the server reads or
-- writes this. Needs 20261207c_ai_prompts_and_ads.sql first.
create table if not exists public.ai_usage (
  k text primary key,            -- "groq:openai/gpt-oss-120b|d|2026-12-12", "mistral|mo|2026-12", "nvidia|m|2026-12-12T10:41"
  req int not null default 0,    -- requests counted
  tok bigint not null default 0, -- tokens counted (estimate first, corrected with the real number after the answer)
  updated timestamptz not null default now()
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Takes one request (and an estimate of its tokens) from every budget in items, or from none of them.
-- items: [{"k": "...", "req": 250, "tok": 200000}, ...]  (req / tok left out or 0 = no limit of that kind)
create or replace function public.ai_take(items jsonb, est int) returns boolean language plpgsql security definer set search_path = '' as $$
declare it jsonb; r public.ai_usage;
begin
  for it in select * from jsonb_array_elements(items) loop
    insert into public.ai_usage as u (k) values (it->>'k') on conflict do nothing;
    select * into r from public.ai_usage as u where u.k = it->>'k' for update;
    if coalesce((it->>'req')::int, 0) > 0 and r.req + 1 > (it->>'req')::int then return false; end if;
    if coalesce((it->>'tok')::bigint, 0) > 0 and r.tok + est > (it->>'tok')::bigint then return false; end if;
  end loop;
  update public.ai_usage as u set req = u.req + 1, tok = u.tok + est, updated = now()
    where u.k in (select x->>'k' from jsonb_array_elements(items) as x);
  if random() < 0.02 then   -- tidy up now and then: minute counters after 2 hours, the rest after 40 days
    delete from public.ai_usage as u where (u.k like '%|m|%' and u.updated < now() - interval '2 hours') or u.updated < now() - interval '40 days';
  end if;
  return true;
end $$;

-- After the answer: replaces the token estimate with what the provider really used (delta can be negative).
create or replace function public.ai_tokens(keys text[], delta int) returns void language sql security definer set search_path = '' as $$
  update public.ai_usage as u set tok = greatest(0, u.tok + delta), updated = now() where u.k = any(keys);
$$;

revoke all on function public.ai_take(jsonb, int), public.ai_tokens(text[], int) from public, anon, authenticated;
grant execute on function public.ai_take(jsonb, int), public.ai_tokens(text[], int) to service_role;
grant select, insert, update, delete on public.ai_usage to service_role;
