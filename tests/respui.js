// overlays and deep pages at six sizes: respui.js OUT [scenario,...]  (screenshots + overflow report)
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const [OUT, ONLY] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const SIZES = (process.env.SIZES ? JSON.parse(process.env.SIZES) : [["s360", 360, 740], ["phone", 390, 844], ["tablet", 820, 1180], ["small", 1024, 700], ["laptop", 1366, 768], ["desktop", 1920, 1080]]);
const SC = { today: [], menu: ["#menu"], paywall: [".gopro"], planday: ["PRO", '[data-snav="plan"]', '[data-pday-open="0"]'], ex3d: ["PRO", '[data-snav="plan"]', '[data-pday-open="0"]', '[data-pex="0"]', "WAIT"],
  session: ["PRO", '[data-snav="plan"]', '[data-start]', "WAIT"], coach: ["PRO", '[data-snav="plan"]', '[data-plantab="coach"]'], library: ["PRO", '[data-snav="plan"]', '[data-lib="full"]'], program: ["PRO", '[data-snav="plan"]', '[data-prog="couch-to-5k"]'] };
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  for (const [n, w, h] of SIZES) { const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); await p.route(/^https?:/, r => r.abort());
    const errs = []; p.on("pageerror", e => errs.push(e.message));
    for (const [name, steps] of Object.entries(SC)) { if (ONLY && !ONLY.split(",").includes(name)) continue;
      await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1300);
      for (const st of steps) { if (st === "PRO") { await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1300); continue; }
        if (st === "WAIT") { await p.waitForTimeout(2500); continue; }
        const ok = await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length) || document.querySelector(s); if (e) e.click(); return !!e; }, st); if (!ok) console.log("MISSING", n, name, st); await p.waitForTimeout(700); }
      const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, wide: [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.right > innerWidth + 1)) return false; for (let a = e.parentElement; a; a = a.parentElement) { const cs = getComputedStyle(a); if (/auto|scroll|hidden|clip/.test(cs.overflowX)) return false; } return getComputedStyle(e).visibility !== "hidden"; }).slice(0, 4).map(e => e.tagName + "." + (e.className.baseVal ?? e.className) + " r=" + Math.round(e.getBoundingClientRect().right)) }));
      if (ov.sw > w || ov.wide.length) console.log("OVERFLOW", n, name, JSON.stringify(ov));
      await p.screenshot({ path: `${OUT}/${name}-${n}.png` }); }
    if (errs.length) console.log("ERR", n, errs.slice(0, 3).join(" | ")); await p.close(); }
  console.log("done"); await b.close(); })();
