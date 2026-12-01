// whole-app audit: audit.js OUT  -> JSON of issues per page and size, screenshots
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const OUT = process.argv[2], SKIN = process.argv[3], ONLY = process.argv[4]; fs.mkdirSync(OUT, { recursive: true });
const SIZES = [["phone", 390, 844], ["desktop", 1366, 768]].filter(x => !process.argv[4] || x[0] === process.argv[4]);
const PAGES = ["journal", "plan", "notes", "nutrition", "strength", "tracker", "quiz", "autopilot", "summary", "weight", "settings"];
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }); const report = {};
  for (const [n, w, h] of SIZES) { const ctx = await b.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage();
    const errs = [], missing = new Set();
    p.on("pageerror", e => errs.push("JS: " + e.message)); p.on("console", m => { if (m.type() === "error" && !/net::ERR|Failed to load resource/.test(m.text())) errs.push("console: " + m.text().slice(0, 160)); });
    p.on("requestfailed", r => { const u = r.url(); if (u.startsWith("file:")) missing.add(u.replace("file://" + ROOT + "/web/", "")); });
    await p.route(/^https?:/, r => r.abort()); await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
    await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
    if (SKIN) { await p.evaluate(() => document.querySelector('[data-snav="settings"]').click()); await p.waitForTimeout(500);
      await p.evaluate((k) => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === k).click(), SKIN); await p.waitForTimeout(800); }
    for (const id of PAGES) {
      await p.evaluate((id) => { const b = document.querySelector(`[data-snav="${id}"]`); b && b.click(); }, id); await p.waitForTimeout(900);
      const r = await p.evaluate(() => { const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && r.bottom > 0 && r.top < innerHeight * 3; };
        const root = document.querySelector("#root"), out = { unlabeled: [], small: [], brokenImg: [], lowContrast: [], dupIds: [], overflow: document.documentElement.scrollWidth > innerWidth };
        root.querySelectorAll("button, a, [role=button], input, select, textarea").forEach(e => { if (!vis(e)) return;
          const name = (e.getAttribute("aria-label") || e.textContent || e.getAttribute("title") || e.getAttribute("placeholder") || (e.labels && e.labels[0] && e.labels[0].textContent) || "").trim();
          if (!name && e.type !== "hidden") out.unlabeled.push(e.outerHTML.slice(0, 120));
          const r = e.getBoundingClientRect(); if ((r.width < 28 || r.height < 28) && e.tagName !== "INPUT" && !e.closest(".pex3d")) out.small.push(`${Math.round(r.width)}x${Math.round(r.height)} ${name.slice(0, 30) || e.className}`); });
        root.querySelectorAll("img").forEach(i => { if (vis(i) && i.complete && i.naturalWidth === 0) out.brokenImg.push(i.getAttribute("src").slice(0, 80)); });
        const lum = (c) => { const m = c.match(/[\d.]+/g); if (!m) return null; const [r, g, b] = m.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return { L: .2126 * r + .7152 * g + .0722 * b, a: m[3] == null ? 1 : +m[3] }; };
        const bgOf = (e) => { for (let a = e; a; a = a.parentElement) { const c = getComputedStyle(a).backgroundColor, l = lum(c); if (l && l.a > .9) return l.L; if (getComputedStyle(a).backgroundImage !== "none") return null; } return 1; };
        root.querySelectorAll("p, span, label, small, .caption, .tiny, li, h1, h2, h3, button").forEach(e => { if (!vis(e) || !e.childNodes.length || ![...e.childNodes].some(c => c.nodeType === 3 && c.textContent.trim().length > 2)) return;
          const fg = lum(getComputedStyle(e).color), bg = bgOf(e); if (!fg || bg == null) return; const L1 = Math.max(fg.L, bg), L2 = Math.min(fg.L, bg), cr = (L1 + .05) / (L2 + .05);
          const fs = parseFloat(getComputedStyle(e).fontSize), big = fs >= 18.5 || (fs >= 14 && +getComputedStyle(e).fontWeight >= 700);
          if (cr < (big ? 3 : 4.5) * (fg.a < 1 ? 1 : 1) && fg.a > .5) out.lowContrast.push(`${cr.toFixed(2)} ${fs}px "${e.textContent.trim().slice(0, 40)}"`); });
        const ids = {}; document.querySelectorAll("[id]").forEach(e => ids[e.id] = (ids[e.id] || 0) + 1); out.dupIds = Object.keys(ids).filter(k => ids[k] > 1);
        for (const k of ["unlabeled", "small", "lowContrast"]) out[k] = [...new Set(out[k])].slice(0, 12);
        return out; });
      report[`${n}:${id}`] = r; await p.screenshot({ path: `${OUT}/${id}-${n}.png`, fullPage: false }); }
    report[`${n}:errors`] = errs.slice(0, 20); report[`${n}:missingFiles`] = [...missing].slice(0, 40); await ctx.close(); }
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1)); console.log("done"); await b.close(); })();
