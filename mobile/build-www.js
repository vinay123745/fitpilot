// Builds www/ (what the Android app carries) from the website's single file: the same app, set to run fully on the
// phone (window.__FP_NATIVE), with FitPilot's engine (Pyodide) and every exercise photo inside the app.
const fs = require("fs"), path = require("path");
const WEB = path.join(__dirname, "..", "web"), OUT = path.join(__dirname, "www");
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
// the website's server scripts aren't part of the app
html = html.replace('<script src="config.js"></script>\n', "").replace('<script src="standalone.js"></script>\n', "");
if (/<script src="(config|standalone)\.js">/.test(html)) throw new Error("server scripts still referenced");
// email accounts: the Supabase project's address and its public (anon / publishable) key, from mobile/supabase.json.
// That key is meant to ship inside apps; the database's row rules decide what it can touch. No file = no accounts.
const SBF = path.join(__dirname, "supabase.json");
const SBC = fs.existsSync(SBF) ? JSON.parse(fs.readFileSync(SBF, "utf8")) : null;
if (SBC && (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SBC.url || "") || !SBC.key || /service_role|sb_secret_/.test(SBC.key + JSON.stringify(SBC)))) throw new Error("supabase.json needs { url: https://<ref>.supabase.co, key: <anon or publishable key> } and never the secret key");
if (SBC && /^eyJ/.test(SBC.key)) { const role = JSON.parse(Buffer.from(SBC.key.split(".")[1], "base64url").toString()).role; if (role !== "anon") throw new Error("supabase.json: use the anon key, not " + role); }
// AdMob: rewarded ads earn AI prompts. IDs from mobile/admob.json (Google's test ids until FitPilot's own are set);
// the app id goes into Android's resources, the rewarded unit id into the page.
const ADM = JSON.parse(fs.readFileSync(path.join(__dirname, "admob.json"), "utf8"));
if (!/^ca-app-pub-\d{16}~\d{10}$/.test(ADM.appId || "") || !/^ca-app-pub-\d{16}\/\d{10}$/.test(ADM.rewardedId || "")) throw new Error("admob.json needs appId (ca-app-pub-…~…) and rewardedId (ca-app-pub-…/…)");
const ADM_TEST = ADM.appId.startsWith("ca-app-pub-3940256099942544");
fs.writeFileSync(path.join(__dirname, "android", "app", "src", "main", "res", "values", "admob.xml"),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="admob_app_id" translatable="false">${ADM.appId}</string>\n</resources>\n`);
html = html.replace("<head>", '<head>\n<script>window.__FP_NATIVE = true;' + (SBC ? " window.__FP_SB = " + JSON.stringify({ url: SBC.url, key: SBC.key }) + ";" : "")
  + " window.__FP_ADMOB = " + JSON.stringify({ rewarded: ADM.rewardedId, test: ADM_TEST }) + ";</script>");
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', "");
// Android draws the app edge to edge: Capacitor passes the status and navigation bar sizes as --safe-area-inset-*,
// which older WebViews don't give through env(); use them first
html = html.replace(/env\(safe-area-inset-(top|right|bottom|left)(, *[^)]*)?\)/g, (m, side) =>
  side === "top" ? "var(--fp-top)" : `var(--safe-area-inset-${side}, ${m})`);
// On the phone every screen starts a clear gap below the status bar (the fairy lights hang in that gap, not over the
// titles), and a solid strip sits behind the navigation buttons so text never shows through them
const PHONE_CSS = `<style id="fp-phone">
:root { --fp-bar: var(--safe-area-inset-top, env(safe-area-inset-top, 0px)); --fp-top: calc(var(--fp-bar) + 22px); }
body::before { background: var(--sky-c0, var(--surface)); box-shadow: 0 1px 0 rgba(0,0,0,.02); }
#wxlights { top: calc(var(--fp-bar) + 2px) !important; height: 24px !important; z-index: 11 !important; }
.toast, body.ad-banner .toast, body.has-tabs .toast { top: calc(var(--fp-top) + 62px) !important; }
/* one clear font, bundled in the app so it shows the same offline: Manrope everywhere, titles bold, small labels readable */
@font-face { font-family: "Manrope"; font-style: normal; font-display: swap; font-weight: 200 800; src: url(fonts/manrope-latin.woff2) format("woff2-variations");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: "Manrope"; font-style: normal; font-display: swap; font-weight: 200 800; src: url(fonts/manrope-latin-ext.woff2) format("woff2-variations");
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
:root, :root[data-skin] { --font: "Manrope", system-ui, sans-serif !important; --serif: "Manrope", system-ui, sans-serif !important; --mono: "Manrope", system-ui, sans-serif !important;
  --italic: "Manrope", system-ui, sans-serif !important; --wl-serif: "Manrope", system-ui, sans-serif !important; }
body { font-family: "Manrope", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
.welcome { --wl-serif: "Manrope", system-ui, sans-serif !important; }
.welcome :is(h1, h2, .wl-h, .wl-quote) { font-weight: 700 !important; letter-spacing: -.01em; }
:root[data-skin] :is(.display, .hero-num, .hdr h1, .pay-hero h1, .datebtn, .greet-h, .tk-num, .pprice, .scard .head, .dialnum .v.big, .pw-h, .pw-sh) { font-weight: 700 !important; letter-spacing: -.01em !important; }
:root[data-skin] .greet-s { font-weight: 500 !important; letter-spacing: 0 !important; font-size: 14px !important; }
.gh, .gh3 { font-family: "Manrope", system-ui, sans-serif !important; font-weight: 800 !important; letter-spacing: -.01em !important; }
:root[data-skin] :is(.overline, .tk-lab, .ob-k, .ob-foot, .wday .tiny, .card > .label:first-child, .card > .between:first-child > .label, .who, .navhead, .xhead) {
  font-weight: 700 !important; letter-spacing: .05em !important; font-size: 12px !important; }
/* the workout day and exercise pages start below the status-bar strip, with a clear back arrow at the top left */
body { padding-top: var(--fp-top); }
.wl-panel { padding-top: 28px !important; }
/* a workout in progress (full screen) starts below the status-bar strip too; its top bar sticks right there */
.pdhero.gbook { padding-top: 70px; }   /* room for the back arrow above the exercise photos */
.fullscreen { top: var(--fp-top) !important; }
.fullscreen :is(.hdr, .top, .planhead) { top: 0 !important; }   /* the page starts below the status-bar strip, so sticky headers never cover the first card */
.pdhero .pdback { top: 14px !important; left: 14px !important; width: 46px; height: 46px; background: #fff !important; color: #10201a !important; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
/* buttons pinned to the bottom sit on a solid bar, so the page never shows through behind them */
.dock { background: var(--surface, #fff); box-shadow: 0 -1px 0 var(--line, rgba(0,0,0,.08)), 0 -8px 20px rgba(0,0,0,.06); }
/* comfortable side margins on phones: cards and text never run close to the screen edges */
.pad { padding-left: max(20px, var(--safe-area-inset-left, 0px)) !important; padding-right: max(20px, var(--safe-area-inset-right, 0px)) !important; }
.composer > div { padding-left: max(18px, var(--safe-area-inset-left, 0px)) !important; padding-right: max(18px, var(--safe-area-inset-right, 0px)) !important; }
html::after { content: ""; position: fixed; left: 0; right: 0; bottom: 0; z-index: 7; pointer-events: none;
  height: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)); background: var(--surface); }
</style>
</head>`;
// the phone app uses its bundled font: no Google Fonts download (works offline, no font flash)
const before = html.length;
html = html.replace(/<link rel="preconnect" href="https:\/\/fonts\.g(oogleapis|static)\.com"[^>]*>\n?/g, "")
  .replace(/\{ const l = document\.createElement\("link"\); l\.rel = "stylesheet"; l\.href = "https:\/\/fonts\.googleapis\.com[^"]*"; document\.head\.appendChild\(l\); \}/, "");
if (/fonts\.googleapis\.com/.test(html) || before - html.length < 200) throw new Error("Google Fonts loader not removed");
if (!html.includes("</head>")) throw new Error("no </head>");
html = html.replace("</head>", PHONE_CSS);
if (/env\(safe-area-inset-top/.test(html.replace(PHONE_CSS, ""))) throw new Error("top inset left unpatched");
// Calros Core: the current server engine (server/app/brain) goes into the page, replacing the copy in web/index.html
html = require("../tools/pack_engine.js").inject(html);
fs.writeFileSync(path.join(OUT, "index.html"), html);
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });
copy(path.join(WEB, "exercise-photos"), path.join(OUT, "exercise-photos"));
copy(path.join(WEB, "icons"), path.join(OUT, "icons"));
const FONT = path.join(__dirname, "node_modules", "@fontsource-variable", "manrope", "files");
fs.mkdirSync(path.join(OUT, "fonts"));
fs.copyFileSync(path.join(FONT, "manrope-latin-wght-normal.woff2"), path.join(OUT, "fonts", "manrope-latin.woff2"));
fs.copyFileSync(path.join(FONT, "manrope-latin-ext-wght-normal.woff2"), path.join(OUT, "fonts", "manrope-latin-ext.woff2"));
const PY = path.join(__dirname, "node_modules", "pyodide");
fs.mkdirSync(path.join(OUT, "pyodide"));
for (const f of ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) fs.copyFileSync(path.join(PY, f), path.join(OUT, "pyodide", f));
// Form Check: MediaPipe Pose (Apache-2.0) runs inside the app, so a lifter's video never leaves the phone.
// The full landmark model and the SIMD build (every current Android WebView has SIMD); the lite/heavy models stay out.
const MP = path.join(__dirname, "node_modules", "@mediapipe", "pose");
fs.mkdirSync(path.join(OUT, "vendor", "mediapipe-pose"), { recursive: true });
for (const f of ["pose.js", "pose_web.binarypb", "pose_solution_packed_assets.data", "pose_solution_packed_assets_loader.js", "pose_solution_simd_wasm_bin.js", "pose_solution_simd_wasm_bin.wasm", "pose_solution_simd_wasm_bin.data", "pose_landmark_full.tflite", "README.md"])
  fs.copyFileSync(path.join(MP, f), path.join(OUT, "vendor", "mediapipe-pose", f));
console.log("www built:", fs.readdirSync(OUT).join(", "));
