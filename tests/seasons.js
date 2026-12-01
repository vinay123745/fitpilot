// home page sky across seasons and times of day, with the clock faked (network blocked, so weather falls back)
const { chromium } = require("playwright"); const path = require("path"), ROOT = path.resolve(__dirname, ".."), OUT = process.argv[2];
(async () => { const b = await chromium.launch(); const res = [];
  for (const [name, iso] of [["dec-day","2026-12-15T11:00:00+05:30"],["dec-night","2026-12-15T22:00:00+05:30"],["apr-day","2026-04-10T10:00:00+05:30"],["jul-day","2026-07-10T12:00:00+05:30"],["jul-night","2026-07-10T22:30:00+05:30"],["oct-day","2026-10-20T16:00:00+05:30"]]) {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Calcutta" });
    await c.addInitScript((t) => { const off = new Date(t).getTime() - Date.now(), D = Date; class F extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } } window.Date = F; }, iso);
    const p = await c.newPage(); await p.route(/^https?:/, r => r.abort()); const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(2500);
    const info = await p.evaluate(() => ({ cls: document.documentElement.className, region: (typeof WX !== "undefined" && WX.region) || "?", sky: !document.getElementById("wxsky")?.hidden }));
    await p.screenshot({ path: `${OUT}/${name}.png` });
    if (name === "dec-day") { await p.evaluate(() => document.querySelector('[data-snav="settings"]').click()); await p.waitForTimeout(600); info.rows = await p.evaluate(() => [!!document.getElementById("wx-on"), !!document.getElementById("wx-precise")]); await p.evaluate(() => document.getElementById("wx-on").click()); await p.waitForTimeout(500); info.offHidden = await p.evaluate(() => document.getElementById("wxsky")?.hidden); await p.evaluate(() => document.getElementById("wx-on").click()); await p.waitForTimeout(500); info.backOn = await p.evaluate(() => !document.getElementById("wxsky")?.hidden); }
    res.push(name + " " + JSON.stringify(info) + (errs.length ? " ERR " + errs.join(" | ") : "")); await c.close(); }
  console.log(res.join("\n")); await b.close(); })();
