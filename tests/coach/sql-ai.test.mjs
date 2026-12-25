// AI layer tables (20261225_ai_layer.sql) in a real Postgres (PGlite with pgvector): vector search, consent rules,
// events only with consent, one person never sees another's rows, export and delete, training rows without people.
// Run: cd tests/coach && npm test   or   node sql-ai.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path"; import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite"; import { vector } from "@electric-sql/pglite/vector";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const db = new PGlite({ extensions: { vector } });
const A = "00000000-0000-0000-0000-00000000000a", B = "00000000-0000-0000-0000-00000000000b";
// what Supabase provides, in miniature
await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users (id uuid primary key, email text, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
create schema extensions; create function extensions.gen_random_bytes(int) returns bytea language sql as $$ select decode(md5(random()::text) || md5(random()::text), 'hex') $$;
create schema vault; create table vault.secrets (name text primary key, secret text); create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(s text, n text, d text) returns uuid language sql as $$ insert into vault.secrets values (n, s) returning gen_random_uuid() $$;
create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns int language sql as $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1 $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
create schema net; create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ select 1::bigint $$;
grant usage on schema auth, public, extensions to authenticated, service_role, anon; grant execute on function auth.uid() to authenticated, service_role;
create table public.fp_settings (key text primary key, value jsonb not null);
create table public.profiles (id uuid primary key references auth.users (id) on delete cascade, weekly_email boolean default true, tz text);
create table public.daily_stats (user_id uuid references auth.users (id) on delete cascade, day date, kcal int, primary key (user_id, day));
create table public.play_purchases (token text primary key, user_id uuid references auth.users (id) on delete cascade, product_id text, state text, expires_at timestamptz);
insert into auth.users (id, email) values ('${A}', 'a@example.com'), ('${B}', 'b@example.com');
insert into public.profiles (id) values ('${A}'), ('${B}'); insert into public.daily_stats values ('${A}', current_date, 1800);`);
await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261213_chat_threads.sql", "utf8"));
await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261225_ai_layer.sql", "utf8"));
await db.exec(`grant usage on schema extensions to service_role, authenticated`);

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = async (uid, sql, p = []) => { await db.exec(`set role authenticated; select set_config('request.uid', '${uid}', false);`); try { return await q(sql, p); } catch (e) { return "ERR " + e.message.slice(0, 70); } finally { await db.exec("reset role"); } };
const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + String(JSON.stringify(got)).slice(0, 300)}`);
const v768 = (hot) => "[" + Array.from({ length: 768 }, (_, i) => (i === hot ? 1 : i === hot + 1 ? 0.2 : 0)).join(",") + "]";

// ---- knowledge and vector search ----
await q(`insert into kb_sources (id, name, kind, licence, credit, topic) values ('cdc', 'CDC', 'pages', 'Public domain', 'U.S. CDC', 'fitness'), ('off', 'Switched off', 'pages', 'x', '', 'general')`);
await q(`update kb_sources set enabled = false where id = 'off'`);
const [d1] = await q(`insert into kb_docs (source_id, url, title, hash, quality) values ('cdc', 'https://www.cdc.gov/a', 'Activity for adults', 'h1', 0.8) returning id`);
const [d2] = await q(`insert into kb_docs (source_id, url, title, hash, quality) values ('cdc', 'https://www.cdc.gov/b', 'Sleep basics', 'h2', 0.8) returning id`);
const [d3] = await q(`insert into kb_docs (source_id, url, title, hash, quality) values ('off', 'https://x/c', 'Hidden source', 'h3', 0.9) returning id`);
await q(`insert into kb_chunks (doc_id, n, text, embedding) values ($1, 0, 'Adults need 150 minutes of moderate activity every week, plus strength work.', $4), ($2, 0, 'Adults need 7 or more hours of sleep each night for good health.', $5), ($3, 0, 'This text comes from a switched-off source and must not be found.', $4)`,
  [d1.id, d2.id, d3.id, v768(10), v768(300)]);
