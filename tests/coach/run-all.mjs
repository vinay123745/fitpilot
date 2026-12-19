// Runs every *.test.mjs here, one at a time, and exits 1 if any check failed.   cd tests/coach && npm ci && npm test
// screen.test.mjs and steps.test.mjs run in a browser: npm run test:screen, then node steps.test.mjs
import { spawnSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(HERE, ".build"), { recursive: true });
const only = process.argv[2];
const files = fs.readdirSync(HERE).filter((f) => f.endsWith(".test.mjs") && !["screen.test.mjs", "steps.test.mjs"].includes(f) && (!only || f.includes(only))).sort();
let passed = 0, failed = 0, broken = [];
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(HERE, f)], { cwd: HERE, encoding: "utf8", timeout: 240000 });
  const out = (r.stdout || "") + (r.stderr || "");
  const p = (out.match(/^PASS/gm) || []).length + (/(\d+)\/\1 moderation cases right/.test(out) ? Number(out.match(/(\d+)\/\d+ moderation/)[1]) : 0);
  const fl = (out.match(/^FAIL/gm) || []).length;
  passed += p; failed += fl;
  const ok = r.status === 0 && !fl;
  if (!ok) broken.push(f);
  console.log(`${ok ? "ok  " : "FAIL"}  ${f.padEnd(24)} ${String(p).padStart(3)} passed${fl ? `, ${fl} failed` : ""}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (!ok) console.log(out.split("\n").filter((l) => /^FAIL|Error|error/.test(l)).slice(0, 20).map((l) => "      " + l).join("\n"));
}
console.log(`\n${passed} checks passed, ${failed} failed${broken.length ? ` (${broken.join(", ")})` : ""}`);
process.exit(broken.length ? 1 : 0);
