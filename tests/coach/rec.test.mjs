// The "For you" ranker (_shared/rec.ts), its nightly training (rec-train) and what the phone gets (foryou).
// Run: cd tests/coach && npm test   or   node rec.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path"; import * as esbuild from "esbuild";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const plugin = { name: "stub", setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: HERE + "/lib/stubdb2.mjs", external: true }));
  b.onResolve({ filter: /^jsr:/ }, () => ({ path: "x", namespace: "empty" })); b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" })); } };
const build = (e, o) => esbuild.build({ entryPoints: [ROOT + e], bundle: true, format: "esm", platform: "node", outfile: HERE + "/.build/" + o, plugins: [plugin], logLevel: "error" });
await Promise.all([build("/supabase/functions/_shared/rec.ts", "rec.mjs"), build("/supabase/functions/rec-train/index.ts", "rec_train.mjs"), build("/supabase/functions/foryou/index.ts", "foryou.mjs")]);
const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + String(JSON.stringify(got)).slice(0, 300)}`);
const rec = await import("./.build/rec.mjs"); const { FEATURES, KINDS, priorModel, score, train, auc, fitAndCompare } = rec;

check("auc: perfect order is 1, reversed is 0, all tied is 0.5", auc([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]) === 1 && auc([0.1, 0.2, 0.8, 0.9], [1, 1, 0, 0]) === 0 && auc([0.5, 0.5, 0.5, 0.5], [1, 0, 1, 0]) === 0.5);
check("auc: one class only gives 0.5", auc([0.3, 0.6], [1, 1]) === 0.5);
const P = priorModel();
check("starting weights cover every feature", P.w.length === FEATURES.length && FEATURES.length === KINDS.length + 10, { w: P.w.length, f: FEATURES.length });
const x = (kind, o = {}) => FEATURES.map(f => f === "kind_" + kind ? 1 : (o[f] ?? (f === "personal_rate" ? 0.5 : 0)));
check("starting weights put a big protein gap above a tiny one", score(P, x("protein_gap", { gap: 0.9 })) > score(P, x("protein_gap", { gap: 0.05 })));
check("score is always a chance between 0 and 1", [x("water", { gap: 50 }), x("sleep", { gap: -50 })].every(v => { const s = score(P, v); return s > 0 && s < 1; }));

// fake feedback: people tap water late in the day and skip steps on weekends, whatever the starting weights think
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rows = []; const t0 = Date.parse("2026-10-01");
for (let i = 0; i < 1200; i++) {
  const kind = KINDS[Math.floor(rnd() * KINDS.length)], hour = Math.floor(rnd() * 24), weekend = rnd() < 0.3 ? 1 : 0, gap = rnd();
  const v = x(kind, { hour_sin: Math.sin(2 * Math.PI * hour / 24), hour_cos: Math.cos(2 * Math.PI * hour / 24), weekend, gap, personal_rate: rnd() });
  let p = 0.15; if (kind === "water" && hour >= 15) p = 0.8; if (kind === "steps" && weekend) p = 0.02; if (kind === "steps" && !weekend) p = 0.6;
  rows.push({ x: v, y: rnd() < p ? 1 : 0, at: new Date(t0 + i * 3600e3).toISOString() });
}
const m = train(rows);
check("training learns what people actually tap (water late beats water early)", score(m, x("water", { hour_sin: Math.sin(2 * Math.PI * 18 / 24), hour_cos: Math.cos(2 * Math.PI * 18 / 24) })) > score(m, x("water", { hour_sin: Math.sin(2 * Math.PI * 7 / 24), hour_cos: Math.cos(2 * Math.PI * 7 / 24) })));
check("training learns weekends are bad for step suggestions", score(m, x("steps", { weekend: 1 })) < score(m, x("steps", { weekend: 0 })));
const res = fitAndCompare(rows, P);
check("on this feedback the new weights beat the starting ones and would go live", res.ok && res.promote && res.metrics.auc > res.metrics.live_auc && res.metrics.holdout === 240, res.metrics);
check("too little feedback: nothing changes", fitAndCompare(rows.slice(0, 50), P).ok === false);
const noise = rows.map((r, i) => ({ ...r, y: i % 2 }));
const resN = fitAndCompare(noise, res.model);
check("feedback with no pattern never replaces good weights", resN.ok && !resN.promote, resN.metrics);

// rec-train end to end, against the fake database
const envs = { SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_TOKEN: "a-long-admin-token-for-tests-123" };
const handlers = []; globalThis.Deno = { env: { get: (k) => envs[k] }, serve: (h) => handlers.push(h) };
const { tables, state } = await import("./lib/stubdb2.mjs");
await import("./.build/rec_train.mjs"); await import("./.build/foryou.mjs");
const [trainH, foryouH] = handlers;
const post = (h = {}) => trainH(new Request("http://f/rec-train", { method: "POST", headers: h })).then(async r => ({ status: r.status, json: await r.json() }));
let feedback = rows.map(r => ({ x: r.x, label: r.y, at: r.at }));
state.rpc = { rec_training_rows: async () => ({ data: feedback }), ai_cron_secret_ok: async ({ s }) => ({ data: s === "cron-secret-for-tests-0123456789abcdef" }) };
let r = await post();
check("rec-train refuses callers without the admin token or cron secret", r.status === 403, r);
tables.rec_models = [];
feedback = feedback.slice(0, 10);
r = await post({ "x-cron-secret": "cron-secret-for-tests-0123456789abcdef" });
check("first run: the starting weights go live and it waits for more feedback", r.json.result === "waiting" && tables.rec_models.length === 1 && tables.rec_models[0].status === "live", r.json);
feedback = rows.map(r => ({ x: r.x, label: r.y, at: r.at }));
r = await post({ "x-admin-token": envs.ADMIN_TOKEN });
const live = tables.rec_models.filter(m => m.status === "live");
check("with enough feedback: better weights go live, the old ones are retired", r.json.result === "promoted" && live.length === 1 && live[0].version === 2 && tables.rec_models[0].status === "retired", { r: r.json, models: tables.rec_models.map(m => [m.version, m.status]) });
feedback = noise.map(r => ({ x: r.x, label: r.y, at: r.at }));
r = await post({ "x-cron-secret": "cron-secret-for-tests-0123456789abcdef" });
check("noisy feedback: the live weights stay, the new ones are kept as rejected", r.json.result === "kept" && tables.rec_models.filter(m => m.status === "live")[0].version === 2 && tables.rec_models.at(-1).status === "rejected", r.json);
feedback = [{ x: [1, 2], label: 1, at: "2026-12-01" }];
r = await post({ "x-cron-secret": "cron-secret-for-tests-0123456789abcdef" });
check("rows with the wrong number of features are ignored", r.json.result === "waiting", r.json);

// foryou
const get = (jwt) => foryouH(new Request("http://f/foryou", { headers: { authorization: "Bearer " + jwt } })).then(async r => ({ status: r.status, json: await r.json(), cache: r.headers.get("cache-control") }));
state.rpc.kb_tips = async () => ({ data: [{ topic: "sleep", title: "Sleep", url: "https://www.cdc.gov/sleep", source: "CDC", summary: "Adults need 7 or more hours.", fetched: "2026-12-20" }] });
r = await get("nope"); check("foryou needs a signed-in person", r.status === 401);
tables.fp_settings = [{ key: "experiments", value: { ranker: 100, foryou: 100 } }];
r = await get("good");
check("foryou gives the live model, groups and tips", r.json.model.version === 2 && r.json.variant === "ranker2" && r.json.experiments.ranker === true && r.json.tips.length === 1 && /private/.test(r.cache), r.json);
tables.fp_settings = [{ key: "experiments", value: { ranker: 0, foryou: 0 } }];
r = await get("good");
check("control group: starting weights (version 0) and no tips", r.json.model.version === 0 && r.json.variant === "ranker0" && r.json.tips.length === 0 && r.json.model.weights.w.length === FEATURES.length, r.json);

// the phone ranks with its own copy of the feature list and starting weights: it must match the server's
const html = (await import("node:fs")).readFileSync(ROOT + "/web/index.html", "utf8");
const seg = html.slice(html.indexOf("// rec-begin"), html.indexOf("// rec-end"));
const app = new Function(seg + "; return { REC_FEATURES, REC_KINDS, recPrior, recScore };")();
check("the app's feature list is the server's", app.REC_FEATURES.join() === FEATURES.join() && app.REC_KINDS.join() === KINDS.join(), app.REC_FEATURES);
check("the app's starting weights are the server's", JSON.stringify(app.recPrior()) === JSON.stringify(priorModel()));
check("the app scores like the server", Math.abs(app.recScore(m, rows[5].x) - score(m, rows[5].x)) < 1e-12);
console.log(R.join("\n")); const bad = R.filter(x => x.startsWith("FAIL")).length;
console.log(bad ? `${bad} FAILED` : `all ${R.length} passed`); process.exit(bad ? 1 : 0);
