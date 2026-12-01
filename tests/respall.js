// every page at four sizes; reports horizontal overflow and saves screenshots: respall.js OUT [ids]
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const [OUT, IDS] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const SIZES = [["phone", 390, 844], ["tablet", 820, 1180], ["laptop", 1366, 768], ["desktop", 1920, 1080]];
(async () => { const b = await chromium.launch();
  for (const [n, w, h] of SIZES) { const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); await p.route(/^https?:/, r => r.abort());
    const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
    const ids = IDS ? IDS.split(",") : await p.evaluate(() => [...document.querySelectorAll("[data-snav]")].map(b => b.dataset.snav));
    for (const id of ids) {
      await p.evaluate((id) => { const b = document.querySelector(`[data-snav="${id}"]`); if (b) b.click(); }, id); await p.waitForTimeout(700);
      const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, wide: [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.right > innerWidth + 1)) return false; for (let a = e; a; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.position === "fixed" || /auto|scroll|hidden/.test(cs.overflowX) && a !== e) return false; } return true; }).slice(0, 4).map(e => e.tagName + "." + (e.className.baseVal ?? e.className) + " r=" + Math.round(e.getBoundingClientRect().right)) }));
      if (ov.sw > w || ov.wide.length) console.log("OVERFLOW", n, id, JSON.stringify(ov));
      await p.screenshot({ path: `${OUT}/${id}-${n}.png` }); }
    if (errs.length) console.log("ERR", n, errs.slice(0, 3).join(" | "));
    await p.close(); }
  console.log("done"); await b.close(); })();
