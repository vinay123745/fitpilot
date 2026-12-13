// Chat tables (20261213_chat_threads.sql): privacy rules, the 200-chat cap, delete all, account deletion.
// Run: cd tests/coach && npm test   or   node sql-chats.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
import { PGlite } from "@electric-sql/pglite"; import fs from "fs";
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role; grant usage on schema public to authenticated, service_role;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');`);
await db.exec(fs.readFileSync(ROOT + "/supabase/migrations/20261213_chat_threads.sql", "utf8"));
const A = "00000000-0000-0000-0000-000000000001", B = "00000000-0000-0000-0000-000000000002";
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const out = [];
// server creates a thread and saves a pair
const [t] = await q(`insert into chat_threads (user_id, title) values ($1, 'Protein') returning id`, [A]);
await q(`insert into chat_threads (user_id, title) values ($1, 'B chat')`, [B]);
out.push(["save", (await q(`select chat_save($1, $2, 'how much protein?', 'about 130 g', null) as r`, [t.id, A]))[0].r]);
try { await q(`select chat_save($1, $2, 'x', 'y', null)`, [t.id, B]); out.push(["B saves into A's chat", "ALLOWED (bad)"]); } catch (e) { out.push(["B saves into A's chat", "refused"]); }
// as person A
const as = async (uid, sql, p = []) => { await db.exec(`set role authenticated; select set_config('request.uid', '${uid}', false);`); try { return await q(sql, p); } catch (e) { return "ERR " + e.message.slice(0, 60); } finally { await db.exec("reset role"); } };
out.push(["A sees own threads", (await as(A, "select title from chat_threads")).map(r => r.title)]);
out.push(["B sees", (await as(B, "select title from chat_threads")).map(r => r.title)]);
out.push(["B reads A's messages", (await as(B, "select count(*)::int n from chat_messages"))[0].n]);
out.push(["A renames", await as(A, "update chat_threads set title = 'Protein needs' where id = $1 returning title", [t.id])]);
out.push(["A changes summary", await as(A, "update chat_threads set summary = 'hack' where id = $1", [t.id])]);
out.push(["A inserts a fake answer", await as(A, "insert into chat_messages (thread_id, user_id, role, content) values ($1, $2, 'assistant', 'fake')", [t.id, A])]);
out.push(["B deletes A's chat", await as(B, "delete from chat_threads where id = $1 returning id", [t.id])]);
out.push(["A delete all", await as(A, "select delete_my_chats() n")]);
out.push(["messages left for A", (await q("select count(*)::int n from chat_messages where user_id = $1", [A]))[0].n]);
// 200-chat cap
for (let i = 0; i < 205; i++) { const [x] = await q(`insert into chat_threads (user_id, title, updated_at) values ($1, $2, now() - ($3 || ' minutes')::interval) returning id`, [A, "c" + i, String(300 - i)]); if (i === 204) await q(`select chat_save($1, $2, 'q', 'a', 'Stopped')`, [x.id, A]); }
out.push(["threads kept", (await q("select count(*)::int n from chat_threads where user_id = $1", [A]))[0].n]);
await q(`delete from auth.users where id = $1`, [B]);
out.push(["after B's account deleted", (await q("select count(*)::int n from chat_threads where user_id = $1", [B]))[0].n]);

// each line: what was checked, what came out, what it should be
const want = {
  "save": { a: 2, q: 1 }, "B saves into A's chat": "refused", "A sees own threads": ["Protein"], "B sees": ["B chat"], "B reads A's messages": 0,
  "A renames": [{ title: "Protein needs" }], "A changes summary": "ERR permission denied for table chat_threads",
  "A inserts a fake answer": "ERR permission denied for table chat_messages", "B deletes A's chat": [], "A delete all": [{ n: 1 }],
  "messages left for A": 0, "threads kept": 200, "after B's account deleted": 0 };
let bad = 0;
for (const [k, v] of out) { const ok = JSON.stringify(v) === JSON.stringify(want[k]); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${k}${ok ? "" : `  got ${JSON.stringify(v)} want ${JSON.stringify(want[k])}`}`); }
process.exit(bad ? 1 : 0);
