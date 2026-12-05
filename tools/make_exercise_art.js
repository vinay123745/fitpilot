// Renders the exercise illustrations FitPilot shows (no 3D in the app): for every movement a start and a finish picture
// (realistic skin, target muscles glowing) and a muscle map (front and back, muscle view, the worked muscles marked).
// Usage: node tools/make_exercise_art.js OUTDIR [id,id,...] [px]
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const [OUT, LIST, PXS] = process.argv.slice(2), PX = Number(PXS) || 640; fs.mkdirSync(OUT, { recursive: true });
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: PX, height: PX } })).newPage(); await p.route(/^https?:/, r => r.abort());
  await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1500);
  await p.evaluate(async () => { const F = window.__fp3d; window.__L = await F.load(); window.__B = await F.body(new URL("3d/body.js", document.baseURI).href); document.body.innerHTML = '<div id="v" style="position:fixed;inset:0"></div>'; });
  if (process.env.MAPSKIN) await p.evaluate((s) => { window.__MAPSKIN = s; }, process.env.MAPSKIN);
  const info = await p.evaluate(() => window.__exInfo());
  const ids = LIST ? LIST.split(",") : Object.keys(info);
  for (const id of ids) {
    const shots = await p.evaluate(async ([id, px]) => {
      const F = window.__fp3d, L = window.__L, I = window.__exInfo()[id], out = {};
      const shot = async (move, at, skin, view, main, also) => { const host = document.getElementById("v"); host.innerHTML = "";
        const h = F.exercise(L.THREE, L.OrbitControls, host, { body: window.__B, anat: F.anat, move, main, also, kg: view ? 0 : I.kg, equip: view ? "none" : undefined, thumb: true, at, size: px, skin, sweat: 0, pump: 0 });
        if (view) { const t = h.controls.target, c = h.camera, d = c.position.distanceTo(t) * 0.92, sg = view === "front" ? 1 : -1;   // straight on: the body faces +x
          c.position.set(t.x + sg * d, t.y + 0.05, t.z); c.lookAt(t); h.controls.update(); }
        await new Promise(r => setTimeout(r, 300)); h.draw(); const url = h.renderer.domElement.toDataURL("image/png"); h.dispose(); return url; };
      out.start = await shot(F.moves[id], I.start, "skin", null, I.main, I.also);
      out.finish = await shot(F.moves[id], I.finish, "skin", null, I.main, I.also);
      const bare = Object.assign({}, F.moves.stand, { gear: undefined, stat: undefined });   // standing, hands empty
      out.front = await shot(bare, 0, window.__MAPSKIN || "muscles", "front", I.main, I.also);
      out.back = await shot(bare, 0, window.__MAPSKIN || "muscles", "back", I.main, I.also);
      return out; }, [id, PX]);
    for (const [k, url] of Object.entries(shots)) fs.writeFileSync(path.join(OUT, `${id}-${k}.png`), Buffer.from(url.split(",")[1], "base64"));
    process.stdout.write(id + " ");
  }
  console.log("\n" + ids.length + " exercises drawn"); await b.close(); })();
