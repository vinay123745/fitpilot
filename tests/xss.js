// injection test: put script-running text into every place a person can type, then see whether any of it ran
const { chromium } = require("playwright"); const path = require("path"), ROOT = path.resolve(__dirname, "..");
const X = `"><img src=x onerror="window.__xss=(window.__xss||[]).concat(location.hash||'img')"><svg onload="window.__xss=(window.__xss||[]).concat('svg')">`;
(async () => { const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  const log = []; p.on("pageerror", e => log.push("JS " + e.message)); p.on("dialog", d => { log.push("DIALOG"); d.dismiss(); });
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
  const nav = (id) => p.evaluate((id) => document.querySelector(`[data-snav="${id}"]`).click(), id);
  const hit = async (where) => { const v = await p.evaluate(() => window.__xss || []); log.push(`${where}: ${v.length ? "RAN " + v.join(",") : "safe"}`); await p.evaluate(() => { window.__xss = []; }); };
  const tryStep = async (name, fn) => { try { await fn(); await p.waitForTimeout(1500); } catch (e) { log.push(name + " (skipped: " + e.message.split("\n")[0].slice(0, 80) + ")"); } await hit(name); };
  await tryStep("meal / journal box", async () => { await p.fill("#compose-text", "I ate " + X); await p.press("#compose-text", "Enter"); await p.waitForTimeout(2500); });
  await tryStep("tracker: own task", async () => { await nav("tracker"); await p.click("text=Add your own task"); await p.waitForTimeout(400); const i = await p.$(".sheet input, .sheet textarea, #layer input[type=text]"); await i.fill(X); await i.press("Enter"); await p.waitForTimeout(400); await p.evaluate(() => { const b = [...document.querySelectorAll(".sheet button, #layer button")].find(b => /^(Add|Save)/.test(b.textContent.trim())); b && b.click(); }); });
  await tryStep("notebook page", async () => { await nav("notes"); await p.click('[data-nbnew="daily"]'); await p.waitForTimeout(800); const ed = await p.$("[contenteditable=true]"); await ed.click(); await p.keyboard.type(X); await p.waitForTimeout(800); await nav("notes"); await p.waitForTimeout(600); await p.fill("input[type=search], #nb-q", X).catch(() => {}); });
  await tryStep("AI coach question", async () => { await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1300); await nav("plan"); await p.click('[data-plantab="coach"]'); await p.waitForTimeout(400); const i = await p.$(".composer input, .composer textarea, #coach-text"); await i.fill(X); await i.press("Enter"); await p.waitForTimeout(2500); });
  await tryStep("settings: my details text", async () => { await nav("settings"); await p.click("#edit"); await p.waitForTimeout(800); const t = await p.$("textarea"); if (t) { await t.fill("I am Bob " + X + " 80 kg 180 cm"); } });
  await tryStep("reload with stored text", async () => { await p.reload(); await p.waitForTimeout(2500); for (const id of ["journal", "tracker", "notes", "plan"]) { await nav(id); await p.waitForTimeout(500); } });
  console.log(log.join("\n")); await b.close(); })();
