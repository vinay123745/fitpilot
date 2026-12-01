// FitPilot home-screen icons from one SVG: make_icons.js  (writes web/icons/*.png, icon.svg, favicon.svg)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path"); const OUT = path.resolve(__dirname, "../web/icons");
// the app's mark (ivory ring = a plate and a gauge, brass pilot's wings) on deep forest green, drawn for a home screen:
// soft top light, brass with a little metal shading, a faint gauge scale inside the ring
// the mark: a letter F leaning forward (movement), its two arms shaped as swept wings that taper to a point (the pilot),
// ivory and brass with a soft shadow, over a faint instrument-dial ring
const F_SHAPES = (fillU, fillA, fillB) => `
    <path d="M430 262 C560 258 662 248 752 208 C726 286 652 340 560 352 L430 372 Z" fill="${fillA}"/>
    <path d="M420 470 C518 466 592 458 664 428 C644 496 586 540 520 548 L416 562 Z" fill="${fillB}"/>
    <path d="M452 288 L404 720" stroke="${fillU}" stroke-width="112" stroke-linecap="round" fill="none"/>`;
const mark = (s) => `<g transform="translate(512 512) scale(${s * 1.12}) translate(-540 -494)">
    <circle cx="540" cy="494" r="404" fill="none" stroke="#FFFFFF" stroke-opacity=".07" stroke-width="16"/>
    <g transform="translate(10 22)" opacity=".38" filter="url(#soft)">${F_SHAPES("#02140C", "#02140C", "#02140C")}</g>
    ${F_SHAPES("url(#ivory)", "url(#brass)", "url(#brass)")}
    <path d="M444 272 C560 268 650 260 728 228" stroke="#FFF6DE" stroke-opacity=".55" stroke-width="10" stroke-linecap="round" fill="none"/></g>`;
const defs = `<defs>
  <radialGradient id="bg" cx="30%" cy="18%" r="95%"><stop offset="0" stop-color="#1D6A50"/><stop offset=".55" stop-color="#0F3B2C"/><stop offset="1" stop-color="#082419"/></radialGradient>
  <linearGradient id="ivory" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DCE5DD"/></linearGradient>
  <linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F1D9A0"/><stop offset=".55" stop-color="#CFAE6E"/><stop offset="1" stop-color="#A9874B"/></linearGradient>
  <linearGradient id="brassL" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F0DBA8"/><stop offset="1" stop-color="#C6A465"/></linearGradient>
  <linearGradient id="brassD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B8975A"/><stop offset="1" stop-color="#8A6C38"/></linearGradient>
  <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F6F4"/><stop offset=".5" stop-color="#C9D2CC"/><stop offset="1" stop-color="#9EAAA3"/></linearGradient>
  <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
  <radialGradient id="sheen" cx="50%" cy="0%" r="70%"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".16"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient></defs>`;
// full-bleed square (the phone rounds or masks it itself); "any" icons get rounded corners for browsers that show them as is
const svg = ({ rounded, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${defs}
  <rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#bg)"/><rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#sheen)"/>${mark(scale)}</svg>`;
const jobs = [["icon-512.png", 512, { rounded: true, scale: 1 }], ["icon-192.png", 192, { rounded: true, scale: 1 }],
  ["maskable-512.png", 512, { rounded: false, scale: .84 }], ["maskable-192.png", 192, { rounded: false, scale: .84 }],
  ["apple-touch-icon.png", 180, { rounded: false, scale: .96 }], ["favicon-48.png", 48, { rounded: true, scale: 1.06 }], ["favicon-32.png", 32, { rounded: true, scale: 1.08 }]];
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  for (const [f, px, o] of jobs) { await p.setViewportSize({ width: px, height: px });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg(o).replace("<svg ", `<svg width="${px}" height="${px}" `)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, f), omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } }); }
  fs.writeFileSync(path.join(OUT, "logo.svg"), svg({ rounded: false, scale: .97 }).replace(/rx="0"/g, 'rx="512"'));   // the round in-app logo
  fs.writeFileSync(path.join(OUT, "icon.svg"), svg({ rounded: true, scale: 1 }));
  await p.setViewportSize({ width: 1240, height: 560 });   // a preview: home screens light and dark, and small sizes
  const im = (f, w, r) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString("base64")}" style="width:${w}px;height:${w}px;border-radius:${r}px">`;
  await p.goto("about:blank"); await p.setContent(`<html><body style="margin:0;font:600 15px system-ui;display:grid;grid-template-columns:1fr 1fr">
    ${["#E9EEF3", "#14181C"].map((bg, k) => `<div style="background:${bg};height:560px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;color:${k ? "#eee" : "#222"}">
      <div style="display:flex;gap:28px;align-items:flex-end">${im("maskable-512.png", 150, 34)}<div style="text-align:center">${im("maskable-192.png", 76, 18)}<div style="margin-top:6px">FitPilot</div></div>${im("maskable-192.png", 60, 30)}</div>
      <div style="display:flex;gap:18px;align-items:center">${im("apple-touch-icon.png", 90, 20)}${im("icon-192.png", 64, 0)}${im("favicon-48.png", 48, 0)}${im("favicon-32.png", 32, 0)}</div></div>`).join("")}</body></html>`);
  await p.waitForTimeout(300); await p.screenshot({ path: "/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/icon-preview.png" }); await b.close(); })();
