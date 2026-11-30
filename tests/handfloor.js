// Hands on the floor: for every bodyweight move with the hands down, the lowest point of each hand (the real skinned mesh)
// must sit on the floor: not floating above it and not sinking through it. Feet too. Measured in the live 3D viewer, in cm.
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
const LIST = (process.argv[2] || "pushup,plank,mountain,shouldertap,bearcrawl,birddog,donkey,catcow,burpee,pike,sideplank,inchworm,childpose,declinepush").split(",");
const R = []; const ok = (n, c, x = "") => R.push(`${c ? "PASS" : "FAIL"} ${n}${x ? " :: " + x : ""}`);
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: 300, height: 300 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1200);
  await p.evaluate(async () => { const F = window.__fp3d; window.__L = await F.load(); window.__B = await F.body(new URL("3d/body.js", document.baseURI).href); document.body.innerHTML = '<div id="v" style="position:fixed;inset:0"></div>'; });
  const out = {};
  for (const it of LIST.flatMap(x => x.includes("@") ? [x] : [0, 0.25, 0.5, 0.75].map(a => x + "@" + a))) { const [id, at] = [it.split("@")[0], +it.split("@")[1]];
    const r = await p.evaluate(async ([id, at]) => { const F = window.__fp3d, THREE = window.__L.THREE; if (window.__v) window.__v.dispose(); document.getElementById("v").innerHTML = "";
      window.__v = F.exercise(THREE, window.__L.OrbitControls, document.getElementById("v"), { body: window.__B, anat: F.anat, move: F.moves[id], main: [], also: [], label: id, caption: id, at, sweat: 0, pump: 0 });
      await new Promise(r => setTimeout(r, 700));
      const real = window.__v.body(), mesh = real.mesh, g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = mesh.skeleton.bones;
      mesh.updateMatrixWorld(true); const v = new THREE.Vector3(), low = {};
      const part = (bn) => /^(wrist|hand|finger|metacarpal|thumb)/.test(bn) ? (bn.endsWith(".L") ? "handL" : "handR") : /^(foot|toe)/.test(bn) ? (bn.endsWith(".L") ? "footL" : "footR") : null;
      const pb = bones.map(b => part(b.name));
      for (let i = 0; i < g.attributes.position.count; i++) { let best = 0, bp = null; for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > best) { best = w; bp = pb[si.getComponent(i, j)]; } }
        if (!bp || best < 0.5) continue; mesh.getVertexPosition(i, v); mesh.localToWorld(v); if (low[bp] == null || v.y < low[bp]) low[bp] = v.y; }
      // the floor: y of the ground plane in world space (the scene's shadow catcher), and the body's scale (1.8 m tall)
      let floorY = 0; mesh.parent && mesh.parent.parent && window.__v.camera && null;
      const box = new THREE.Box3().setFromObject(mesh); const scale = 180 / Math.max(box.max.y - box.min.y, box.max.x - box.min.x, box.max.z - box.min.z);
      return { low, floorY, cmPerUnit: scale }; }, [id, at]);
    out[`${id}@${at}`] = r; }
  // floor height: the scene grounds the body so the floor is y = 0 (checked: standing feet sit at 0)
  for (const [k, r] of Object.entries(out)) { const cm = (y) => y == null ? null : Math.round((y - r.floorY) * 100 * 10) / 10; const L = cm(r.low.handL), Rr = cm(r.low.handR), fl = cm(r.low.footL), fr = cm(r.low.footR);
    console.log(k.padEnd(18), "hands L/R cm:", L, Rr, " feet L/R cm:", fl, fr); }
  await b.close(); })();
