// FitPilot home-screen icons from one SVG: make_icons.js  (writes web/icons/*.png, icon.svg, favicon.svg)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path"); const OUT = path.resolve(__dirname, "../web/icons");
// the app's mark (ivory ring = a plate and a gauge, brass pilot's wings) on deep forest green, drawn for a home screen:
// soft top light, brass with a little metal shading, a faint gauge scale inside the ring
// the mark: an AI fitness coach in one letter F. A polished-brass italic F whose top arm ends in a swept wing tip (the pilot),
// whose middle arm is a heartbeat line (training, the body being read) and, where the beat ends, a glowing four-point spark (the AI coach)
const F_PATH = "M380 772 L380 252 L688 252 C730 252 766 236 800 196 C786 290 742 352 680 352 L484 352 L484 772 Z";
const PULSE = "M470 516 L552 516 L576 496 L604 532 L628 512 C664 506 696 490 724 456";
const spark = (cx, cy, r, fill) => `<path d="M${cx} ${cy - r} C${cx + r * .14} ${cy - r * .14} ${cx + r * .14} ${cy - r * .14} ${cx + r} ${cy} C${cx + r * .14} ${cy + r * .14} ${cx + r * .14} ${cy + r * .14} ${cx} ${cy + r} C${cx - r * .14} ${cy + r * .14} ${cx - r * .14} ${cy + r * .14} ${cx - r} ${cy} C${cx - r * .14} ${cy - r * .14} ${cx - r * .14} ${cy - r * .14} ${cx} ${cy - r} Z" fill="${fill}"/>`;
const mark = (s) => `<g transform="translate(512 512) scale(${s * 1.04}) translate(-590 -490)">
  <g transform="translate(560 484) skewX(-9) translate(-560 -484)">
    <g transform="translate(14 26)" opacity=".5" filter="url(#soft)"><path d="${F_PATH}" fill="#020F09"/><path d="${PULSE}" stroke="#020F09" stroke-width="48" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
    <path d="${F_PATH}" fill="url(#metal)"/>
    <g clip-path="url(#fclip)"><path d="${F_PATH}" fill="none" stroke="url(#bevel)" stroke-width="26"/><path d="${F_PATH}" fill="url(#gloss)"/></g>
    <path d="${F_PATH}" fill="none" stroke="#5E4518" stroke-opacity=".55" stroke-width="3"/>
    <path d="${PULSE}" stroke="url(#metalU)" stroke-width="48" fill="none" stroke-linecap="round" stroke-linejoin="miter"/>
    <path d="M484 508 L550 508 L572 490" stroke="#FFF6DA" stroke-opacity=".5" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
  <circle cx="796" cy="432" r="118" fill="url(#aiglow)"/>
  ${spark(796, 432, 72, "url(#ai)")}${spark(796, 432, 29, "#FFFFFF")}
  ${spark(866, 350, 25, "url(#ai)")}</g>`;
const defs = `<defs>
  <radialGradient id="bg" cx="30%" cy="18%" r="95%"><stop offset="0" stop-color="#1D6A50"/><stop offset=".55" stop-color="#0F3B2C"/><stop offset="1" stop-color="#082419"/></radialGradient>
  <linearGradient id="ivory" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DCE5DD"/></linearGradient>
  <linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F1D9A0"/><stop offset=".55" stop-color="#CFAE6E"/><stop offset="1" stop-color="#A9874B"/></linearGradient>
  <linearGradient id="brassL" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F0DBA8"/><stop offset="1" stop-color="#C6A465"/></linearGradient>
  <linearGradient id="brassD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B8975A"/><stop offset="1" stop-color="#8A6C38"/></linearGradient>
  <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F6F4"/><stop offset=".5" stop-color="#C9D2CC"/><stop offset="1" stop-color="#9EAAA3"/></linearGradient>
  <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
  <linearGradient id="metal" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="#F6E2AE"/><stop offset=".28" stop-color="#D9B66F"/><stop offset=".5" stop-color="#B8914C"/><stop offset=".62" stop-color="#E4C789"/><stop offset="1" stop-color="#9A7637"/></linearGradient>
  <linearGradient id="bevel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF6DA"/><stop offset=".45" stop-color="#FFF6DA" stop-opacity=".15"/><stop offset=".55" stop-color="#4A3510" stop-opacity=".15"/><stop offset="1" stop-color="#4A3510" stop-opacity=".85"/></linearGradient>
  <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".28"/><stop offset=".4" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>
  <linearGradient id="metalU" gradientUnits="userSpaceOnUse" x1="452" y1="430" x2="560" y2="610"><stop offset="0" stop-color="#F6E2AE"/><stop offset=".45" stop-color="#D2AE68"/><stop offset="1" stop-color="#9A7637"/></linearGradient>
  <linearGradient id="ai" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B9FFE4"/><stop offset=".5" stop-color="#46E3A6"/><stop offset="1" stop-color="#19B67D"/></linearGradient>
  <radialGradient id="aiglow"><stop offset="0" stop-color="#5BF0B6" stop-opacity=".55"/><stop offset="1" stop-color="#5BF0B6" stop-opacity="0"/></radialGradient>
  <clipPath id="fclip"><path transform="translate(560 484) skewX(0) translate(-560 -484)" d="M380 772 L380 252 L688 252 C730 252 766 236 800 196 C786 290 742 352 680 352 L484 352 L484 772 Z"/></clipPath>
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