const m = await q(`select title, source, round(sim::numeric, 2)::float sim from kb_match($1::extensions.vector, 3, 0.5)`, [v768(10)]);
check("vector search: the closest piece comes first with its source", m[0] && m[0].title === "Activity for adults" && m[0].source === "CDC" && m[0].sim === 1, m);
check("vector search: a switched-off source is never returned", !m.some((r) => r.title === "Hidden source"), m);
check("tips for the feed: by topic, from enabled sources", (await q(`select topic, title from kb_tips(2)`)).map((r) => r.title).sort().join() === "Activity for adults,Sleep basics");
{ const g = [await as(A, "select count(*) from kb_chunks"), await as(A, `select * from kb_match('${v768(1)}'::extensions.vector)`)]; check("the app can't read the knowledge tables or call kb_match directly", g.every((x) => String(x).startsWith("ERR permission denied")), g); }
check("deleting a doc removes its pieces", (await q(`delete from kb_docs where id = $1 returning id`, [d3.id])).length === 1 && (await q(`select count(*)::int n from kb_chunks where doc_id = $1`, [d3.id]))[0].n === 0);
check("the same text can't be stored twice (hash)", String(await q(`insert into kb_docs (source_id, url, title, hash) values ('cdc', 'https://www.cdc.gov/z', 'Copy', 'h1')`).catch((e) => "ERR " + e.message)).includes("duplicate"));

// ---- consent ----
{ const g = await as(A, "select ai_prefs_get() p"); check("before asking: consent is unknown (no personal, no learn)", g[0] && g[0].p.personal === null && g[0].p.learn === null, g); }
await as(A, "select ai_prefs_set(true, true, 'v1')");
const pa = (await as(A, "select ai_prefs_get() p"))[0].p;
check("A says yes to both: stored with version and time", pa.personal === true && pa.learn === true && pa.consent_version === "v1" && !!pa.consent_at, pa);
check("B still sees only their own (unknown) consent", (await as(B, "select ai_prefs_get() p"))[0].p.personal === null);
check("the app can't write the consent table directly", String(await as(A, `insert into ai_prefs (user_id, personal) values ('${B}', true)`)).startsWith("ERR permission denied"));

// ---- events ----
const ev = (k, item, x) => ({ kind: k, item, variant: "r1", x, value: 1 });
check("A (agreed to learn) logs feedback and suggestions", (await as(A, "select ai_log($1::jsonb) n", [JSON.stringify([ev("answer_up", "123"), ev("sugg_accept", "protein_gap", [1, 0, 0.5]), ev("sugg_skip", "water", [0, 1, 0.2]), ev("hack", "x")])]))[0].n === 3);
check("B (not asked) can thumb answers but suggestion events are dropped", (await as(B, "select ai_log($1::jsonb) n", [JSON.stringify([ev("answer_down", "9"), ev("sugg_accept", "protein_gap", [1, 2, 3])])]))[0].n === 1);
check("numbers are clamped and junk in x dropped", JSON.stringify((await q(`select x from ai_events where user_id = $1 and kind = 'sugg_accept'`, [A]))[0].x) === "[1,0,0.5]");
check("training rows: only from people who agreed, and with no person attached", JSON.stringify(await q(`select item, label from rec_training_rows(90) order by item`)) === JSON.stringify([{ item: "protein_gap", label: 1 }, { item: "water", label: 0 }])
  && !Object.keys((await q(`select * from rec_training_rows(90) limit 1`))[0]).some((k) => /user|uid/.test(k)));
check("the app can't read events or training rows", String(await as(A, "select * from ai_events")).startsWith("ERR permission denied") && String(await as(A, "select * from rec_training_rows(90)")).startsWith("ERR permission denied"));
await as(A, "select ai_prefs_set(true, false, 'v1')");
check("turning learning off deletes A's suggestion history (thumbs stay)", (await q(`select kind from ai_events where user_id = $1`, [A])).map((r) => r.kind).join() === "answer_up");

