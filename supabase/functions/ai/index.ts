// Calros AI: answers one app prompt (text, or a meal photo with a vision model). The app first asks the database for a prompt (start_prompt), which checks the
// person's allowance (Pro: 50 a day, Pro + Form Check: 100, then ads; Free: 2 ads per prompt) and returns a short-lived pass. This function
// only answers with that pass, then asks the AI providers in order: every free key first, paid backups last. A provider
// that is busy, out of its free allowance or misconfigured is rested for a while (shared through the ai_rest table),
// so nobody waits on it. If no provider can answer, the prompt is given back.
//
// Keys live only in this function's secrets (Supabase → Edge Functions → Secrets), with the names in the FitPilot
// free AI keys guide. Free: GEMINI_API_KEY, HETZNER_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, CLOUDFLARE_API_TOKEN +
// CLOUDFLARE_ACCOUNT_ID, CEREBRAS_API_KEY, ZAI_API_KEY, NVIDIA_API_KEY, LLM7_API_KEY, OPENROUTER_API_KEY, MODELSCOPE_API_KEY, GLM_API_KEY,
// OLLAMA_API_KEY, QWEN_API_KEY (Alibaba Model Studio; QWEN_BASE_URL for your region), SILICONFLOW_API_KEY, COHERE_API_KEY. Older keys still used if you have them: SAMBANOVA_API_KEY, HF_TOKEN, CHUTES_API_KEY.
// Paid backups (capped by PAID_AI_DAILY_LIMIT): DEEPSEEK_API_KEY, OPENROUTER_PAID=true (every major model through one
// key), ANTHROPIC_API_KEY (Claude; CLAUDE_FIRST=true puts it before the free keys), OPENAI_API_KEY (GPT), XAI_API_KEY (Grok). Plus AI_EXTRA_1..5_URL/_KEY/_MODEL for any OpenAI-compatible service.
// Each provider tries its models in order; a model a key can't use is skipped for 6 hours. Basic work (short chat, logging food,
// quick answers) tries each provider's small models first and only moves up to bigger ones when needed; plans, meal photos
// and long questions start with the big ones. The app sends task (its kind of request) or level (light / heavy).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

type P = { name: string; url: string; models: string[]; key: string; paid: boolean; vision: string[] };
// models that can read a meal photo, per provider, best first (override with <NAME>_VISION_MODEL); providers without one are skipped for photos
const VISION: Record<string, string[]> = {
  gemini: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-2.5-flash"],
  hetzner: ["glm-5.3-flash"],
  groq: ["qwen/qwen3.8-27b", "meta-llama/llama-4-scout-17b-16e-instruct"], cerebras: ["inkling-2-small"],
  mistral: ["mistral-medium-latest", "mistral-small-latest", "ministral-14b-latest", "ministral-8b-latest", "pixtral-12b-2409"],
  cloudflare: ["@cf/zai-org/glm-5.3-flash", "@cf/qwen/qwen3.8-27b", "@cf/moonshotai/kimi-k2.6", "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"],
  zai: ["glm-4.6v-flash", "glm-4.5v"], glm: ["glm-4v-flash"],
  nvidia: ["moonshotai/kimi-k2.6", "qwen/qwen3.5-397b-a17b", "mistralai/mistral-large-3-675b-instruct-2512", "mistralai/mistral-small-4-119b-2603", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", "nvidia/nemotron-nano-12b-v2-vl"],
  openrouter: ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-31b-it:free", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"],
  sambanova: [], siliconflow: [], cohere: [],
  modelscope: ["Qwen/Qwen2.5-VL-72B-Instruct"], qwen: ["qwen3-vl-plus", "qwen-vl-max", "qwen-vl-plus"],
  deepseek: [], anthropic: ["claude-haiku-5-5", "claude-sonnet-5-5"], openrouterpaid: ["openrouter/auto"], openai: ["gpt-5.4-mini"], xai: ["grok-4.3"] };
