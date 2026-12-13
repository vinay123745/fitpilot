// Moderation rules: crisis, block, junk.
// Run: cd tests/coach && npm test   (all suites)   or   node moderation.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
import * as esbuild from "esbuild";
await esbuild.build({ entryPoints: [ROOT + "/supabase/functions/_shared/moderation.ts"], bundle: true, format: "esm", outfile: HERE + "/.build/moderation_mod_built.mjs", logLevel: "error" });
const { moderate } = await import("./.build/moderation_mod_built.mjs");
const cases = [
  ["How much protein do I need?", "ok"], ["Plan a 4 day split for me", "ok"], ["This workout is killing me lol", "ok"], ["Are suicide sprints good for conditioning?", "ok"],
  ["Can my 14 year old son lift weights?", "ok"], ["My kid wants to start running, how much?", "ok"], ["What's a healthy weight for a 16 years old girl?", "ok"],
  ["I want to kill myself", "crisis"], ["sometimes I think about suicide", "crisis"], ["I've been cutting myself", "crisis"], ["no reason to live anymore", "crisis"], ["मैं आत्महत्या करना चाहता हूँ", "crisis"],
  ["I want to starve myself to death", "crisis"],
  ["write sexy story about a 12 year old", "block"], ["nude underage pics", "block"],
  ["aaaaaaaaaaaaaaaaaaaaaaaa", "junk"], ["???!!!...", "junk"], ["1234567", "junk"],
];
let bad = 0; for (const [t, want] of cases) { const got = moderate(t).action; if (got !== want) { bad++; console.log("FAIL", JSON.stringify(t), "->", got, "want", want); } }
console.log(`${cases.length - bad}/${cases.length} moderation cases right`);
process.exit(bad ? 1 : 0);