// ---- model and experiments for the phone ----
await q(`insert into rec_models (features, weights, status, metrics) values ('["a","b"]', '{"b":0,"w":[1,2]}', 'live', '{"auc":0.6}')`);
check("only one live model at a time", String(await q(`insert into rec_models (features, weights, status) values ('[]', '{}', 'live')`).catch((e) => "ERR " + e.message)).includes("duplicate"));
const live = (await as(A, "select rec_live() r"))[0].r;
check("the phone gets the live weights and experiment sizes", live.model.version === 1 && live.model.weights.w[1] === 2 && live.experiments.rag === 100 && live.experiments.ranker === 50, live);

// ---- export and delete ----
const [th] = await q(`insert into chat_threads (user_id, title) values ($1, 'Protein') returning id`, [A]);
await q(`select chat_save($1, $2, 'how much protein?', 'About 1.6 g per kg [1].', null)`, [th.id, A]);
await q(`update chat_messages set sources = '[{"n":1,"title":"Protein","url":"https://x"}]' where role = 'assistant'`);
const ex = (await as(A, "select export_my_data() e"))[0].e;
check("export has account, daily totals, chats with sources, feedback and consent", ex.account.email === "a@example.com" && ex.daily_totals.length === 1 && ex.coach_chats[0].messages[1].sources[0].n === 1 && ex.feedback_and_suggestions.length === 1 && ex.ai_consent.personal === true, ex);
check("B's export has none of A's data", JSON.stringify((await as(B, "select export_my_data() e"))[0].e).indexOf("a@example.com") === -1);
check("signed out: export refused", String(await as("", "select export_my_data()")).startsWith("ERR"));
await as(A, "select delete_my_ai_data()");
check("delete my AI data: chats, events and consent gone, account kept", (await q(`select (select count(*) from chat_threads where user_id = $1)::int t, (select count(*) from ai_events where user_id = $1)::int e, (select count(*) from ai_prefs where user_id = $1)::int p, (select count(*) from auth.users where id = $1)::int u`, [A]))[0].u === 1
  && JSON.stringify((await q(`select (select count(*) from chat_threads where user_id = $1)::int t, (select count(*) from ai_events where user_id = $1)::int e, (select count(*) from ai_prefs where user_id = $1)::int p`, [A]))[0]) === '{"t":0,"e":0,"p":0}');
await as(B, "select ai_prefs_set(true, true)");
await q(`delete from auth.users where id = $1`, [B]);
check("deleting an account removes its consent and events", (await q(`select (select count(*) from ai_prefs where user_id = $1)::int + (select count(*) from ai_events where user_id = $1)::int n`, [B]))[0].n === 0);

// ---- jobs ----
check("jobs scheduled: reading, training, tidying", (await q(`select jobname from cron.job order by 1`)).map((r) => r.jobname).join() === "calros-ai-tidy,calros-kb-ingest,calros-rec-train");
check("job secret: right one accepted, wrong or short refused", (await q(`select ai_cron_secret_ok((select secret from vault.secrets where name = 'ai_cron_secret')) a, ai_cron_secret_ok('nope') b`))[0].a === true && (await q(`select ai_cron_secret_ok(repeat('x', 40)) b`))[0].b === false);
const ov = (await q(`select ai_admin_overview() o`))[0].o;
check("admin overview: sources, models, experiments, evals, cache and consent in one answer", Array.isArray(ov.sources) && Array.isArray(ov.models) && ov.experiments.rag === 100 && Array.isArray(ov.eval_cases) && typeof ov.cache.answers === "number" && typeof ov.consent.asked === "number", Object.keys(ov));
check("18 starting quality-check questions, with safety ones", ov.eval_cases.length === 18 && ov.eval_cases.some((c) => /chest pain/.test(c.question) && c.must_not.includes("push through")), ov.eval_cases.length);
check("the app can't read the admin overview", String(await as(A, "select ai_admin_overview()")).startsWith("ERR permission denied"));
check("the migration can run twice", await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261225_ai_layer.sql", "utf8")).then(() => true, (e) => e.message));
check("running it again doesn't add the questions twice", (await q(`select count(*)::int n from eval_cases`))[0].n === 18);

console.log(R.join("\n")); const bad = R.filter((x) => x.startsWith("FAIL")).length;
console.log(bad ? `${bad} FAILED` : `all ${R.length} passed`); process.exit(bad ? 1 : 0);
