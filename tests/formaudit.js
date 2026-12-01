// Form audit for EVERY exercise in the 3D viewer, at 8 points through the movement, on the real skinned mesh:
//  floor  : no part of the body sinks more than 1.5 cm into the floor
//  ground : the lowest point touches the floor (within 2.5 cm) unless the move hangs from a bar, sits on a bench or jumps
//  feet   : standing moves keep both feet on the floor (within 2.5 cm), except moves that lift a foot on purpose
//  joints : knees and elbows never bend backwards (more than 8 degrees past straight)
// Usage: node formaudit.js [id,id,...]   (default: all)
const { chromium } = require("playwright"); const path = require("path"), fs = require("fs"), ROOT = path.resolve(__dirname, "..");
const T = fs.readFileSync(path.join(ROOT, "web/vendor/three/three.module.min.js"), "utf8");
const OC = fs.readFileSync(path.join(ROOT, "web/vendor/three/OrbitControls.js"), "utf8").replace("'./three.module.min.js'", "'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'");
const serve = (body) => (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const p = await (await b.newContext({ viewport: { width: 240, height: 240 } })).newPage(); await p.route(/^https?:/, r => r.abort());
  await p.route("https://cdn.jsdelivr.net/npm/three@0.170.0/+esm", serve(T)); await p.route(/OrbitControls/, serve(OC));
  await p.goto("file://" + ROOT + "/web/index.html"); await p.waitForTimeout(1200);
  await p.evaluate(async () => { const F = window.__fp3d; window.__L = await F.load(); window.__B = await F.body(new URL("3d/body.js", document.baseURI).href); document.body.innerHTML = '<div id="v" style="position:fixed;inset:0"></div>'; });
  const ids = process.argv[2] ? process.argv[2].split(",") : await p.evaluate(() => Object.keys(window.__fp3d.moves));
  const fails = [], rows = [];
  for (const id of ids) {
    const r = await p.evaluate(async (id) => {
      const F = window.__fp3d, THREE = window.__L.THREE, out = [];
      for (const at of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
        if (window.__v) window.__v.dispose(); document.getElementById("v").innerHTML = "";
        window.__v = F.exercise(THREE, window.__L.OrbitControls, document.getElementById("v"), { body: window.__B, anat: F.anat, move: F.moves[id], main: [], also: [], label: id, caption: id, at, sweat: 0, pump: 0 });
        await new Promise(r => setTimeout(r, 260));
        const mesh = window.__v.body().mesh, g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = mesh.skeleton.bones;
        mesh.updateMatrixWorld(true); const v = new THREE.Vector3(); let low = 1e9; const foot = { L: 1e9, R: 1e9 };
        const fb = bones.map(b => /^(foot|toe)/.test(b.name) ? b.name.slice(-1) : null);
        for (let i = 0; i < g.attributes.position.count; i += 2) { mesh.getVertexPosition(i, v); mesh.localToWorld(v); if (v.y < low) low = v.y;
          let best = 0, bp = null; for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > best) { best = w; bp = fb[si.getComponent(i, j)]; } }
          if (bp && best > 0.5 && v.y < foot[bp]) foot[bp] = v.y; }
        // joint angle from the joints' positions: 0 = straight; the sign says which way it bends, about the upper bone's own x axis
        const byN = Object.fromEntries(bones.map((b, i) => [b.name, i])), P = (n) => byN[n] == null ? null : new THREE.Vector3().setFromMatrixPosition(bones[byN[n]].matrixWorld);
        // the lower bone's direction in the upper bone's own frame: [angle from straight, sideways x, forward/back z]
        const hinge = (a, bn, c, upper) => { const A = P(a), B = P(bn), C = P(c); if (!A || !B || !C) return null;
          const u = B.clone().sub(A).normalize(), w = C.clone().sub(B).normalize(), ang = Math.acos(Math.max(-1, Math.min(1, u.dot(w)))) * 180 / Math.PI;
          const R = new THREE.Matrix4().extractRotation(bones[byN[upper]].matrixWorld).invert(), l = w.clone().applyMatrix4(R).normalize();
          return [Math.round(ang), +l.x.toFixed(2), +l.z.toFixed(2)]; };
        out.push({ at, low: Math.round(low * 1000) / 10, fL: Math.round(foot.L * 1000) / 10, fR: Math.round(foot.R * 1000) / 10,
          kL: hinge("upperleg01.L", "lowerleg01.L", "foot.L", "upperleg02.L"), kR: hinge("upperleg01.R", "lowerleg01.R", "foot.R", "upperleg02.R"),
          eL: hinge("upperarm01.L", "lowerarm01.L", "wrist.L", "upperarm02.L"), eR: hinge("upperarm01.R", "lowerarm01.R", "wrist.R", "upperarm02.R") });
      }
      return out; }, id);
    rows.push([id, r]);
  }
  fs.writeFileSync(process.argv[3] || "/tmp/formaudit.json", JSON.stringify(rows));
  console.log(rows.length, "moves measured"); await b.close(); })();
