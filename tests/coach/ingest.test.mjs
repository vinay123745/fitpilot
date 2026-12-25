// The knowledge reader (kb-ingest) against fake sites: it reads only what robots.txt allows, leaves a site that refuses
// it alone, shares the pages between sources, and stores cleaned pieces with their embeddings.
// Run: cd tests/coach && npm test   or   node ingest.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path"; import * as esbuild from "esbuild";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const plugin = { name: "stub", setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: HERE + "/lib/stubdb2.mjs", external: true }));
  b.onResolve({ filter: /^jsr:/ }, () => ({ path: "x", namespace: "empty" })); b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" })); } };
await esbuild.build({ entryPoints: [ROOT + "/supabase/functions/kb-ingest/index.ts"], bundle: true, format: "esm", platform: "node", outfile: HERE + "/.build/ingest.mjs", plugins: [plugin], logLevel: "error" });
const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + String(JSON.stringify(got)).slice(0, 400)}`);
const envs = { SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_TOKEN: "admin-token-for-the-tests-0123", GEMINI_API_KEY: "g" };
let handler; globalThis.Deno = { env: { get: (k) => envs[k] }, serve: (h) => { handler = h; } };
const page = (t) => `<html><head><title>${t} | CDC</title></head><body><nav>Menu Home</nav><main><h1>${t}</h1><h2>How much</h2>` +
  Array.from({ length: 12 }, (_, i) => `<p>Adults need at least 150 minutes of moderate activity each week, and muscle strengthening on two days, sentence ${i} of ${t}.</p>`).join("") + `</main><footer>Share this page</footer></body></html>`;
const hits = {}; const T0 = Date.now();
globalThis.fetch = async (url, opt = {}) => { const u = new URL(String(url)); hits[u.host] = (hits[u.host] || 0) + 1;
  if (u.host === "generativelanguage.googleapis.com") { const n = JSON.parse(opt.body).requests.length; return new Response(JSON.stringify({ embeddings: Array.from({ length: n }, () => ({ values: Array.from({ length: 768 }, (_, i) => i === 1 ? 3 : 0) })) })); }
  if (u.pathname === "/robots.txt") return u.host === "medlineplus.gov" ? new Response("User-agent: *\nDisallow: /\n") : new Response("", { status: 404 });
  if (u.host === "ods.od.nih.gov") return new Response("Forbidden", { status: 403 });
  if (u.host === "api.nal.usda.gov") return new Response(JSON.stringify({ foods: [{ fdcId: 123, description: u.searchParams.get("query"), dataType: "SR Legacy", foodNutrients: [[1008, 116], [1003, 9], [1004, 0.4], [1005, 20]].map(([nutrientId, value]) => ({ nutrientId, value })) }] }), { headers: { "content-type": "application/json" } });
  return new Response(page(u.pathname.replace(/\W+/g, " ").trim()), { headers: { "content-type": "text/html; charset=utf-8" } });
};
const realSet = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => realSet(f, Math.min(ms, 5), ...a);   // no polite waits in the test
const { tables, state } = await import("./lib/stubdb2.mjs"); await import("./.build/ingest.mjs");
const run = (body = {}, tok = envs.ADMIN_TOKEN) => handler(new Request("http://f/kb-ingest", { method: "POST", headers: { "x-admin-token": tok }, body: JSON.stringify(body) })).then(async r => ({ status: r.status, json: await r.json() }));
let r = await run({}, "nope"); check("refuses callers without the token or cron secret", r.status === 403);
state.rpc = {};
r = await run();   // the first run sets the sources up (the real table defaults enabled to true)
tables.kb_sources.forEach(s => { if (s.enabled === undefined) s.enabled = true; });
r = await run();
const by = Object.fromEntries(r.json.ran.map(s => [s.source, s]));
check("the five sources are set up", tables.kb_sources.length === 5, tables.kb_sources.map(s => s.id));
check("a site that refuses is left alone after two pages (plus its robots.txt)", hits["ods.od.nih.gov"] === 3 && /refused our reader \(HTTP 403\)/.test(by["nih-ods"].errors[0]) && by["nih-ods"].more === false, by["nih-ods"]);
check("a refusing site still waits for its next turn (last_run set)", !!tables.kb_sources.find(s => s.id === "nih-ods").last_run);
check("robots.txt 'Disallow: /' is obeyed: nothing read from that site", by.medlineplus && by.medlineplus.read === 0 && by.medlineplus.skipped > 0 && hits["medlineplus.gov"] === 1, { m: by.medlineplus, hits: hits["medlineplus.gov"] });
check("other sources still get their share of pages", by.cdc && by.cdc.added === 4 && by.cdc.more === true, by.cdc);
check("pages are stored cleaned: no menu or footer, with headings and embeddings", tables.kb_docs.length >= 4 && tables.kb_chunks.length > 0 && !JSON.stringify(tables.kb_chunks).includes("Share this page"), { docs: tables.kb_docs.length, chunks: tables.kb_chunks.length });
check("status line saved for the admin page", /read \d+, added \d+/.test(tables.kb_sources.find(s => s.id === "cdc").last_status || ""), tables.kb_sources.find(s => s.id === "cdc").last_status);
// the embeddings quota runs out: the run stops, and the source isn't marked as read
const before = tables.kb_sources.find(s => s.id === "cdc").last_run;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt) => String(url).includes("generativelanguage") ? new Response('{"error":{"code":429,"message":"You exceeded your current quota"}}', { status: 429 }) : realFetch(url, opt);
r = await run();
check("quota reached: the run stops at that source and it carries on next run", r.json.ran.length === 1 && r.json.ran[0].more === true && /quota reached/.test(r.json.ran[0].errors.join()) && tables.kb_sources.find(s => s.id === r.json.ran[0].source).last_run === (r.json.ran[0].source === "cdc" ? before : undefined), r.json.ran);
globalThis.fetch = realFetch;
console.log(R.join("\n")); const bad = R.filter(x => x.startsWith("FAIL")).length;
console.log(bad ? `${bad} FAILED` : `all ${R.length} passed`); process.exit(bad ? 1 : 0);
