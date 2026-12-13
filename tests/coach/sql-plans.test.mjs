// Plan checks and strikes (20261213b_purchases_and_moderation.sql) on a throwaway Postgres (PGlite).
// Run: cd tests/coach && npm test   or   node sql-plans.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
import { PGlite } from "@electric-sql/pglite"; import fs from "fs";
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users (id uuid primary key, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated; grant usage on schema public to authenticated, service_role;
create table public.profiles (id uuid primary key, tz text);
create schema cron; create table cron.job (jobid serial, jobname text); create function cron.schedule(a text, b text, c text) returns int language sql as 'select 1'; create function cron.unschedule(a text) returns bool language sql as 'select true';
insert into auth.users values ('00000000-0000-0000-0000-000000000001', now() - interval '3 days'), ('00000000-0000-0000-0000-000000000002', now() - interval '40 days');`);
await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261207c_ai_prompts_and_ads.sql", "utf8"));
await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261213b_purchases_and_moderation.sql", "utf8"));
const NEW = "00000000-0000-0000-0000-000000000001", OLD = "00000000-0000-0000-0000-000000000002";
const as = async (uid, sql) => { await db.exec(`set role authenticated; select set_config('request.uid', '${uid}', false);`); try { return (await db.query(sql)).rows[0]; } catch (e) { return "ERR " + e.message; } finally { await db.exec("reset role"); } };
const total = async (uid, tier) => (await as(uid, `select public.my_allowance('${tier}') r`)).r.daily_total + " (" + (await as(uid, `select public.my_allowance('${tier}') r`)).r.tier + ")";
const out = [];
out.push(["switch OFF, old account says pro", await total(OLD, "pro")]);
await db.exec(`update public.fp_settings set value = jsonb_set(value, '{verify}', 'true') where key = 'purchases'`);
out.push(["switch ON, old account claims pro, no purchase", await total(OLD, "pro")]);
out.push(["switch ON, old account claims trial", await total(OLD, "trial")]);
out.push(["switch ON, new account claims trial", await total(NEW, "trial")]);
await db.exec(`insert into public.play_purchases (token, user_id, product_id, tier, state, expires_at) values ('t1', '${OLD}', 'formcheck_monthly', 'form', 'ACTIVE', now() + interval '20 days')`);
out.push(["verified Form Check, app claims free", await total(OLD, "free")]);
await db.exec(`update public.play_purchases set expires_at = now() - interval '1 hour'`);
out.push(["expired purchase", await total(OLD, "form")]);
await db.exec(`update public.play_purchases set expires_at = now() + interval '5 days', state = 'ON_HOLD'`);
out.push(["payment on hold", await total(OLD, "form")]);
const st = await as(OLD, `select public.start_prompt('pro') r`); out.push(["start_prompt as free now", st.r.ok + " ads_needed " + st.r.ads_needed]);
out.push(["phone can read purchases?", await as(OLD, "select count(*) from public.play_purchases")]);
out.push(["phone can flip the switch?", await as(OLD, "update public.fp_settings set value = '{}'")]);
out.push(["phone can call fp_tier_for?", await as(OLD, `select public.fp_tier_for('${OLD}', 'formu')`)]);
const strikes = []; for (let i = 0; i < 6; i++) { const r = (await db.query(`select public.chat_strike('${NEW}') b`)).rows[0].b; strikes.push(r ? Math.round((new Date(r) - Date.now()) / 60000) + "min" : "-"); }
out.push(["strikes 1..6 → pause", strikes.join(" ")]);

// each line: what was checked, what came out, what it should be
const want = {
  "switch OFF, old account says pro": "50 (pro)", "switch ON, old account claims pro, no purchase": "0 (free)", "switch ON, old account claims trial": "0 (free)",
  "switch ON, new account claims trial": "50 (trial)", "verified Form Check, app claims free": "100 (form)", "expired purchase": "0 (free)", "payment on hold": "0 (free)",
  "start_prompt as free now": "false ads_needed 2", "phone can read purchases?": "ERR permission denied for table play_purchases",
  "phone can flip the switch?": "ERR permission denied for table fp_settings", "phone can call fp_tier_for?": "ERR permission denied for function fp_tier_for",
  "strikes 1..6 → pause": "- - 60min 60min 60min 1440min" };
let bad = 0;
for (const [k, v] of out) { const ok = JSON.stringify(v) === JSON.stringify(want[k]); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${k}${ok ? "" : `  got ${JSON.stringify(v)} want ${JSON.stringify(want[k])}`}`); }
process.exit(bad ? 1 : 0);