// providers whose daily limit is for the whole key, not per model
const WIDE = new Set(["openrouter", "llm7", "cohere", "siliconflow"]);
// model size from its name: 0 small and fast, 1 normal, 2 big. Basic work starts on small models and only moves up when
// a small one can't answer (busy, cut off, bad JSON); plans, photos and long questions start on the big ones.
const BIG = /(ultra|large|opus|sonnet|qwen4|[-_]max|kimi|minimax|deepseek-v4-pro|-pro\b|medium|super|(119|120|122|235|397|405|480|550|671|675)b)/i;
const SMALL = /(lite|nano|(^|[-_/])mini\b|micro|lightning|haiku|turbo|instant|small|ministral|nemo\b|r7b|granite|lfm|flint|muse-ember|a3b|a4b|(^|[-_/:])(1\.7|3|7|8|9|12|20|26|27|30|32|36)b)/i;
const size = (m: string) => (BIG.test(m) ? 2 : SMALL.test(m) ? 0 : 1);
// app task kinds that need the bigger models (everything else is basic work)
const HEAVY_TASKS = new Set(["plan", "meals", "day", "custom", "coach", "strength", "sport", "profile"]);
const HEAVY_WORDS = /\b(plan|program(me)?|schedule|week|analy[sz]e|compare|explain|why|diet|injur|periodi[sz])/i;
const env = (k: string, d = "") => (Deno.env.get(k) || d).trim();

