// FitPilot home-screen icons from one SVG: make_icons.js  (writes web/icons/*.png, icon.svg, favicon.svg)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path"); const OUT = path.resolve(__dirname, "../web/icons");
// the app's mark (ivory ring = a plate and a gauge, brass pilot's wings) on deep forest green, drawn for a home screen:
// soft top light, brass with a little metal shading, a faint gauge scale inside the ring
const mark = (s) => `
  <g transform="translate(512 512) scale(${s}) translate(-512 -512)">
    <circle cx="512" cy="512" r="300" fill="none" stroke="#06231A" stroke-opacity=".35" stroke-width="46" transform="translate(0 10)"/>
    <circle cx="512" cy="512" r="300" fill="none" stroke="url(#ivory)" stroke-width="44"/>
    ${Array.from({ length: 24 }, (_, i) => { const a = i / 24 * Math.PI * 2, r1 = 248, r2 = i % 6 === 0 ? 222 : 236; return `<line x1="${512 + Math.cos(a) * r1}" y1="${512 + Math.sin(a) * r1}" x2="${512 + Math.cos(a) * r2}" y2="${512 + Math.sin(a) * r2}" stroke="#EEF3EE" stroke-opacity="${i % 6 === 0 ? .32 : .16}" stroke-width="${i % 6 === 0 ? 7 : 5}" stroke-linecap="round"/>`; }).join("")}
    <path d="M288 502h128l96 96 96-96h128" fill="none" stroke="#04190F" stroke-opacity=".35" stroke-width="64" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 12)"/>
    <path d="M288 502h128l96 96 96-96h128" fill="none" stroke="url(#brass)" stroke-width="60" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M298 494h114l100 100 100-100h114" fill="none" stroke="#FFF3D6" stroke-opacity=".35" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
const defs = `<defs>
  <radialGradient id="bg" cx="30%" cy="18%" r="95%"><stop offset="0" stop-color="#1D6A50"/><stop offset=".55" stop-color="#0F3B2C"/><stop offset="1" stop-color="#082419"/></radialGradient>
  <linearGradient id="ivory" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DCE5DD"/></linearGradient>
  <linearGradient id="brass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E6CD95"/><stop offset=".5" stop-color="#C9A86A"/><stop offset="1" stop-color="#9E7F45"/></linearGradient>
  <radialGradient id="sheen" cx="50%" cy="0%" r="70%"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".16"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient></defs>`;
// full-bleed square (the phone rounds or masks it itself); "any" icons get rounded corners for browsers that show them as is
const svg = ({ rounded, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${defs}
  <rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#bg)"/><rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#sheen)"/>${mark(scale)}</svg>`;
const jobs = [["icon-512.png", 512, { rounded: true, scale: 1 }], ["icon-192.png", 192, { rounded: true, scale: 1 }],
  ["maskable-512.png", 512, { rounded: false, scale: .78 }], ["maskable-192.png", 192, { rounded: false, scale: .78 }],
  ["apple-touch-icon.png", 180, { rounded: false, scale: .9 }], ["favicon-48.png", 48, { rounded: true, scale: 1.12 }], ["favicon-32.png", 32, { rounded: true, scale: 1.15 }]];
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  for (const [f, px, o] of jobs) { await p.setViewportSize({ width: px, height: px });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg(o).replace("<svg ", `<svg width="${px}" height="${px}" `)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, f), omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } }); }
  fs.writeFileSync(path.join(OUT, "icon.svg"), svg({ rounded: true, scale: 1 }));
  await p.setViewportSize({ width: 1240, height: 560 });   // a preview: home screens light and dark, and small sizes
  const im = (f, w, r) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString("base64")}" style="width:${w}px;height:${w}px;border-radius:${r}px">`;
  await p.goto("about:blank"); await p.setContent(`<html><body style="margin:0;font:600 15px system-ui;display:grid;grid-template-columns:1fr 1fr">
    ${["#E9EEF3", "#14181C"].map((bg, k) => `<div style="background:${bg};height:560px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;color:${k ? "#eee" : "#222"}">
      <div style="display:flex;gap:28px;align-items:flex-end">${im("maskable-512.png", 150, 34)}<div style="text-align:center">${im("maskable-192.png", 76, 18)}<div style="margin-top:6px">FitPilot</div></div>${im("maskable-192.png", 60, 30)}</div>
      <div style="display:flex;gap:18px;align-items:center">${im("apple-touch-icon.png", 90, 20)}${im("icon-192.png", 64, 0)}${im("favicon-48.png", 48, 0)}${im("favicon-32.png", 32, 0)}</div></div>`).join("")}</body></html>`);
  await p.waitForTimeout(300); await p.screenshot({ path: "/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/icon-preview.png" }); await b.close(); })();
