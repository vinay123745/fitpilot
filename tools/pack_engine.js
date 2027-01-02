// Calros Core: packs the server's Python engine (server/app/brain with its food and exercise tables) into the page as
// window.__FP_ENGINE, so the same coach runs inside the app and the website (Pyodide) when every AI is busy or offline.
//   node tools/pack_engine.js        rewrites the copy inside web/index.html after a change to server/app/brain
// mobile/build-www.js calls pack() too, so the Android app always carries the current engine.
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const SRV = path.join(__dirname, "..", "server", "app");
function pack() {
  const text = {}, bin = {};
  const add = (rel) => { const f = path.join(SRV, rel), k = "app/" + rel.split(path.sep).join("/");
    if (rel.endsWith(".gz")) bin[k] = fs.readFileSync(f).toString("base64"); else text[k] = fs.readFileSync(f, "utf8"); };
  for (const f of ["__init__.py", "foodindex.py", "foodlite.py", "foodml.py"]) add(f);
  for (const f of fs.readdirSync(path.join(SRV, "brain")).sort()) if (f.endsWith(".py")) add(path.join("brain", f));
  for (const f of ["brain/data/app_data.json", "data/exercises.json", "data/foodml.json.gz", "data/world_foods.json.gz"]) add(f);
  return zlib.gzipSync(Buffer.from(JSON.stringify({ text, bin })), { level: 9 }).toString("base64");
}
function inject(html) {
  const packed = pack(), re = /window\.__FP_ENGINE = "[A-Za-z0-9+/=]*";/;
  if (!re.test(html)) throw new Error("no window.__FP_ENGINE in the page");
  return html.replace(re, () => `window.__FP_ENGINE = "${packed}";`);
}
module.exports = { pack, inject };
if (require.main === module) {
  const f = path.join(__dirname, "..", "web", "index.html");
  fs.writeFileSync(f, inject(fs.readFileSync(f, "utf8")));
  console.log("Calros Core packed into web/index.html");
}