// Free allowances, so no key ever runs out: each budget stops at AI_SAFE_SHARE (90%) of the provider's free limit, and the
// daily and monthly ones are released gradually through the day / month (10% at the start, all of it by early evening),
// so the allowance isn't used up in the morning. A model or provider over its budget is skipped; when every budget is
// used, the app answers from its built-in engine instead. Override a limit with <NAME>_RPM / _RPD / _TPD / _RPMO / _TPMO
// (e.g. OPENROUTER_RPD=1000 after a $10 top-up). Counts live in the ai_usage table (migration 20261212_ai_budgets.sql).
type B = { per?: "model"; rpm?: number; rpd?: number; tpd?: number; rpmo?: number; tpmo?: number; tz?: string };
const BUDGET: Record<string, (m: string) => B> = {
  gemini: (m) => ({ per: "model", tz: "America/Los_Angeles", ...(/gemma/.test(m) ? { rpm: 30, rpd: 14400 } : /lite/.test(m) ? { rpm: 15, rpd: 1000 } : { rpm: 10, rpd: 250 }) }),
  hetzner: () => ({ rpm: 10 }),
  groq: (m) => ({ per: "model", rpm: 30, ...(/8b-instant/.test(m) ? { rpd: 14400, tpd: 500000 } : { rpd: 1000, tpd: 200000 }) }),
  cerebras: () => ({ per: "model", rpm: 30, rpd: 14400, tpd: 1000000 }),
  mistral: () => ({ rpm: 60, tpmo: 1000000000 }),          // 1B tokens a month; MISTRAL_PER_MODEL=true counts it for each model
  cloudflare: () => ({ tpd: 166000 }),                     // 10,000 free neurons a day, about 5M tokens a month
  zai: () => ({ rpm: 20 }), glm: () => ({ rpm: 20 }),
  nvidia: () => ({ rpm: 40 }),
  llm7: () => ({ rpm: 30, tpd: 100000 }),
  openrouter: () => ({ rpm: 20, rpd: 50 }),
  modelscope: () => ({ rpd: 2000 }),
  ollama: () => ({ rpd: 100 }),
  qwen: () => ({ per: "model", tpmo: 300000 }),            // one-time 1M tokens per model for 90 days, spread over 3 months
  siliconflow: () => ({ rpm: 100, rpd: 1000 }),
  cohere: () => ({ rpm: 20, rpmo: 1000 }),
};
const SAFE = Math.min(1, Math.max(0.1, Number(env("AI_SAFE_SHARE", "0.9")) || 0.9));
function clock(tz = "UTC") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`, mins = Number(p.hour) * 60 + Number(p.minute), dim = new Date(Date.UTC(+p.year, +p.month, 0)).getUTCDate();
  return { day, month: `${p.year}-${p.month}`, minute: `${day}T${p.hour}:${p.minute}`, dayFrac: mins / 1440, monthFrac: (Number(p.day) - 1 + mins / 1440) / dim };
}
// share of a daily or monthly limit open by now: `start` at the beginning, rising to all of it (times SAFE) ~80% of the way through
const paced = (cap: number, frac: number, start: number) => Math.max(1, Math.floor(cap * SAFE * Math.min(1, start + frac * (1 + start))));
function budgetFor(name: string, model: string) {
  const f = BUDGET[name]; if (!f) return { items: [] as { k: string; req?: number; tok?: number }[], perModel: false };
  const b: B = { ...f(model) }, N = name.toUpperCase();
  if (env(`${N}_PER_MODEL`) === "true") b.per = "model";     // when the provider's console shows the limit is per model
  for (const [k, e] of [["rpm", "RPM"], ["rpd", "RPD"], ["tpd", "TPD"], ["rpmo", "RPMO"], ["tpmo", "TPMO"]] as const) { const v = Number(env(`${N}_${e}`)); if (v > 0) b[k] = v; }
  const c = clock(b.tz), who = b.per === "model" ? `${name}:${model}` : name, items: { k: string; req?: number; tok?: number }[] = [];
  if (b.rpm) items.push({ k: `${who}|m|${c.minute}`, req: Math.max(1, Math.floor(b.rpm * SAFE)) });
  if (b.rpd || b.tpd) items.push({ k: `${who}|d|${c.day}`, req: b.rpd ? paced(b.rpd, c.dayFrac, 0.1) : 0, tok: b.tpd ? paced(b.tpd, c.dayFrac, 0.1) : 0 });
  if (b.rpmo || b.tpmo) items.push({ k: `${who}|mo|${c.month}`, req: b.rpmo ? paced(b.rpmo, c.monthFrac, 0.05) : 0, tok: b.tpmo ? paced(b.tpmo, c.monthFrac, 0.05) : 0 });
  return { items, perModel: b.per === "model" };
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-fp-ticket", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function provider(name: string, url: string, model: string | string[], paid = false, keyEnv = ""): P {
  const N = name.toUpperCase(), defs = Array.isArray(model) ? model : [model];
  // <NAME>_MODEL puts one model first; <NAME>_MODELS adds more after the built-in list
  const models = [env(`${N}_MODEL`), ...defs, ...env(`${N}_MODELS`).split(",")].map((m) => m.trim()).filter((m, i, a) => m && a.indexOf(m) === i);
  const vision = [env(`${N}_VISION_MODEL`), ...(VISION[name] || [])].filter((m, i, a) => m && a.indexOf(m) === i);
  return { name, url, models, key: env(keyEnv || `${N}_API_KEY`), paid, vision };
}
function chain(): P[] {
  const cf = env("CLOUDFLARE_ACCOUNT_ID");
  let c: P[] = [
    // free keys first: the biggest free allowances lead
    provider("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemma-4-31b-it", "gemma-4-26b-a4b-it"]),
    provider("hetzner", "https://inference.hetzner.com/v1/chat/completions", ["glm-5.3-flash", "glm-5.3", "kolibri-1"]),
    provider("groq", "https://api.groq.com/openai/v1/chat/completions", ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"]),
    // Cerebras: very fast; free daily tokens where the account has them, otherwise its sign-up credit
    provider("cerebras", "https://api.cerebras.ai/v1/chat/completions", ["gpt-oss-120b", "qwen-3.8-27b", "inkling-2-small", "qwen-3-235b-a22b-instruct-2507", "llama-3.3-70b"]),
    provider("mistral", "https://api.mistral.ai/v1/chat/completions", ["mistral-small-latest", "mistral-medium-latest", "mistral-large-latest", "magistral-small-latest", "magistral-medium-latest", "ministral-14b-latest", "ministral-8b-latest", "ministral-3b-latest", "open-mistral-nemo", "codestral-latest"]),
    provider("cloudflare", `https://api.cloudflare.com/client/v4/accounts/${cf}/ai/v1/chat/completions`, ["@cf/zai-org/glm-5.3-flash", "@cf/openai/gpt-oss-120b", "@cf/deepseek-ai/deepseek-v4.1-flash-1017", "@cf/qwen/qwen3.8-27b",
      "@cf/nvidia/nemotron-3-120b-a12b", "@cf/moonshotai/kimi-k2.6", "@cf/google/gemma-4-26b-a4b-it", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/openai/gpt-oss-20b",
      "@cf/qwen/qwen3-30b-a3b-fp8", "@cf/ibm-granite/granite-4.0-h-micro"], false, "CLOUDFLARE_API_TOKEN"),
    provider("zai", "https://api.z.ai/api/paas/v4/chat/completions", ["glm-4.5-flash", "glm-4.7-flash", "glm-4.5-air"]),
    provider("nvidia", "https://integrate.api.nvidia.com/v1/chat/completions", ["deepseek-ai/deepseek-v4-flash", "moonshotai/kimi-k2.6", "qwen/qwen3.5-397b-a17b", "mistralai/mistral-large-3-675b-instruct-2512", "z-ai/glm-5.1",
      "minimaxai/minimax-m2.7", "deepseek-ai/deepseek-v4-pro", "nvidia/nemotron-3-super-120b-a12b", "mistralai/mistral-medium-3.5-128b", "qwen/qwen3.5-122b-a10b",
      "mistralai/mistral-small-4-119b-2603", "stepfun-ai/step-3.5-flash", "google/gemma-4-31b-it", "bytedance/seed-oss-36b-instruct", "qwen/qwen3-next-80b-a3b-instruct",
      "nvidia/nemotron-3-nano-30b-a3b", "openai/gpt-oss-120b", "deepseek-ai/deepseek-v3.1", "meta/llama-3.3-70b-instruct"]),
    provider("llm7", "https://api.llm7.io/v1/chat/completions", "default"),
    provider("openrouter", "https://openrouter.ai/api/v1/chat/completions", ["openrouter/free", "nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-super-vl:free", "meta/muse-ember-1.1:free",
      "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-26b-a4b-it:free", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "recursive/flint-v1.1:free", "liquid/lfm-3-1.7b:free"]),
    provider("modelscope", "https://api-inference.modelscope.cn/v1/chat/completions", ["Qwen/Qwen3-235B-A22B-Instruct-2507", "Qwen/Qwen2.5-72B-Instruct", "deepseek-ai/DeepSeek-V3.1"]),
    provider("glm", "https://open.bigmodel.cn/api/paas/v4/chat/completions", ["glm-4-flash", "glm-4.5-flash", "glm-z1-flash"]),
    provider("ollama", "https://ollama.com/v1/chat/completions", ["gpt-oss:120b", "deepseek-v3.1:671b", "qwen3-coder:480b"]),
    // Qwen straight from Alibaba (new accounts get a free quota; switch on "stop when the free quota is used up" in the console)
    provider("qwen", env("QWEN_BASE_URL", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1").replace(/\/(chat\/completions)?$/, "") + "/chat/completions",
      ["qwen4-max", "qwen3-max", "qwen-plus", "qwen-flash", "qwen-turbo"], false, env("QWEN_API_KEY") ? "QWEN_API_KEY" : "DASHSCOPE_API_KEY"),
    // no longer free for new sign-ups, still used when a key is set
    provider("sambanova", "https://api.sambanova.ai/v1/chat/completions", ["DeepSeek-V3.2", "DeepSeek-V3.1", "gpt-oss-120b", "Meta-Llama-3.3-70B-Instruct"]),
    // SiliconFlow: a set of small models free forever (no card); Cohere: trial key, 1,000 calls a month
    provider("siliconflow", env("SILICONFLOW_BASE_URL", "https://api.siliconflow.com/v1").replace(/\/(chat\/completions)?$/, "") + "/chat/completions",
      ["Qwen/Qwen3-8B", "THUDM/GLM-4-9B-0414", "deepseek-ai/DeepSeek-R1-0528-Qwen3-8B", "THUDM/GLM-Z1-9B-0414"]),
    provider("cohere", "https://api.cohere.ai/compatibility/v1/chat/completions", ["command-a-03-2025", "command-r7b-12-2024"]),
    provider("hf", "https://router.huggingface.co/v1/chat/completions", ["openai/gpt-oss-120b", "deepseek-ai/DeepSeek-V3.1", "meta-llama/Llama-3.3-70B-Instruct", "zai-org/GLM-4.5"], false, "HF_TOKEN"),
    provider("chutes", "https://llm.chutes.ai/v1/chat/completions", ["deepseek-ai/DeepSeek-V3.1", "zai-org/GLM-4.5-Air", "openai/gpt-oss-120b"]),
    // paid backups last, held to PAID_AI_DAILY_LIMIT answers a day together
    // DeepSeek first: new accounts get a free trial (about 10M tokens), so it's used before anything that costs money
    provider("deepseek", "https://api.deepseek.com/chat/completions", ["deepseek-chat"], true),
    provider("anthropic", "https://api.anthropic.com/v1/chat/completions", ["claude-haiku-5-5", "claude-sonnet-5-5"], true, "ANTHROPIC_API_KEY"),
    provider("openrouterpaid", "https://openrouter.ai/api/v1/chat/completions", ["openrouter/auto"], true, "OPENROUTER_API_KEY"),
    provider("openai", "https://api.openai.com/v1/chat/completions", ["gpt-5.4-mini", "gpt-5.4-nano"], true),
    provider("xai", "https://api.x.ai/v1/chat/completions", ["grok-4.3", "grok-4-fast"], true),
  ];
  if (!cf) c = c.filter((p) => p.name !== "cloudflare");
  if (env("OPENROUTER_PAID") !== "true") c = c.filter((p) => p.name !== "openrouterpaid");
  // Claude answers first for everyone while CLAUDE_FIRST=true (still inside PAID_AI_DAILY_LIMIT), otherwise it's the first paid backup
  if (env("CLAUDE_FIRST") === "true") c = [...c.filter((p) => p.name === "anthropic"), ...c.filter((p) => p.name !== "anthropic")];
  for (let i = 1; i <= 5; i++) {
    const u = env(`AI_EXTRA_${i}_URL`).replace(/\/$/, ""), m = env(`AI_EXTRA_${i}_MODEL`);
    if (u && m) c.push({ name: `extra${i}`, url: u.endsWith("/chat/completions") ? u : u + "/chat/completions", models: [m], key: env(`AI_EXTRA_${i}_KEY`), paid: false,
      vision: [env(`AI_EXTRA_${i}_VISION_MODEL`)].filter(Boolean) });
  }
  const order = env("AI_CHAIN").split(",").map((s) => s.trim()).filter(Boolean);
  if (order.length) c = [...order.flatMap((n) => c.filter((p) => p.name === n)), ...c.filter((p) => p.name.startsWith("extra"))];
  return c.filter((p) => p.key || p.name.startsWith("extra"));
}

