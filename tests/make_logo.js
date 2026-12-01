// FitPilot logo lockups from the wordmark paths and the round mark: make_logo.js (writes web/brand/*.svg|png + a brand sheet)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path");
const OUT = path.resolve(__dirname, "../web/brand"), WM = JSON.parse(fs.readFileSync("/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/wm.json", "utf8"));
const markSvg = fs.readFileSync(path.resolve(__dirname, "../web/icons/logo.svg"), "utf8");
const uniq = (svg, p) => svg.replace(/id="(\w+)"/g, `id="${p}$1"`).replace(/url\(#(\w+)\)/g, `url(#${p}$1)`);
const markAt = (x, y, s, p) => uniq(markSvg, p).replace("<svg ", `<svg x="${x}" y="${y}" width="${s}" height="${s}" `);
// the take-off line: level under "Pilot", then climbing away past the last letter
const takeoff = (x0, x1, y) => `M${x0} ${y} L${x1 - 330} ${y} C${x1 - 150} ${y} ${x1 - 10} ${y - 40} ${x1 + 110} ${y - 250}`;
const word = ({ fit, pilot, line, x = 0, y = 0, k = 1 }) => `<g transform="translate(${x} ${y}) scale(${k})">
  <path d="${WM.fit}" fill="${fit}"/><path d="${WM.pilot}" fill="${pilot}"/>
  <path d="${takeoff(WM.x1 + 40, WM.w, WM.base + 92)}" fill="none" stroke="${line}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/></g>`;
const W = WM.w + 160, H = 1000 + 150;   // wordmark box in font units (with room for the line)
const styles = { light: { fit: "#0F3B2C", pilot: "#A8864A", line: "#C9A86A", bg: null }, dark: { fit: "#F2F5F0", pilot: "#D9BE85", line: "#C9A86A", bg: "#0F3B2C" }, mono: { fit: "currentColor", pilot: "currentColor", line: "currentColor", bg: null } };
const files = {};
for (const [name, st] of Object.entries(styles)) {
  const bgRect = (w, h) => st.bg ? `<rect width="${w}" height="${h}" rx="${Math.round(h * .12)}" fill="${st.bg}"/>` : "";
  // horizontal: the round mark, then the name
  { const m = 1080, pad = st.bg ? 160 : 0, w = m + 140 + W + pad * 2, h = m + pad * 2;
    files[`fitpilot-logo-${name}.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${bgRect(w, h)}${name === "mono" ? "" : markAt(pad, pad, m, "m")}${word({ ...st, x: pad + (name === "mono" ? 0 : m + 140), y: pad + (m - 1000) / 2 - 100 })}</svg>`.replace(/viewBox="0 0 (\d+)/, (a, ww) => name === "mono" ? `viewBox="0 0 ${W}` : a); }
  // stacked: the mark above the name
  if (name !== "mono") { const m = 1300, pad = st.bg ? 200 : 0, w = Math.max(W, m) + pad * 2, h = m + 160 + H + pad * 2;
    files[`fitpilot-logo-stacked-${name}.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${bgRect(w, h)}${markAt((w - m) / 2, pad, m, "s")}${word({ ...st, x: (w - W) / 2 + 60, y: pad + m + 60 })}</svg>`; }
  // the name alone
  files[`fitpilot-wordmark-${name}.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 180 ${W + 40} ${H - 120}">${st.bg ? `<rect x="-20" y="180" width="${W + 40}" height="${H - 120}" fill="${st.bg}"/>` : ""}${word(st)}</svg>`;
}
for (const [f, svg] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), svg);
fs.writeFileSync("/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/wordmark-inline.svg", files["fitpilot-wordmark-mono.svg"]);
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  const png = async (f, wpx, bg) => { const svg = files[f], [, , vw, vh] = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/).slice(1).map(Number), hpx = Math.round(wpx * vh / vw);
    await p.setViewportSize({ width: wpx, height: hpx }); await p.setContent(`<html><body style="margin:0;background:${bg || "transparent"}">${svg.replace("<svg ", `<svg width="${wpx}" height="${hpx}" `)}</body></html>`);
    await p.screenshot({ path: path.join(OUT, f.replace(".svg", ".png")), omitBackground: !bg, clip: { x: 0, y: 0, width: wpx, height: hpx } }); };
  for (const f of Object.keys(files)) if (!f.includes("mono")) await png(f, f.includes("wordmark") ? 1600 : 2000);
  // the brand sheet
  const b64 = (f) => "data:image/png;base64," + fs.readFileSync(path.join(OUT, f)).toString("base64");
  const ic = "data:image/png;base64," + fs.readFileSync(path.resolve(__dirname, "../web/icons/icon-512.png")).toString("base64");
  await p.setViewportSize({ width: 1600, height: 1000 });
  await p.setContent(`<html><body style="margin:0;font-family:system-ui;background:#F4F3EF;color:#0F3B2C">
    <div style="display:grid;grid-template-columns:1.25fr 1fr;grid-template-rows:520px 480px;height:1000px">
      <div style="display:grid;place-items:center;background:#FBFAF7"><img src="${b64("fitpilot-logo-light.png")}" style="width:760px"></div>
      <div style="display:grid;place-items:center;background:#0F3B2C"><img src="${b64("fitpilot-logo-stacked-light.png").replace("light", "light")}" style="display:none"><img src="${b64("fitpilot-logo-dark.png")}" style="width:560px;border-radius:24px"></div>
      <div style="display:flex;align-items:center;justify-content:center;gap:70px;background:#EDEBE5">
        <img src="${b64("fitpilot-logo-stacked-light.png")}" style="height:330px"><img src="${b64("fitpilot-wordmark-light.png")}" style="width:330px"></div>
      <div style="display:flex;align-items:center;justify-content:center;gap:40px;background:#E3E8E4">
        <img src="${ic}" style="width:170px;border-radius:38px;box-shadow:0 16px 40px -18px rgba(0,0,0,.45)"><img src="${ic}" style="width:96px;border-radius:22px"><img src="${ic}" style="width:58px;border-radius:13px"><img src="${ic}" style="width:32px;border-radius:7px"></div>
    </div></body></html>`);
  await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, "fitpilot-brand-sheet.png") }); await b.close(); })();
