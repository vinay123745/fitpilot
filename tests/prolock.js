// free version: Pro pages open the payment form (or the lock where nothing can be bought); free pages open; Pro opens everything
const { chromium } = require("playwright"); const path = require("path"), ROOT = path.resolve(__dirname, ".."), OUT = process.argv[2];
(async () => { const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  const errs = []; p.on("pageerror", e => errs.push(e.message)); await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1800);
  const open = (id) => p.evaluate((id) => { const e = document.querySelector(`[data-snav="${id}"], [data-go="${id}"]`); if (e) e.click(); return !!e; }, id);
  const check = async (mode) => { const r = []; for (const id of ["plan", "notes", "nutrition", "strength", "autopilot", "tracker", "weight", "summary", "quiz"]) {
      await open(id); await p.waitForTimeout(700); r.push(id + ":" + (await p.evaluate(() => document.getElementById("pro-lock") ? "LOCK" : document.querySelector(".pw-h") ? "PAY" : "open")));
      await p.evaluate(() => document.querySelector("#pw-close")?.click()); await p.waitForTimeout(300); }
    return mode + " " + r.join(" "); };
  const out = [await check("free"), "tags " + await p.evaluate(() => document.querySelectorAll(".protag").length)];
  await open("notes"); await p.waitForTimeout(600); const pw = await p.evaluate(() => document.querySelector(".pw-h")?.textContent); out.push("notes -> " + pw); if (OUT) await p.screenshot({ path: OUT + "/lock.png" });
  await p.evaluate(() => document.querySelector("#pw-close")?.click()); await p.waitForTimeout(400); out.push("strip " + await p.evaluate(() => { const e = document.querySelector(".freestrip"); return e ? e.innerText.replace(/\s+/g, " ") : "-"; }));
  await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1500); out.push(await check("pro"));
  console.log(out.join("\n") + (errs.length ? "\nERR " + errs.join(" | ") : "")); await b.close(); })();
