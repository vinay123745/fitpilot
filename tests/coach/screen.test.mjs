// The coach chat screen in a real browser (Playwright, phone size), with a fake Supabase server: suggested questions,
// the history bundle sent with each question, the "Checking your … history" line while the coach looks something up,
// the streamed answer, and the fallback when every AI is busy.
// Run: cd tests/coach && npm run test:screen      (installs Playwright's Chromium the first time; screenshots go to out/)
import { fileURLToPath } from "node:url"; import path from "node:path"; import fs from "node:fs"; import http from "node:http";
import { execFileSync } from "node:child_process"; import { createRequire } from "node:module";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../.."), OUT = path.join(HERE, "out");
const { chromium, devices } = createRequire(import.meta.url)("playwright");
fs.mkdirSync(OUT, { recursive: true });

// 1. the app as the phone carries it (mobile/www), served on a local port
execFileSync(process.execPath, [path.join(ROOT, "mobile", "build-www.js")], { stdio: ["ignore", "ignore", "inherit"] });   // needs mobile/node_modules (cd mobile && npm ci)
const WWW = path.join(ROOT, "mobile", "www");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const web = http.createServer((req, res) => {
  const f = path.join(WWW, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!f.startsWith(WWW) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
}).listen(0, "127.0.0.1");
await new Promise((r) => web.on("listening", r));
const APP = `http://127.0.0.1:${web.address().port}/index.html`;

const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + JSON.stringify(got).slice(0, 300)}`);
const b = await chromium.launch(); const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
// signed in (a fake session the app reads at start)
await p.addInitScript(() => localStorage.setItem("fp:app:sb", JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: 9999999999, account: { id: "u1", email: "test@example.com", name: "Test" } })));

// 2. a fake Supabase: prompt passes, and a /chat that looks up the bench history first (or says every AI is busy)
const sent = [], rpcs = []; let n = 0, mode = "lookup";
const SB = /^https:\/\/[a-z0-9]+\.supabase\.co\//;
await p.route(SB, async (r) => {
  const req = r.request(), u = new URL(req.url()), body = JSON.parse(req.postData() || "{}"), J = (o, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o) });
  const st = { tier: body.tier, daily_left: 49, daily_total: 50, credits: 0, ads_partial: 0, ads_per_prompt: 1, ads_left_today: 60 };
  if (u.pathname.endsWith("/my_allowance")) return J(st);
  if (u.pathname.endsWith("/start_prompt")) return J({ ...st, ok: true, ticket: "tk" + (++n), paid_with: "daily" });
  if (u.pathname === "/rest/v1/chat_threads" && req.method() === "GET") return J([]);
  if (u.pathname.endsWith("/ai_prefs_get")) return J({ personal: null, learn: null });
  if (/\/rpc\/(ai_prefs_set|ai_log)$/.test(u.pathname)) { rpcs.push([u.pathname.split("/").pop(), body]); return J(u.pathname.endsWith("ai_log") ? 1 : body); }
  if (u.pathname === "/functions/v1/foryou") return J({ model: { version: 3, features: [], weights: { b: 0, w: [] } }, variant: "ranker3", experiments: { ranker: true }, tips: [] });
  if (u.pathname === "/functions/v1/chat") {
    sent.push(body);
    const ev = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
    if (mode === "busy") return r.fulfill({ status: 200, contentType: "text/event-stream", body: ev("error", { code: "busy", message: "The coach is busy right now.", partial: false }) });
    const id = "22222222-2222-4222-8222-222222222222";
    return r.fulfill({ status: 200, contentType: "text/event-stream", body: ev("tool", { name: "get_lift_history", label: "Checking your bench history" })
      + ev("meta", { via: "test", model: "m", tier: "light", thread_id: id, title: body.message.slice(0, 40) })
      + ev("delta", { t: "Your best bench is **62.5 kg x 8**. " }) + ev("delta", { t: "Try a deload week." })
      + ev("sources", { items: [{ n: 1, title: "Physical activity for adults", url: "https://www.cdc.gov/physical-activity-basics/guidelines/adults.html", source: "CDC", credit: "", date: "2026-12-20" }] })
      + ev("done", { truncated: false, chars: 50, saved: true, lookups: 1, message_id: 41, variant: "rag1", personal: true, cached: false }) });
  }
  return r.fulfill({ status: 201, contentType: "application/json", body: "[]" });
});
await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => (SB.test(r.request().url()) ? r.fallback() : r.abort()));
const errs = []; p.on("pageerror", (e) => errs.push(e.message));

// 3. set up a profile (the app's first-run questions) and open the coach
await p.goto(APP); await p.waitForTimeout(2500);
await p.click("#ob-start"); await p.waitForTimeout(500);
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => /^Build muscle/.test(x.textContent.trim())).click()); await p.click("#ob-next1"); await p.waitForTimeout(600);
for (const s of ['[data-set="sex"][data-val="male"]', '[data-set="training_years"][data-val="1.5"]', '[data-set="days_per_week"][data-val="4"]', '[data-set="session_minutes"][data-val="60"]', '[data-set="equipment"][data-val="full_gym"]', '[data-set="sport"][data-val="gym"]', '[data-set="diet"][data-val="vegetarian"]']) await p.click(s);
await p.fill("#f-age", "25"); await p.fill("#f-weight_kg", "72"); await p.fill("#f-height_cm", "175"); await p.click("#ob-build");
for (let i = 0; i < 60; i++) { await p.waitForTimeout(1000); if (await p.$("[data-snav]") && !(await p.$("#ob-build"))) break; }
// setup ends on Today; the plan (and its coach tab) is under Workouts
check("setup ends on the home screen", await p.evaluate(() => !document.querySelector("[data-plantab]") && !!document.querySelector(".feed, #composer, .composer")), "");
await p.evaluate(() => (document.querySelector('[data-tab="plan"]') || document.querySelector('[data-snav="plan"]'))?.click()); await p.waitForTimeout(1200);
for (let k = 0; k < 3 && !(await p.$("#coach-text")); k++) { await p.evaluate(() => { const c = document.querySelector("[data-plantab=coach]") || [...document.querySelectorAll("button, a")].find((x) => /coach/i.test(x.textContent)); if (c) c.click(); }); await p.waitForTimeout(1200); }
check("coach screen opens", !!(await p.$("#coach-text")));

// 4. asked once: may the coach use my data?
check("consent card shows before the first question", !!(await p.$("#ai-consent")));
await p.check("#ai-consent-learn"); await p.click("#ai-consent-yes"); await p.waitForTimeout(600);
check("saying yes hides the card and is saved to the account", !(await p.$("#ai-consent")) && rpcs.some(([f, b]) => f === "ai_prefs_set" && b.personal === true && b.learn === true), rpcs);

// suggested questions
const tabs = await p.$$eval("[data-topic]", (x) => x.map((e) => e.textContent.trim()));
check("five topic tabs, For you selected", tabs.join("|") === "For you|Training|Food|Recovery|Progress" && (await p.$eval('[data-topic="you"]', (e) => e.getAttribute("aria-pressed"))) === "true", tabs);
check("For you has suggestions", (await p.$$(".suggest-q")).length >= 3);
await p.screenshot({ path: path.join(OUT, "suggestions.png") });
await p.click('[data-topic="food"]'); await p.waitForTimeout(300);
check("Food tab selected and shows food questions", (await p.$eval('[data-topic="food"]', (e) => e.getAttribute("aria-pressed"))) === "true" && (await p.$$(".suggest-q")).length === 4);

// 5. a question: the bundle goes with it, the lookup line shows, the answer streams in
await p.evaluate(() => { window.__seenTool = []; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((x) => { if (x.nodeType === 1 && x.classList.contains("coach-tool")) window.__seenTool.push(x.textContent); }))).observe(document.body, { subtree: true, childList: true }); });
const tapped = await p.$eval(".suggest-q", (e) => e.textContent.trim());
await p.click(".suggest-q");
await p.waitForFunction(() => document.querySelectorAll("[data-copy]").length > 0, null, { timeout: 30000 });
const d = sent[0] || {};
check("tapping a suggestion sends it", d.message && tapped.startsWith(d.message.slice(0, 20)), { sent: d.message, tapped });
check("history bundle sent with the question", d.data && d.data.v === 1 && /^\d{4}-\d{2}-\d{2}$/.test(d.data.today) && d.data.targets && d.data.targets.kcal > 0 && Array.isArray(d.data.days) && Array.isArray(d.data.weights), d.data);
check("today's numbers and profile sent too (after yes), as the new protocol", typeof d.context === "string" && d.context.length > 50 && d.profile && d.profile.age === 25 && d.ai_v === 2, { ctx: (d.context || "").length, profile: d.profile, v: d.ai_v });
check("'Checking your bench history' shown while looking", (await p.evaluate(() => window.__seenTool)).some((t) => /Checking your bench history/.test(t)));
const answer = await p.$eval("[data-copy]", (e) => e.closest(".reply").querySelector(".cmsg").innerHTML);
check("answer streamed in with bold numbers", /<strong>62\.5 kg x 8<\/strong>[\s\S]*deload/.test(answer), answer.slice(0, 200));
check("the cited source shows under the answer, as a link", await p.$eval(".srcs a", (a) => a.href.startsWith("https://www.cdc.gov/") && a.target === "_blank").catch(() => false));
await p.click(".srcs summary"); await p.screenshot({ path: path.join(OUT, "answer.png") });
await p.click('[data-rate="up"]'); await p.waitForTimeout(4800);
check("thumbs up is sent with the message id and group", rpcs.some(([f, b]) => f === "ai_log" && b.events.some((e) => e.kind === "answer_up" && e.item === "41" && e.variant === "rag1")), rpcs.filter(r => r[0] === "ai_log"));
check("the thumbs button shows as pressed", (await p.$eval('[data-rate="up"]', (e) => e.getAttribute("aria-pressed"))) === "true");

// 6. every AI busy: the prompt is given back and Calros's own coach answers
mode = "busy";
const before = await p.$$eval("[data-copy]", (x) => x.length);
await p.fill("#coach-text", "How much protein should I eat?"); await p.press("#coach-text", "Enter");
await p.waitForFunction((k) => document.querySelectorAll("[data-copy]").length > k, before, { timeout: 30000 }).catch(() => {});
const last = await p.$$eval(".reply", (x) => x[x.length - 1].textContent);
check("busy: Calros's own coach answers, says no prompt was used", /busy/i.test(last) && /No prompt used/i.test(last), last.slice(-200));
check("busy: the answer carries the Calros Core badge and a real protein answer", /Calros Core/.test(last) && /protein/i.test(last) && /\d+\s?g/.test(last), last.slice(0, 300));

// 6b. the chat's tools: quick chips, share and "again" on the last answer, "full AI later" on a busy answer, coach memory
check("quick chips under the box", (await p.$$(".quickchips [data-ask]")).length === 5);
check("last answer has Share and Again", !!(await p.$("[data-share-reply]")) && !!(await p.$("[data-regen]")));
const later = await p.$("[data-later]"); check("a busy answer offers to ask the full AI later", !!later, String(await p.$$eval(".reply-tools", x => x.map(y => y.textContent).join(" | "))));
if (later) { await later.click(); await p.waitForTimeout(600); }
mode = "lookup";
const before2 = await p.$$eval("[data-copy]", (x) => x.length);
await p.fill("#coach-text", "I'm vegetarian and I have knee pain on squats. What should I eat after training?"); await p.press("#coach-text", "Enter");
await p.waitForFunction((k) => document.querySelectorAll("[data-copy]").length > k, before2, { timeout: 30000 }).catch(() => {});
const ask = await p.$(".memask"); check("the coach asks to remember what you told it", !!ask && /Diet: vegetarian/.test(await ask.textContent()), ask && await ask.textContent());
if (ask) { await p.click("#mem-yes"); await p.waitForTimeout(500); }

check("the queued question shows at the top of the chat", !!(await p.$("#queue-ask")), "none");

// 6c. Settings → Coach: tone and coach memory
await p.evaluate(() => { const m = document.querySelector('[data-snav="settings"],[data-nav="settings"]'); if (m) m.click(); else { const b = document.getElementById("menu"); if (b) b.click(); } });
await p.waitForTimeout(700);
await p.evaluate(() => { const m = document.querySelector('[data-snav="settings"],[data-nav="settings"]'); if (m && !document.getElementById("coach-settings")) m.click(); });
await p.waitForTimeout(900);
const cs = await p.$("#coach-settings");
check("Settings has the Coach card with the saved memory", !!cs && /Diet: vegetarian/.test(await cs.textContent()), cs ? (await cs.textContent()).slice(0, 200) : "no card");
if (cs) { await p.click('[data-tone="strict"]'); await p.waitForTimeout(500); check("tone can be changed", (await p.getAttribute('[data-tone="strict"]', "aria-pressed")) === "true", "not pressed");
  await p.screenshot({ path: path.join(OUT, "coach-settings.png") }).catch(() => {}); }
await p.evaluate(() => { const b = document.getElementById("back"); if (b) b.click(); }); await p.waitForTimeout(800);

// 6d. no internet: Calros is online-only, so the coach says it's offline instead of answering
await p.evaluate(() => (document.querySelector('[data-tab="plan"]') || document.querySelector('[data-snav="plan"]'))?.click()); await p.waitForTimeout(1000);
for (let k = 0; k < 3 && !(await p.$("#coach-text")); k++) { await p.evaluate(() => document.querySelector("[data-plantab=coach]")?.click()); await p.waitForTimeout(1000); }
if (await p.$("#coach-text")) {
  await ctx.setOffline(true);
  const n0 = await p.$$eval(".reply", (x) => x.length);
  await p.fill("#coach-text", "How much protein should I eat?"); await p.press("#coach-text", "Enter"); await p.waitForTimeout(2500);
  const bodyText = await p.evaluate(() => document.body.innerText);
  check("offline: the coach shows the no-internet message and gives no answer", /offline|no internet/i.test(bodyText) && (await p.$$eval(".reply", (x) => x.length)) <= n0, [n0, await p.$$eval(".reply", (x) => x.length), await p.$$eval(".reply", (x) => x[x.length - 1].textContent.slice(0, 200))]);
  await ctx.setOffline(false); await p.waitForTimeout(500);
} else check("offline: reached the coach screen", false, "no coach box");
await p.evaluate(() => { const b = document.getElementById("back"); if (b) b.click(); }); await p.waitForTimeout(800);

// 7. Today: the "For you" card (what it holds depends on the time of day), tap or skip is logged for learning
await p.evaluate(() => { const b = document.getElementById("back"); if (b) b.click(); }); await p.waitForTimeout(1200);
const fy = await p.$("#foryou");
check("Today has the For you slot", !!fy);
const items = await p.$$("[data-fy-skip]");
if (items.length) {
  const kind = await items[0].getAttribute("data-fy-skip"); await (await p.$("#foryou")).screenshot({ path: path.join(OUT, "foryou.png") });
  await items[0].click(); await p.waitForTimeout(4800);
  const logged = rpcs.filter(([f]) => f === "ai_log").flatMap(([, b]) => b.events);
  check("For you: shown and skipped are logged with the situation as numbers", logged.some((e) => e.kind === "sugg_shown") && logged.some((e) => e.kind === "sugg_skip" && e.item === kind && Array.isArray(e.x) && e.x.length === 22), logged.slice(-4));
  check("a skipped suggestion goes away for today", !(await p.$(`[data-fy-skip="${kind}"]`)));
}
check("no page errors", errs.length === 0, errs);

console.log(R.join("\n")); await b.close(); web.close();
process.exit(R.some((r) => r.startsWith("FAIL")) ? 1 : 0);
