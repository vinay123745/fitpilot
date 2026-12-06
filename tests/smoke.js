// functional smoke test: the main things a person does, checking for script errors after each
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
(async () => { const b = await chromium.launch(); const out = [];
  for (const [n, w, h] of [["phone", 390, 844], ["desktop", 1366, 768]]) {
    const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); await p.route(/^https?:/, r => r.abort());
    const errs = []; p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => { errs.push("DIALOG " + d.message()); d.dismiss(); });
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
    const step = async (name, fn) => { const before = errs.length; let ok = true, note = ""; try { note = (await fn()) || ""; } catch (e) { ok = false; note = e.message.split("\n")[0]; } await p.waitForTimeout(500);
      out.push(`${n.padEnd(7)} ${ok && errs.length === before ? "OK  " : "FAIL"} ${name}${note ? " — " + note : ""}${errs.length > before ? " — " + errs.slice(before).join(" | ") : ""}`); };
    const click = (s) => p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length) || document.querySelector(s); if (!e) throw new Error("missing " + s); e.click(); }, s);
    const nav = (id) => p.evaluate((id) => document.querySelector(`[data-snav="${id}"]`).click(), id);
    await step("log a meal by typing", async () => { const i = await p.$("#compose-text"); if (!i) throw new Error("no box"); await i.fill("2 rotis and a bowl of dal"); await i.press("Enter"); await p.waitForTimeout(3000); return await p.evaluate(() => document.body.innerText.includes("roti") || document.body.innerText.includes("Roti") ? "logged" : "no roti in page"); });
    await step("answer the morning quiz", async () => { if (!(await p.$(".qopt")) && new Date().getHours() < 8) return "no question open yet at this hour"; await click(".qopt"); });
    await step("open week day", async () => { await click(".wday:not(.sel)"); });
    await step("tracker: add a glass of water", async () => { await nav("tracker"); await click('[aria-label="Add a glass"]'); });
    await step("free: notebook opens the payment form", async () => { await nav("notes"); await p.waitForTimeout(500); if (!(await p.$("#pw-close"))) throw new Error("notebook open on free"); await click("#pw-close"); await p.waitForTimeout(300); return "payment form"; });
    await step("weight: switch to Year", async () => { await nav("weight"); await p.click("text=Year"); });
    await step("quiz page (from the quiz card on Today, not the sidebar)", async () => { if (await p.$('[data-snav="quiz"]')) throw new Error("quiz is still in the sidebar"); const go = await p.$('[data-go="quiz"]'); if (!go) return "quiz card not answered yet"; await go.click(); });
    await step("Go Pro page opens and closes", async () => { await click(".gopro"); await p.waitForTimeout(500); await click("#pw-close"); });
    await step("settings: switch language to Hindi and back", async () => { await nav("settings"); await p.click('.langrow[data-lang="hi"]'); await p.waitForTimeout(600); if (!(await p.evaluate(() => document.documentElement.lang === "hi"))) throw new Error("not Hindi"); await p.click('.langrow[data-lang="en"]'); await p.waitForTimeout(500); });
    await step("settings: Night look and back", async () => { await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find(b => /^Night$/.test(b.textContent.trim())); if (!b) throw new Error("no Night"); b.click(); }); await p.waitForTimeout(600); await p.evaluate(() => [...document.querySelectorAll("button")].find(b => /^Future$/.test(b.textContent.trim())).click()); });
    await step("pro: workout day, exercise, start and close a session", async () => { await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1300); await nav("plan"); await click('[data-pday-open="0"]'); await click('[data-pex="0"]'); await click("#pex-close"); await click("#pd-start"); await p.waitForTimeout(800); await click("#ws-close"); });
    await step("coach tab", async () => { await click("#back"); await p.waitForTimeout(400); await click('[data-plantab="coach"]'); });
    await step("pro: notebook, open today's log", async () => { await nav("notes"); await p.waitForTimeout(500); await click('[data-nbnew="daily"]'); });
    await p.close(); }
  console.log(out.join("\n")); await b.close(); })();
