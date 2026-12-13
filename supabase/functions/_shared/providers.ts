// Shared by the "ai" and "chat" functions: the AI providers (free keys first, paid backups last), each key's free
// budget, and the "resting" list of providers that are busy or out of allowance. Keys come only from this project's
// Edge Function secrets (Supabase -> Edge Functions -> Secrets); nothing here is ever sent to the app.
// deno-lint-ignore-file no-explicit-any
export type P = { name: string; url: string; models: string[]; key: string; paid: boolean; vision: string[] };
// models that can read a meal photo, per provider, best first (override with <NAME>_VISION_MODEL); providers without one are skipped for photos
export const VISION: Record<string, string[]> = {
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
export const WIDE = new Set(["openrouter", "llm7", "cohere", "siliconflow"]);
// model size from its name: 0 small and fast, 1 normal, 2 big. Basic work starts on small models and only moves up when
// a small one can't answer (busy, cut off, bad JSON); plans, photos and long questions start on the big ones.
export const BIG = /(ultra|large|opus|sonnet|qwen4|[-_]max|kimi|minimax|deepseek-v4-pro|-pro\b|medium|super|(119|120|122|235|397|405|480|550|671|675)b)/i;
export const SMALL = /(lite|nano|(^|[-_/])mini\b|micro|lightning|haiku|turbo|instant|small|ministral|nemo\b|r7b|granite|lfm|flint|muse-ember|a3b|a4b|(^|[-_/:])(1\.7|3|7|8|9|12|20|26|27|30|32|36)b)/i;
export const size = (m: string) => (BIG.test(m) ? 2 : SMALL.test(m) ? 0 : 1);
// app task kinds that need the bigger models (everything else is basic work)
export const HEAVY_TASKS = new Set(["plan", "meals", "day", "custom", "coach", "strength", "sport", "profile"]);
export const HEAVY_WORDS = /\b(plan|program(me)?|schedule|week|analy[sz]e|compare|explain|why|diet|injur|periodi[sz])/i;
export const env = (k: string, d = "") => (Deno.env.get(k) || d).trim();

// Free allowances, so no key ever runs out: each budget stops at AI_SAFE_SHARE (90%) of the provider's free limit, and the
// daily and monthly ones are released gradually through the day / month (10% at the start, all of it by early evening),
// so the allowance isn't used up in the morning. A model or provider over its budget is skipped; when every budget is
// used, the app answers from its built-in engine instead. Override a limit with <NAME>_RPM / _RPD / _TPD / _RPMO / _TPMO
// (e.g. OPENROUTER_RPD=1000 after a $10 top-up). Counts live in the ai_usage table (migration 20261212_ai_budgets.sql).
export type B = { per?: "model"; rpm?: number; rpd?: number; tpd?: number; rpmo?: number; tpmo?: number; tz?: string };
export const BUDGET: Record<string, (m: string) => B> = {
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
export const SAFE = Math.min(1, Math.max(0.1, Number(env("AI_SAFE_SHARE", "0.9")) || 0.9));
export function clock(tz = "UTC") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`, mins = Number(p.hour) * 60 + Number(p.minute), dim = new Date(Date.UTC(+p.year, +p.month, 0)).getUTCDate();
  return { day, month: `${p.year}-${p.month}`, minute: `${day}T${p.hour}:${p.minute}`, dayFrac: mins / 1440, monthFrac: (Number(p.day) - 1 + mins / 1440) / dim };
}
// share of a daily or monthly limit open by now: `start` at the beginning, rising to all of it (times SAFE) ~80% of the way through
export const paced = (cap: number, frac: number, start: number) => Math.max(1, Math.floor(cap * SAFE * Math.min(1, start + frac * (1 + start))));
export function budgetFor(name: string, model: string) {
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
export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-fp-ticket", "Access-Control-Allow-Methods": "POST, OPTIONS" };
export const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export function provider(name: string, url: string, model: string | string[], paid = false, keyEnv = ""): P {
  const N = name.toUpperCase(), defs = Array.isArray(model) ? model : [model];
  // <NAME>_MODEL puts one model first; <NAME>_MODELS adds more after the built-in list
  const models = [env(`${N}_MODEL`), ...defs, ...env(`${N}_MODELS`).split(",")].map((m) => m.trim()).filter((m, i, a) => m && a.indexOf(m) === i);
  const vision = [env(`${N}_VISION_MODEL`), ...(VISION[name] || [])].filter((m, i, a) => m && a.indexOf(m) === i);
  return { name, url, models, key: env(keyEnv || `${N}_API_KEY`), paid, vision };
}
export function chain(): P[] {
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
    provider("deepseek", "https://api.deepseek.com/chat/completions", ["deepseek-flash", "deepseek-chat"], true),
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

// model order for one answer: small models first for basic work, big ones first for heavy work
export const orderModels = (list: string[], heavy: boolean) =>
  list.map((m, i) => ({ m, i, s: size(m) })).sort((a, b) => (heavy ? b.s - a.s : a.s - b.s) || a.i - b.i).map((x) => x.m);

// which providers / models are resting now, and how to rest one (shared through the ai_rest table)
export async function restTools(db: any) {
  const { data } = await db.from("ai_rest").select("k, until").gt("until", new Date().toISOString());
  const resting = new Set<string>((data || []).map((r: { k: string }) => r.k));
  const restFor = async (k: string, secs: number, why: string) => {
    resting.add(k);
    await db.from("ai_rest").upsert({ k, until: new Date(Date.now() + secs * 1000).toISOString(), why });
  };
  return { resting, restFor };
}

// what a provider's error status means: rest the model or the whole key, and for how long
export async function restAfter(r: Response, p: P, model: string, restFor: (k: string, s: number, w: string) => Promise<void>, photo = false): Promise<"model" | "provider"> {
  const text = await r.text().catch(() => "");
  if (r.status === 429) {
    const ra = Number(r.headers.get("retry-after")) || 0, daily = /day|daily|quota|exhaust/i.test(text);
    if (daily && WIDE.has(p.name)) { await restFor(p.name, 1800, "daily limit"); return "provider"; }
    await restFor(`${p.name}:${model}`, daily ? 1800 : Math.min(600, Math.max(60, ra)), daily ? "daily limit" : "busy"); return "model";
  }
  if (r.status === 401 || r.status === 403) { await restFor(p.name, 3600, "key refused"); return "provider"; }
  if (r.status === 402) { await restFor(p.name, 21600, "no balance"); return "provider"; }
  if (photo && r.status === 400) { await restFor(`${p.name}:${model}`, 60, "photo refused"); return "model"; }
  if (r.status === 404 || (r.status === 400 && /model/i.test(text))) { await restFor(`${p.name}:${model}`, 21600, "model not available"); return "model"; }
  await restFor(`${p.name}:${model}`, 60, `error ${r.status}`); return "model";
}
