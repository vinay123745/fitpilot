// FitPilot home-screen icons from one SVG: make_icons.js  (writes web/icons/*.png, icon.svg, favicon.svg)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path"); const OUT = path.resolve(__dirname, "../web/icons");
// the app's mark (ivory ring = a plate and a gauge, brass pilot's wings) on deep forest green, drawn for a home screen:
// soft top light, brass with a little metal shading, a faint gauge scale inside the ring
// the mark: a winged dumbbell (training, and the pilot's wings) in ivory and brass on deep forest green
const feather = (rx, ry, a, len, w, fill) => { const r = a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r), nx = -uy, ny = ux;
  const tx = rx + ux * len, ty = ry + uy * len, mx = rx + ux * len * .45, my = ry + uy * len * .45;
  const P = (x, y) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return `<path d="M${P(rx + nx * w * .55, ry + ny * w * .55)} Q${P(mx + nx * w * 1.05, my + ny * w * 1.05)} ${P(tx + nx * w * .12, ty + ny * w * .12)} Q${P(tx + ux * 6, ty + uy * 6)} ${P(tx - nx * w * .12, ty - ny * w * .12)} Q${P(mx - nx * w * .7, my - ny * w * .7)} ${P(rx - nx * w * .55, ry - ny * w * .55)} Z" fill="${fill}"/>`; };
// a pilot's wing, like the badge: stacked feathers, the longest on top, fanning out a little
const FEATHERS = [[0, -46, 236, 46, -14], [6, -18, 204, 44, -6], [10, 8, 170, 40, 2], [12, 30, 134, 36, 10], [12, 50, 96, 32, 18]];
const featherPath = (L, h) => `M0 ${-h / 2} C${L * .55} ${-h / 2 - 8} ${L * .93} ${-h * .42} ${L} 0 C${L * .9} ${h * .36} ${L * .5} ${h / 2} 0 ${h / 2} Z`;
const wingPath = () => FEATHERS.map(([x, y, L, h, a]) => `<path transform="translate(${x} ${y}) rotate(${a})" d="${featherPath(L, h)}"/>`).join("");
const wing = (side) => `<g transform="translate(${512 + side * 206} 470) scale(${side} 1)">${FEATHERS.slice().reverse().map(([x, y, L, h, a], k) =>
  `<path transform="translate(${x} ${y}) rotate(${a})" d="${featherPath(L, h)}" fill="url(#${["brassD", "brass", "brassL", "brass", "brassL"][k]})" stroke="#6B4F22" stroke-opacity=".55" stroke-width="3"/>`).join("")}
  <path transform="translate(0 -44) rotate(-13)" d="M10 -14 C100 -24 180 -16 222 -4" fill="none" stroke="#FFF3D4" stroke-opacity=".6" stroke-width="6" stroke-linecap="round"/></g>`;
const bell = () => `
    <rect x="330" y="490" width="364" height="44" rx="22" fill="url(#steel)"/>
    ${[-1, 1].map(sx => { const cx = 512 + sx * 128, ox = 512 + sx * 196;
      return `<rect x="${ox - 30}" y="402" width="60" height="220" rx="24" fill="url(#ivory)"/>
              <rect x="${cx - 40}" y="352" width="80" height="320" rx="28" fill="url(#ivory)"/>
              <rect x="${cx - 40}" y="352" width="80" height="320" rx="28" fill="none" stroke="#9FB3A6" stroke-opacity=".4" stroke-width="3"/>
              <rect x="${cx - 28}" y="366" width="12" height="292" rx="6" fill="#FFFFFF" fill-opacity=".6"/>`; }).join("")}`;
const mark = (s) => `
  <g transform="translate(512 512) scale(${s}) translate(-512 -512)">
    <g transform="translate(0 14)" opacity=".35" filter="url(#soft)"><g fill="#03140D">${[-1, 1].map(sd => `<g transform="translate(${512 + sd * 206} 470) scale(${sd} 1)">${wingPath()}</g>`).join("")}</g>
      <rect x="282" y="352" width="460" height="320" rx="40" fill="#03140D"/></g>
    ${[-1, 1].map(wing).join("")}
    ${bell()}
  </g>`;
