const { chromium } = require("playwright");
(async () => { const b = await chromium.launch(); const p = await b.newPage(); await p.route(/^https?:/, r => r.abort());
  await p.goto("file:///home/claude/fp/web/index.html"); await p.waitForTimeout(1500);
  const d = await p.evaluate(() => { const i = window.__exInfo(); const nm = {}; for (const n of Object.keys(JSON.parse(document.getElementById("ex-photos").textContent).names)) nm[n] = window.__moveFor(n); const ex = JSON.parse(document.getElementById("ex-photos").textContent); return { i, nm, moves: ex.moves, names: ex.names, g: window.__fp3d.anat && Object.keys(window.__fp3d.anat) }; });
  require("fs").writeFileSync(process.argv[2], JSON.stringify(d)); await b.close(); })();
