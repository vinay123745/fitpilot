// Step counting in a real browser (Playwright, phone size), with a fake phone step sensor standing in for the Android
// plugin (StepCounterPlugin.java): the offer card, turning it on, each day's total landing in that day's log, steps you
// type yourself winning over the phone's, the tracker switch, and turning it off.
// Run: cd tests/coach && node steps.test.mjs      (after npm run test:screen has installed Playwright once)
import { fileURLToPath } from "node:url"; import path from "node:path"; import fs from "node:fs"; import http from "node:http";
import { execFileSync } from "node:child_process"; import { createRequire } from "node:module";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../.."), OUT = path.join(HERE, "out");
const { chromium, devices } = createRequire(import.meta.url)("playwright");
fs.mkdirSync(OUT, { recursive: true });

execFileSync(process.execPath, [path.join(ROOT, "mobile", "build-www.js")], { stdio: ["ignore", "ignore", "inherit"] });
const WWW = path.join(ROOT, "mobile", "www");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };
const web = http.createServer((req, res) => {
  const f = path.join(WWW, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!f.startsWith(WWW) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
}).listen(0, "127.0.0.1");
await new Promise((r) => web.on("listening", r));
const APP = `http://127.0.0.1:${web.address().port}/index.html`;

const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + JSON.stringify(got).slice(0, 300)}`);
const b = await chromium.launch(); const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
// the fake phone: a step sensor, the "Physical activity" permission and the daily totals the plugin keeps
await p.addInitScript(() => {
  const k = (o) => { const d = new Date(Date.now() + o * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const F = window.__fakeSteps = { enabled: false, permission: "prompt", answer: "granted", days: {}, calls: [], k };
  const st = () => ({ available: true, enabled: F.enabled, permission: F.permission, since: F.since || null, lastAt: Date.now() });
  window.Capacitor = { Plugins: { StepCounter: {
    status: async () => { F.calls.push("status"); return st(); },
    enable: async () => { F.calls.push("enable"); F.permission = F.answer; if (F.answer !== "granted") return { ...st(), reason: "denied" }; F.enabled = true; F.since = F.since || k(0); return { ...st(), days: F.days, today: k(0) }; },
    read: async () => { F.calls.push("read"); return { ...st(), days: F.days, today: k(0) }; },
    disable: async () => { F.calls.push("disable"); F.enabled = false; return st(); },
  } } };
});
await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
const errs = []; p.on("pageerror", (e) => errs.push(e.message));

// a profile (the app's first-run questions)
await p.goto(APP); await p.waitForTimeout(2500);
await p.click("#ob-start"); await p.waitForTimeout(500);
await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => /^Build muscle/.test(x.textContent.trim())).click()); await p.click("#ob-next1"); await p.waitForTimeout(600);
for (const s of ['[data-set="sex"][data-val="male"]', '[data-set="training_years"][data-val="1.5"]', '[data-set="days_per_week"][data-val="4"]', '[data-set="session_minutes"][data-val="60"]', '[data-set="equipment"][data-val="full_gym"]', '[data-set="sport"][data-val="gym"]', '[data-set="diet"][data-val="vegetarian"]']) await p.click(s);
await p.fill("#f-age", "25"); await p.fill("#f-weight_kg", "72"); await p.fill("#f-height_cm", "175"); await p.click("#ob-build");
for (let i = 0; i < 60; i++) { await p.waitForTimeout(1000); if (await p.$("[data-snav]") && !(await p.$("#ob-build"))) break; }
// back to Today (the plan screen may be open after setup)
for (let i = 0; i < 4 && !(await p.$("#compose-text")); i++) { await p.evaluate(() => { const b2 = document.getElementById("back"); if (b2) b2.click(); }); await p.waitForTimeout(500); }
const sync = async () => { await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await p.waitForTimeout(700); };
await sync();

// 1. the offer
check("Today shows the offer to count steps", !!(await p.$("#steps-card #stp-on")), await p.$eval("#feed", (e) => e.textContent.slice(0, 200)).catch(() => null));
await p.$eval("#steps-card", (e) => e.scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await (await p.$("#steps-card")).screenshot({ path: path.join(OUT, "steps-offer.png") });

// 2. turned on: phone already has today's count and yesterday's
const today = await p.evaluate(() => __fakeSteps.k(0)), yday = await p.evaluate(() => __fakeSteps.k(-1));
await p.evaluate(([t, y]) => { __fakeSteps.days = { [t]: 4210, [y]: 9120 }; __fakeSteps.since = y; }, [today, yday]);
await p.click("#stp-on"); await p.waitForTimeout(900);
const card = await p.$eval("#steps-card", (e) => e.textContent.replace(/\s+/g, " ").trim()).catch(() => "");
check("after Turn on, the card shows today's 4,210 steps", /4,210/.test(card) && /of 8,000 steps/.test(card), card);
check("distance and calories shown", /km/.test(card) && /kcal/.test(card), card);
await p.screenshot({ path: path.join(OUT, "steps-on.png") });

// 3. more walking: the card updates in place, without losing a half-typed message
await p.fill("#compose-text", "2 roti and dal");
await p.evaluate((t) => { __fakeSteps.days[t] = 8350; }, today); await sync();
const card2 = await p.$eval("#steps-card", (e) => e.textContent.replace(/\s+/g, " ")).catch(() => "");
check("card updates to 8,350 and says the goal is reached", /8,350/.test(card2) && /Goal reached/.test(card2), card2);
check("the half-typed message is still there", (await p.inputValue("#compose-text")) === "2 roti and dal");

// 4. steps you type yourself win over the phone's
await p.click("#steps-card"); await p.waitForTimeout(800);
check("the card opens the tracker", !!(await p.$("#tr-steps")));
// the 7-day grid: row 5 is Steps, column 6 is yesterday (9,120 is over the 8,000 goal, so it's ticked)
const ydayOn = () => p.evaluate(() => { const c = [...document.querySelectorAll(".grid7 .cell")]; return !!(c[4 * 7 + 5] && c[4 * 7 + 5].classList.contains("on")); });
check("today's log has the phone's 8,350 and yesterday's has 9,120 (ticked in the 7-day grid)", (await p.inputValue("#tr-steps")) === "8350" && await ydayOn(), [await p.inputValue("#tr-steps"), await ydayOn()]);
check("tracker says the steps were counted by the phone", /counted by your phone/.test(await p.$eval("#root", (e) => e.textContent)));
await p.fill("#tr-steps", "12000"); await p.press("#tr-steps", "Enter"); await p.waitForTimeout(600);
await p.evaluate((t) => { __fakeSteps.days[t] = 9000; }, today); await sync();
check("a number you type stays (12,000), the phone doesn't overwrite it", (await p.inputValue("#tr-steps")) === "12000", await p.inputValue("#tr-steps"));
await p.fill("#tr-steps", ""); await p.press("#tr-steps", "Enter"); await p.waitForTimeout(1200);
check("clearing it hands today back to the phone (9,000)", (await p.inputValue("#tr-steps")) === "9000", await p.inputValue("#tr-steps"));

// 5. the switch in Daily goals
check("Daily goals has the switch, showing Turn off", (await p.$eval("#tr-autosteps", (e) => e.textContent.trim()).catch(() => "")) === "Turn off");
await p.$eval("#tr-autosteps", (e) => e.scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await (await p.$eval("#tr-autosteps", (e) => e.closest("section").id = "goals-sec"), p.$("#goals-sec")).then((s) => s.screenshot({ path: path.join(OUT, "steps-tracker.png") }));
await p.click("#tr-autosteps"); await p.waitForTimeout(800);
check("Turn off stops counting", (await p.evaluate(() => __fakeSteps.enabled)) === false && (await p.$eval("#tr-autosteps", (e) => e.textContent.trim()).catch(() => "")) === "Turn on");
check("steps already counted stay after turning off", await ydayOn() && (await p.inputValue("#tr-steps")) === "9000", [await ydayOn(), await p.inputValue("#tr-steps")]);

// 6. permission refused: a clear message, nothing breaks
await p.evaluate(() => { __fakeSteps.answer = "denied"; });
await p.click("#tr-autosteps"); await p.waitForTimeout(800);
const tst = await p.evaluate(() => (document.querySelector(".toast, #toast, [role=status]") || {}).textContent || document.body.textContent);
check("refusing the permission explains where to allow it", /Physical activity/.test(tst), tst.slice(0, 200));

check("no page errors", errs.length === 0, errs);
console.log(R.join("\n")); const bad = R.filter((x) => x.startsWith("FAIL")).length;
console.log(bad ? `${bad} FAILED` : `all ${R.length} passed`);
await b.close(); web.close(); process.exit(bad ? 1 : 0);