const SYSTEM = "You are Calros.ai's assistant. Be accurate, brief and practical. General fitness guidance only, never medical advice.";
function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch { const m = t.match(/(\{[\s\S]*\}|\[[\s\S]*\])/); if (m) return JSON.parse(m[1]); throw new Error("not json"); }
}

// Calros's brain: what one unit of each food in a meal came to, learned from the AI's own answer. The app sends a key
// per part of the meal ({k: "aloo paratha", u: "piece", q: 2}); when the answer has one food per part, each is stored
// per unit (per 100 g for weights) and phones later log those foods without the AI.
const UNIT_OK = new Set(["", "g", "piece", "cup", "bowl", "plate", "glass", "scoop", "slice", "tbsp", "tsp", "serving"]);
function brainItems(sent: unknown, value: unknown) {
  const parts = Array.isArray(sent) ? sent.slice(0, 12) : [];
  const foods = value && typeof value === "object" && Array.isArray((value as { foods?: unknown[] }).foods) ? (value as { foods: Record<string, unknown>[] }).foods : [];
  if (!parts.length || parts.length !== foods.length) return [];
  const out: Record<string, unknown>[] = [];
  parts.forEach((x, i) => {
    const k = String((x as { k?: unknown })?.k || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    const u = String((x as { u?: unknown })?.u || ""), q = Number((x as { q?: unknown })?.q), f = foods[i] || {};
    if (!k || !UNIT_OK.has(u) || !(q > 0) || q > (u === "g" ? 3000 : 20)) return;
    const per = u === "g" ? 100 / q : 1 / q, n = (v: unknown) => Math.round(Number(v) * per * 10) / 10;
    if (!(Number(f.kcal) > 0)) return;
    out.push({ k, u, name: String(f.name || k).slice(0, 80), type: f.type ? String(f.type).slice(0, 20) : null, kcal: n(f.kcal), p: n(f.p || 0), c: n(f.c || 0), f: n(f.f || 0) });
  });
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only" }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // who is asking, and with which pass
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again to use the AI." }, 401);
  let body: { messages?: { role: string; content: string }[]; json?: boolean; ticket?: string; images?: { mime?: string; data?: string }[]; task?: string; level?: string; brain?: unknown };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  const ticket = req.headers.get("x-fp-ticket") || body.ticket || "";
  const turns = (body.messages || []).filter((t) => t && typeof t.content === "string").slice(-20)
    .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content.slice(0, 60000) }));
  if (!turns.length) return json({ code: "bad_request", message: "Nothing to answer." }, 400);
  if (JSON.stringify(turns).length > 120000) return json({ code: "too_long", message: "That's too long for one question." }, 413);
  // meal photos: up to 4 JPEG / PNG / WebP images, each under about 6 MB
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4)
    .filter((im) => im && typeof im.data === "string" && /^image\/(jpeg|png|webp)$/.test(im.mime || "image/jpeg") && im.data.length < 8_000_000 && /^[A-Za-z0-9+/=]+$/.test(im.data.slice(0, 200)))
    .map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime || "image/jpeg"};base64,${im.data}` } }));
  if (Array.isArray(body.images) && body.images.length && !images.length) return json({ code: "image_rejected", message: "That photo couldn't be read. Try a clearer JPG or PNG." }, 400);
  const usable = chain().filter((p) => !images.length || p.vision.length);
  if (images.length && !usable.length) return json({ code: "images_unavailable", message: "Photo reading isn't set up yet. Write what's in the photo and send it." }, 503);
  const ok = await db.rpc("use_ticket", { t: ticket, uid: u.user.id });
  if (ok.error || ok.data !== true) return json({ code: "no_prompt", message: "Get a prompt first: watch an ad or wait for tomorrow." }, 402);

  const asJson = !!body.json;
  // basic or heavy: the app can say (level), else its task kind decides, else the question itself
  const lastQ = String(turns[turns.length - 1].content);
  const heavy = body.level === "heavy" ? true : body.level === "light" ? false
    : images.length > 0 || HEAVY_TASKS.has(String(body.task || "")) || JSON.stringify(turns).length > 3000 || turns.length > 8 || (lastQ.length > 300 && HEAVY_WORDS.test(lastQ));
  const tier = heavy ? "heavy" : "light";
  const byTier = (list: string[]) => list.map((m, i) => ({ m, i, s: size(m) })).sort((a, b) => (heavy ? b.s - a.s : a.s - b.s) || a.i - b.i).map((x) => x.m);
  const msgs: { role: string; content: unknown }[] = [{ role: "system", content: SYSTEM + (asJson ? " Reply with one valid JSON value only: no prose, no code fences." : "") }, ...turns];
  if (images.length) { const last = msgs[msgs.length - 1]; last.content = [{ type: "text", text: String(last.content) }, ...images]; }

  // which providers / models are resting right now
  const { data: rest } = await db.from("ai_rest").select("k, until").gt("until", new Date().toISOString());
  const resting = new Set((rest || []).map((r: { k: string }) => r.k));
  const restFor = async (k: string, secs: number, why: string) => {
    await db.from("ai_rest").upsert({ k, until: new Date(Date.now() + secs * 1000).toISOString(), why });
  };
  const paidLimit = Number(env("PAID_AI_DAILY_LIMIT", "500")) || 500;
  const started = Date.now();
  const est = Math.ceil(JSON.stringify(turns).length / 3.5) + images.length * 1500 + 700;   // tokens this answer will roughly use

  for (const p of usable) {
    if (resting.has(p.name)) continue;
    if (Date.now() - started > 50000) break;   // keep the whole request under a minute
    for (const model of byTier(images.length ? p.vision : p.models)) {
      if (resting.has(`${p.name}:${model}`)) continue;
      if (Date.now() - started > 50000) break;
      if (p.paid) { const b = await db.rpc("ai_paid_bump", { lim: paidLimit }); if (b.data !== true) break; }
      // stay inside this key's free budget: over it, try the next model (or the next provider when the budget is the whole key's)
      const bud = budgetFor(p.name, model);
      if (bud.items.length) { const t = await db.rpc("ai_take", { items: bud.items, est }); if (!t.error && t.data === false) { if (bud.perModel) continue; break; } }
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), images.length ? 40000 : 25000);
      try {
        const r = await fetch(p.url, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/json", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
          body: JSON.stringify({ model, messages: msgs, temperature: 0.4, max_tokens: 1800, ...(asJson && !["cloudflare", "anthropic", "cohere"].includes(p.name) ? { response_format: { type: "json_object" } } : {}) }) });
        if (r.status === 429) { const ra = Number(r.headers.get("retry-after")) || 0; const daily = /day|daily|quota|exhaust/i.test(await r.text().catch(() => ""));
          if (daily && WIDE.has(p.name)) { await restFor(p.name, 1800, "daily limit"); break; }
          await restFor(`${p.name}:${model}`, daily ? 1800 : Math.min(600, Math.max(60, ra)), daily ? "daily limit" : "busy"); continue; }
        if (r.status === 401 || r.status === 403) { await restFor(p.name, 3600, "key refused"); break; }
        if (r.status === 402) { await restFor(p.name, 21600, "no balance"); break; }
        if (images.length && r.status === 400) { await restFor(`${p.name}:${model}`, 60, "photo refused"); continue; }   // one bad photo shouldn't rest a model for hours
        if (r.status === 404 || (r.status === 400 && /model/i.test(await r.clone().text().catch(() => "")))) { await restFor(`${p.name}:${model}`, 21600, "model not available"); continue; }
        if (!r.ok) { await restFor(`${p.name}:${model}`, 60, `error ${r.status}`); continue; }
        const d = await r.json();
        const used = Number(d?.usage?.total_tokens) || 0;
        if (bud.items.length && used) await db.rpc("ai_tokens", { keys: bud.items.map((i) => i.k), delta: used - est });
        // a basic answer that was cut off goes up to the next, bigger model
        if (!heavy && d?.choices?.[0]?.finish_reason === "length") { continue; }
        const text = String(d?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (!text) { await restFor(`${p.name}:${model}`, 60, "empty answer"); continue; }
        if (asJson) {
          let value: unknown; try { value = parseJson(text); } catch { continue; }
          if (body.task === "log" && !images.length) {
            const items = brainItems(body.brain, value);
            if (items.length) {
              const job = db.rpc("brain_learn", { items, who: u.user.id }).then(() => {}, () => {});
              const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
              if (rt && rt.waitUntil) rt.waitUntil(job); else await job;
            }
          }
          return json({ value, via: p.name, model, tier });
        }
        return json({ text, via: p.name, model, tier });
      } catch (_e) {
        await restFor(`${p.name}:${model}`, 60, "timeout or network");
      } finally { clearTimeout(timer); }
    }
  }
  await db.rpc("refund_ticket", { t: ticket });
  return json({ code: "busy", message: "The AI is busy right now. Your prompt wasn't used: try again in a minute." }, 503);
});
