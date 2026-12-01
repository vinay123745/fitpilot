// free version: Pro pages show the lock and nothing else; free pages open; Pro opens everything
const { chromium } = require("playwright"); const path = require("path"), ROOT = path.resolve(__dirname, ".."), OUT = process.argv[2];
(async () => { const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  const errs = []; p.on("pageerror", e => errs.push(e.message)); await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1800);
  const open = (id) => p.evaluate((id) => { const e = document.querySelector(`[data-snav="${id}"]`); e.click(); }, id);
  const check = async (mode) => { const r = []; for (const id of ["plan", "notes", "nutrition", "strength", "autopilot", "tracker", "weight", "summary", "quiz"]) {
      await open(id); await p.waitForTimeout(700); r.push(id + ":" + (await p.evaluate(() => document.getElementById("pro-lock") ? "LOCK" : "open"))); }
    return mode + " " + r.join(" "); };
  const out = [await check("free"), "tags " + await p.evaluate(() => document.querySelectorAll(".protag").length)];
  await open("notes"); await p.waitForTimeout(600); if (OUT) await p.screenshot({ path: OUT + "/lock.png" });
  out.push("strip " + await p.evaluate(() => { const e = document.querySelector(".freestrip"); return e ? e.innerText.replace(/\s+/g, " ") : "-"; }));
  await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1500); out.push(await check("pro"));
  console.log(out.join("\n") + (errs.length ? "\nERR " + errs.join(" | ") : "")); await b.close(); })();
