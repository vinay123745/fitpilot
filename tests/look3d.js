// the 3D model on the real exercise page (phone size), Muscles and Skin: look3d.js OUT [pex index list e.g. 0,1,2] [day]
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const [OUT, IDX, DAY] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  await p.route(/^https?:/, r => r.abort()); await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  const errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1300);
  await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1300);
  const click = async (s) => { await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length) || document.querySelector(s); e && e.click(); }, s); await p.waitForTimeout(700); };
  await click('[data-snav="plan"]'); await click(`[data-pday-open="${DAY || 0}"]`);
  for (const j of (IDX || "0").split(",")) {
    await click(`[data-pex="${j}"]`); await p.waitForTimeout(6000);
    const el = await p.$(".pex3d"); if (el) { await el.screenshot({ path: `${OUT}/m${j}.png` });
      await p.evaluate(() => { const b = [...document.querySelectorAll(".pex3d button")].find(b => /^Skin$/.test(b.textContent.trim())); b && b.click(); }); await p.waitForTimeout(1500); await el.screenshot({ path: `${OUT}/s${j}.png` });
      await p.evaluate(() => { const b = [...document.querySelectorAll(".pex3d button")].find(b => /^Muscles$/.test(b.textContent.trim())); b && b.click(); }); }
    await click("#back"); }
  if (errs.length) console.log("ERR", errs.slice(0, 3).join(" | ")); await b.close(); })();
