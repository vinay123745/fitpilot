// responsive screenshots: respshot.js OUT [js-to-run-before-shot]
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const [OUT, PRE] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const SIZES = [["phone", 390, 844], ["tablet", 820, 1180], ["laptop", 1366, 768], ["desktop", 1920, 1080]];
(async () => { const b = await chromium.launch();
  for (const [n, w, h] of SIZES) { const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); await p.route(/^https?:/, r => r.abort());
    const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
    if (PRE) { await p.evaluate(PRE).catch(e => errs.push("PRE " + e.message)); await p.waitForTimeout(900); }
    const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, wide: [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 2 && getComputedStyle(e).position !== "fixed"; }).slice(0, 5).map(e => e.tagName + "." + e.className + "#" + e.id + " r=" + Math.round(e.getBoundingClientRect().right)) }));
    console.log(n, JSON.stringify(ov), errs.slice(0, 3).join(" | "));
    await p.screenshot({ path: `${OUT}/${n}.png` }); await p.close(); }
  await b.close(); })();
