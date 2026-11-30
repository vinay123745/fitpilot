// close-up of the hands on the floor: handshot.js OUT move@at,...  (camera low and close, looking at the hands)
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const [OUT, LIST] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: 420, height: 420 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1200);
  await p.evaluate(async () => { const F = window.__fp3d; window.__L = await F.load(); window.__B = await F.body(new URL("3d/body.js", document.baseURI).href); document.body.innerHTML = '<div id="v" style="position:fixed;inset:0"></div>'; });
  for (const item of LIST.split(",")) { const [id, at, side] = item.split(/[@:]/);
    await p.evaluate(async ([id, at, side]) => { const F = window.__fp3d, THREE = window.__L.THREE; if (window.__v) window.__v.dispose(); document.getElementById("v").innerHTML = "";
      const v = window.__v = F.exercise(THREE, window.__L.OrbitControls, document.getElementById("v"), { body: window.__B, anat: F.anat, move: F.moves[id], main: [], also: [], label: id, caption: id, at: Number(at), sweat: 0, pump: 0 });
      v.body().setAnat(false); v.setAutoRotate(false); document.querySelectorAll(".fp3d-ctl,.fp3d-look,.fp3d-meter,.fp3d-cap").forEach(e => e.remove());
      await new Promise(r => setTimeout(r, 600));
      const real = v.body(); real.root.updateMatrixWorld(true); const h = real.joint("wrist.L").clone().add(real.joint("wrist.R")).multiplyScalar(0.5), hw = real.joint("wrist.L"), body = real.joint("spine03");
      const away = new THREE.Vector3(h.x - body.x, 0, h.z - body.z).normalize(), lat = new THREE.Vector3(0, 1, 0).cross(away).normalize();
      const dir = side === "s" ? lat : away.clone().add(lat.clone().multiplyScalar(0.6)).normalize();
      const tgt = (side === "s" ? hw : h).clone(); tgt.y = Math.max(0.03, tgt.y * 0.6);
      v.controls.target.copy(tgt); v.camera.position.copy(tgt.clone().addScaledVector(dir, 0.55).add(new THREE.Vector3(0, 0.06, 0))); v.controls.update(); }, [id, at, side]);
    await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/${id}-${at}-${side || "f"}.png` }); }
  await b.close(); })();
