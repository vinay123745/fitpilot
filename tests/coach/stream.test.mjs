// Streaming /chat: failover, timeouts, errors, refunds.
// Run: cd tests/coach && npm test   (all suites)   or   node stream.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
import * as esbuild from "esbuild";
import http from "node:http";
const plugin = { name: "stub", setup(b) {
  b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: HERE + "/lib/stubdb.mjs", external: true }));
  b.onResolve({ filter: /^jsr:/ }, () => ({ path: "x", namespace: "empty" }));
  b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" })); } };
await esbuild.build({ entryPoints: [ROOT + "/supabase/functions/chat/index.ts"], bundle: true, format: "esm", platform: "node", outfile: HERE + "/.build/stream_chat.mjs", plugins: [plugin], logLevel: "error" });

// fake providers: mode decides what each one does
const modes = {};
const srv = http.createServer(async (req, res) => {
  const name = req.url.split("/")[1]; let body = ""; for await (const c of req) body += c; const j = JSON.parse(body);
  const m = modes[name] || "ok";
  if (m === "429") { res.writeHead(429, { "retry-after": "30" }); return res.end("rate limited"); }
  if (m === "401") { res.writeHead(401); return res.end("bad key"); }
  if (m === "hang") return;   // never answers
  if (m === "json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ choices: [{ message: { content: "Whole answer at once." }, finish_reason: "stop" }] })); }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const parts = m === "think" ? ["<thi", "nk>secret plan</th", "ink>\n\nDrink ", "water."] : m === "empty" ? [] : ["Hello", " from ", name, "!"];
  for (const p of parts) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`); await new Promise(r => setTimeout(r, 30)); }
  if (m === "break") { res.destroy(); return; }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: m === "long" ? "length" : "stop" }], usage: { total_tokens: 123 } })}\n\n`);
  res.end("data: [DONE]\n\n");
}).listen(0);
await new Promise(r => srv.on("listening", r));
const port = srv.address().port;

// Deno stand-in: env points every provider at the fake server
const envs = { SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "s", AI_CHAIN: "extra1,extra2", PAID_AI_DAILY_LIMIT: "5" };
for (const i of [1, 2]) { envs[`AI_EXTRA_${i}_URL`] = `http://127.0.0.1:${port}/p${i}`; envs[`AI_EXTRA_${i}_MODEL`] = `model-${i}`; envs[`AI_EXTRA_${i}_KEY`] = "k"; }
let handler; globalThis.Deno = { env: { get: (k) => envs[k] }, serve: (h) => { handler = h; } };
const { state, calls } = await import("./lib/stubdb.mjs");
await import("./.build/stream_chat.mjs");

async function call(opts = {}) {
  const res = await handler(new Request("http://f/chat", { method: "POST", headers: { authorization: `Bearer ${opts.jwt || "good"}`, "content-type": "application/json" },
    body: JSON.stringify({ messages: opts.messages || [{ role: "user", content: "hi" }], ticket: "t1" }) }));
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("event-stream")) return { status: res.status, json: await res.json() };
  const txt = await res.text(); const ev = [...txt.matchAll(/event: (\w+)\ndata: (.*)\n/g)].map(m => [m[1], JSON.parse(m[2])]);
  return { status: res.status, text: ev.filter(e => e[0] === "delta").map(e => e[1].t).join(""), events: ev.map(e => e[0]).join(","), last: ev[ev.length - 1] };
}
const results = [];
const check = (name, ok, got) => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  got " + JSON.stringify(got)}`);
const reset = () => { for (const k in modes) delete modes[k]; Object.assign(state, { ticketOk: true, burstOk: true, budgetOk: true }); calls.length = 0; };

let r;
reset(); r = await call(); check("streams the answer word by word", r.text === "Hello from p1!" && r.events === "meta,delta,delta,delta,delta,done", r);
reset(); modes.p1 = "429"; r = await call(); check("busy AI is rested, next one answers", r.text === "Hello from p2!" && calls.some(c => c[0] === "rest"), r);
reset(); modes.p1 = "401"; r = await call(); check("refused key moves on", r.text === "Hello from p2!", r);
reset(); modes.p1 = "think"; r = await call(); check("hides <think> notes split across chunks", r.text === "Drink water.", r);
reset(); modes.p1 = "json"; r = await call(); check("provider that doesn't stream still works", r.text === "Whole answer at once.", r);
reset(); modes.p1 = "empty"; r = await call(); check("empty answer moves on", r.text === "Hello from p2!", r);
reset(); modes.p1 = "long"; r = await call(); check("cut-off answer is marked truncated", r.last[0] === "done" && r.last[1].truncated === true, r);
reset(); modes.p1 = "break"; r = await call(); check("broken stream after words -> interrupted, words kept", r.text === "Hello from p1!" && r.last[1].code === "interrupted", r);
reset(); modes.p1 = "429"; modes.p2 = "429"; r = await call(); check("nobody answers -> busy and prompt refunded", r.last[1].code === "busy" && calls.some(c => c[0] === "refund_ticket"), r);
reset(); r = await call({ jwt: "bad" }); check("not logged in -> 401", r.status === 401 && r.json.code === "signed_out", r);
reset(); state.ticketOk = false; r = await call(); check("no prompt pass -> 402", r.status === 402, r);
reset(); state.burstOk = false; r = await call(); check("too many a minute -> 429", r.status === 429 && r.json.code === "slow_down" && !calls.some(c => c[0] === "use_ticket"), r);
reset(); r = await call({ messages: [{ role: "user", content: "x".repeat(2001) }] }); check("message too long -> 413", r.status === 413, r);
reset(); r = await call({ messages: [{ role: "assistant", content: "hi" }] }); check("last message must be the user's -> 400", r.status === 400, r);
reset(); modes.p1 = "hang"; let t0 = Date.now(); r = await call(); check("AI that never answers is skipped after 20 s", r.text === "Hello from p2!" && Date.now() - t0 < 23000, { ...r, ms: Date.now() - t0 });
console.log(results.join("\n")); srv.close(); process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
