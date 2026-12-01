// exercise page (3D and Pictures) at phone / tablet / laptop / desktop, three.js served locally: exview.js OUT
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const [OUT, ONLY] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const SIZES = [["phone", 390, 844], ["tablet", 820, 1180], ["laptop", 1366, 768], ["desktop", 1920, 1080]].filter(s => !ONLY || ONLY.split(",").includes(s[0]));
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  for (const [n, w, h] of SIZES) { const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage();
    await p.route(/^https?:/, r => r.abort()); await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
    const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1300);
    await p.evaluate(() => window.__REVIEW_TOOLS.set({ plan: "pro" })); await p.waitForTimeout(1300);
    for (const s of ['[data-snav="plan"]', '[data-pday-open="0"]', '[data-pex="0"]']) { await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length) || document.querySelector(s); e && e.click(); }, s); await p.waitForTimeout(800); }
    await p.evaluate(() => { const b = document.querySelector("#back"); b && b.click(); }); await p.waitForTimeout(900); await p.screenshot({ path: `${OUT}/day-${n}.png` });
    await p.evaluate(() => { const e = [...document.querySelectorAll('[data-pex="0"]')].find(x => x.getClientRects().length); e && e.click(); }); await p.waitForTimeout(800);
    await p.waitForTimeout(6000); await p.screenshot({ path: `${OUT}/3d-${n}.png` });
    const info = await p.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      return { pex3d: r(".pex3d"), hero: r(".pexhero, .pexhead"), tabs: [...document.querySelectorAll("button")].filter(b => /3D model|Pictures/.test(b.textContent)).map(b => b.textContent.trim()) }; });
    console.log(n, JSON.stringify(info));
    await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find(b => /Pictures/.test(b.textContent)); b && b.click(); }); await p.waitForTimeout(1500);
    await p.screenshot({ path: `${OUT}/2d-${n}.png` });
    await p.evaluate(() => { const b = document.querySelector("#pex-close") || document.querySelector("#back"); b && b.click(); }); await p.waitForTimeout(900);
    await p.evaluate(() => { const b = document.querySelector("#pd-start"); b && b.click(); }); await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/ses-${n}.png` });
    if (errs.length) console.log("ERR", n, errs.slice(0, 3).join(" | ")); await p.close(); }
  await b.close(); })();
