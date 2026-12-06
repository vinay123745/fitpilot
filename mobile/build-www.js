// Builds www/ (what the Android app carries) from the website's single file: the same app, set to run fully on the
// phone (window.__FP_NATIVE), with FitPilot's engine (Pyodide) and every exercise photo inside the app.
const fs = require("fs"), path = require("path");
const WEB = path.join(__dirname, "..", "web"), OUT = path.join(__dirname, "www");
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
// the website's server scripts aren't part of the app
html = html.replace('<script src="config.js"></script>\n', "").replace('<script src="standalone.js"></script>\n', "");
if (/<script src="(config|standalone)\.js">/.test(html)) throw new Error("server scripts still referenced");
html = html.replace("<head>", '<head>\n<script>window.__FP_NATIVE = true;</script>');
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', "");
// Android draws the app edge to edge: Capacitor passes the status and navigation bar sizes as --safe-area-inset-*,
// which older WebViews don't give through env(); use them first
html = html.replace(/env\(safe-area-inset-(top|right|bottom|left)(, *[^)]*)?\)/g, (m, side) => `var(--safe-area-inset-${side}, ${m})`);
fs.writeFileSync(path.join(OUT, "index.html"), html);
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });
copy(path.join(WEB, "exercise-photos"), path.join(OUT, "exercise-photos"));
copy(path.join(WEB, "icons"), path.join(OUT, "icons"));
const PY = path.join(__dirname, "node_modules", "pyodide");
fs.mkdirSync(path.join(OUT, "pyodide"));
for (const f of ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) fs.copyFileSync(path.join(PY, f), path.join(OUT, "pyodide", f));
console.log("www built:", fs.readdirSync(OUT).join(", "));