const defs = `<defs>
  <radialGradient id="bg" cx="30%" cy="18%" r="95%"><stop offset="0" stop-color="#1D6A50"/><stop offset=".55" stop-color="#0F3B2C"/><stop offset="1" stop-color="#082419"/></radialGradient>
  <linearGradient id="ivory" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DCE5DD"/></linearGradient>
  <linearGradient id="brass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E6CD95"/><stop offset=".5" stop-color="#C9A86A"/><stop offset="1" stop-color="#9E7F45"/></linearGradient>
  <linearGradient id="brassL" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F0DBA8"/><stop offset="1" stop-color="#C6A465"/></linearGradient>
  <linearGradient id="brassD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B8975A"/><stop offset="1" stop-color="#8A6C38"/></linearGradient>
  <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F6F4"/><stop offset=".5" stop-color="#C9D2CC"/><stop offset="1" stop-color="#9EAAA3"/></linearGradient>
  <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
  <radialGradient id="sheen" cx="50%" cy="0%" r="70%"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".16"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient></defs>`;
// full-bleed square (the phone rounds or masks it itself); "any" icons get rounded corners for browsers that show them as is
const svg = ({ rounded, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${defs}
  <rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#bg)"/><rect width="1024" height="1024" rx="${rounded ? 228 : 0}" fill="url(#sheen)"/>${mark(scale)}</svg>`;
const jobs = [["icon-512.png", 512, { rounded: true, scale: .9 }], ["icon-192.png", 192, { rounded: true, scale: .9 }],
  ["maskable-512.png", 512, { rounded: false, scale: .74 }], ["maskable-192.png", 192, { rounded: false, scale: .74 }],
  ["apple-touch-icon.png", 180, { rounded: false, scale: .86 }], ["favicon-48.png", 48, { rounded: true, scale: 1 }], ["favicon-32.png", 32, { rounded: true, scale: 1 }]];
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  for (const [f, px, o] of jobs) { await p.setViewportSize({ width: px, height: px });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg(o).replace("<svg ", `<svg width="${px}" height="${px}" `)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, f), omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } }); }
  fs.writeFileSync(path.join(OUT, "logo.svg"), svg({ rounded: false, scale: .8 }).replace(/rx="0"/g, 'rx="512"'));   // the round in-app logo
  fs.writeFileSync(path.join(OUT, "icon.svg"), svg({ rounded: true, scale: .9 }));
  await p.setViewportSize({ width: 1240, height: 560 });   // a preview: home screens light and dark, and small sizes
  const im = (f, w, r) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString("base64")}" style="width:${w}px;height:${w}px;border-radius:${r}px">`;
  await p.goto("about:blank"); await p.setContent(`<html><body style="margin:0;font:600 15px system-ui;display:grid;grid-template-columns:1fr 1fr">
    ${["#E9EEF3", "#14181C"].map((bg, k) => `<div style="background:${bg};height:560px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;color:${k ? "#eee" : "#222"}">
      <div style="display:flex;gap:28px;align-items:flex-end">${im("maskable-512.png", 150, 34)}<div style="text-align:center">${im("maskable-192.png", 76, 18)}<div style="margin-top:6px">FitPilot</div></div>${im("maskable-192.png", 60, 30)}</div>
      <div style="display:flex;gap:18px;align-items:center">${im("apple-touch-icon.png", 90, 20)}${im("icon-192.png", 64, 0)}${im("favicon-48.png", 48, 0)}${im("favicon-32.png", 32, 0)}</div></div>`).join("")}</body></html>`);
  await p.waitForTimeout(300); await p.screenshot({ path: "/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/icon-preview.png" }); await b.close(); })();
