// Pictures of the 3D model at given points of moves: node formshot.js OUT id@at,id@at,...  (camera: the viewer's default)
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const [OUT, LIST] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: 520, height: 620 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1200);
  await p.evaluate(async () => { const F = window.__fp3d; window.__L = await F.load(); window.__B = await F.body(new URL("3d/body.js", document.baseURI).href); document.body.innerHTML = '<div id="v" style="position:fixed;inset:0;background:#eef2ef"></div>'; });
  for (const it of LIST.split(",")) { const [id, at, az] = it.split("@");
    await p.evaluate(async ([id, at, az]) => { const F = window.__fp3d; if (window.__v) window.__v.dispose(); document.getElementById("v").innerHTML = "";
      window.__v = F.exercise(window.__L.THREE, window.__L.OrbitControls, document.getElementById("v"), { body: window.__B, anat: F.anat, move: F.moves[id], main: [], also: [], label: id, caption: id, at: +at, sweat: 0, pump: 0 });
      await new Promise(r => setTimeout(r, 500));
      if (az) { const c = window.__v.camera, t = window.__v.controls.target, d = c.position.distanceTo(t), a = +az * Math.PI / 180; c.position.set(t.x + d * Math.sin(a), c.position.y, t.z + d * Math.cos(a)); c.lookAt(t); window.__v.draw && window.__v.draw(); await new Promise(r => setTimeout(r, 200)); } }, [id, at, az]);
    await p.screenshot({ path: `${OUT}/${it.replace(/[@.]/g, "_")}.png` }); }
  await b.close(); })();
