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
html = html.replace("<head>", '<head>\n<script>window.__FP_NATIVE = true;' + (SBC ? " window.__FP_SB = " + JSON.stringify({ url: SBC.url, key: SBC.key }) + ";" : "") + "</script>");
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
/* comfortable side margins on phones: cards and text never run close to the screen edges */
.pad { padding-left: max(20px, var(--safe-area-inset-left, 0px)) !important; padding-right: max(20px, var(--safe-area-inset-right, 0px)) !important; }
.composer > div { padding-left: max(18px, var(--safe-area-inset-left, 0px)) !important; padding-right: max(18px, var(--safe-area-inset-right, 0px)) !important; }
html::after { content: ""; position: fixed; left: 0; right: 0; bottom: 0; z-index: 7; pointer-events: none;
  height: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)); background: var(--surface); }
</style>
</head>`;
if (!html.includes("</head>")) throw new Error("no </head>");
html = html.replace("</head>", PHONE_CSS);
if (/env\(safe-area-inset-top/.test(html.replace(PHONE_CSS, ""))) throw new Error("top inset left unpatched");
fs.writeFileSync(path.join(OUT, "index.html"), html);
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });
copy(path.join(WEB, "exercise-photos"), path.join(OUT, "exercise-photos"));
copy(path.join(WEB, "icons"), path.join(OUT, "icons"));
const PY = path.join(__dirname, "node_modules", "pyodide");
fs.mkdirSync(path.join(OUT, "pyodide"));
for (const f of ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) fs.copyFileSync(path.join(PY, f), path.join(OUT, "pyodide", f));
console.log("www built:", fs.readdirSync(OUT).join(", "));
