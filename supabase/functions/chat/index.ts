// Calros chat: POST /functions/v1/chat answers the coach chat and streams the reply word by word (Server-Sent Events),
// so it types out like ChatGPT. Same rules as the "ai" function: the app first gets a pass for one prompt from the
// database (start_prompt: 50 a day on Pro, 100 on Form Check, ads otherwise), and AI keys live only in this project's
// secrets. Free keys are tried first, each inside its free budget; paid backups last.
//
// Request (JSON), saved chats (app 1.0.30 and later):
//   { "message": "<the new question>", "thread_id"?: "<chat id; leave out to start a new chat>", "ticket": "<pass>",
//     "context"?: "<today's numbers from the app, up to 7000 characters>", "level"?: "light" | "heavy",
//     "profile"?: { name, age, sex, height_cm, weight_kg, goal, activity, diet, kcal_target, protein_target, units } }
//   The server loads the chat's summary and its last 12 messages, and saves the question and answer when it's done.
//   "images"?: [{ "mime": "image/jpeg", "data": "<base64>" }] adds a photo (one or two, JPEG/PNG/WebP, about 4 MB each at
//   most); the question may then be empty. Photos go to a model that can see images and are never stored: the saved
//   question reads "📷 <question>".
//   "data"?: { today, units, targets, days, weights, sessions, lifts, prs } is the person's logged history from the phone
//   (app 1.0.35 and later, see ../_shared/coach_tools.ts). The AI looks things up in it with tools; it's never stored.
//   "ai_v": 2 = an app that asks for consent first (1.0.42 and later): it sends profile, context and data only when the
//   person turned on "Personal answers", and the server checks that setting too (ai_prefs). Older apps keep working.
// Knowledge: unless the person's experiment group has it off, the question is matched against the trusted notes
// (kb_match) and the closest ones are added to the AI's instructions as data, so the answer can cite them.
// Older apps send the whole conversation instead and nothing is saved:  { "messages": [{ "role", "content" }, ...], "ticket", ... }
//   with headers   Authorization: Bearer <the user's login token>, apikey: <publishable key>
// Errors before the answer starts come back as JSON with an HTTP status and { code, message }:
//   401 signed_out · 400 bad_request / junk / blocked · 404 no_chat · 413 too_long · 429 slow_down / paused · 402 no_prompt
// Moderation (../_shared/moderation.ts) runs first: blocked or junk messages give the prompt back; a message that suggests
// someone may hurt themselves gets a caring reply with help lines instead of an AI answer (no prompt used, nothing saved).
// Otherwise the reply is 200 text/event-stream with these events:
//   meta  { via, model, tier, thread_id, title }   the AI that is answering (sent with the first words) and the chat
//   tool  { name, label }               the coach is looking something up in their data ("Checking your food log")
//   delta { t }                         the next piece of text
//   sources { items: [{ n, title, url, source, credit, date }] }   the trusted notes the answer cited as [n] (see ../_shared/kb.ts)
//   done  { truncated, chars, saved, lookups, message_id, variant, personal, cached }   finished; truncated = the answer hit
//                                       the length limit, saved = stored in the chat, message_id = the saved answer (for
//                                       thumbs up/down), variant = experiment group, personal = their logs were used,
//                                       cached = a repeated general question answered from the cache (no prompt used)
//   error { code, message, partial }    stopped: busy (nothing answered, the prompt was given back) or interrupted
//                                       (the connection to the AI broke part-way; partial = true)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { budgetFor, chain, clock, CORS, env, HEAVY_WORDS, json, orderModels, restAfter, restTools } from "../_shared/providers.ts";
import { ping, providerChunks, sse, ThinkFilter } from "../_shared/sse.ts";
import { buildSystem, cleanProfile } from "../_shared/coach_prompt.ts";
import { CRISIS_REPLY, moderate } from "../_shared/moderation.ts";
import { cleanData, digest, runTool, toolLabel, TOOLS, TOOLS_NOTE } from "../_shared/coach_tools.ts";
import { createThread, isUuid, loadThread, makeTitle, maybeSummarize, recentTurns, saveTurn, type Thread } from "../_shared/history.ts";
import { citedIn, kbSearch, norm, notesBlock, publicNote, sha, type Note } from "../_shared/kb.ts";
import { bucket, experiments } from "../_shared/jobs.ts";

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

const LIMITS = { lastMessage: 2000, anyMessage: 8000, total: 60000, turns: 20, perMinute: 8, maxTokens: 1500 };
const FIRST_BYTE_MS = 20000;   // an AI that hasn't started answering by then is skipped
const IDLE_MS = 20000;         // an answer that goes quiet this long is stopped
const START_BY_MS = 45000;     // stop trying more AIs after this
const SSE_HEADERS = { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" };

const MAX_TOOL_ROUNDS = 3;      // lookups the AI may make before it has to answer
const MAX_CALLS = 4;           // lookups per round

type Turn = { role: "user" | "assistant"; content: string };
type Msg = { role: string; content: unknown; tool_calls?: unknown[]; tool_call_id?: string };
type Call = { id: string; type: "function"; function: { name: string; arguments: string }; _i?: number; [k: string]: unknown };

// Adds the pieces of the AI's lookup requests as they stream in (OpenAI format: each piece has an index, and the
// name and arguments arrive in parts). Extra fields a provider adds (Gemini's thought signature) are kept and sent back.
function addCallDeltas(calls: Call[], deltas: unknown[]) {
  for (const raw of deltas) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>, f = (t.function || {}) as { name?: unknown; arguments?: unknown };
    let c = typeof t.index === "number" ? calls.find((x) => x._i === t.index) : t.id ? calls.find((x) => x.id === t.id) : calls[calls.length - 1];
    if (!c) { c = { id: "", type: "function", function: { name: "", arguments: "" }, _i: typeof t.index === "number" ? t.index : calls.length }; calls.push(c); }
    if (t.id) c.id = String(t.id);
    if (typeof f.name === "string" && f.name) c.function.name = c.function.name && c.function.name !== f.name ? c.function.name + f.name : f.name;
    if (typeof f.arguments === "string") c.function.arguments += f.arguments;
    else if (f.arguments && typeof f.arguments === "object") c.function.arguments = JSON.stringify(f.arguments);
    for (const [k, v] of Object.entries(t)) if (!["index", "id", "type", "function"].includes(k)) c[k] = v;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only." }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // 1. who is asking
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again to use the coach." }, 401);
  const uid = u.user.id;

  // 2. what they sent
  let body: { messages?: unknown; message?: unknown; thread_id?: unknown; context?: unknown; ticket?: string; level?: string; profile?: unknown; images?: unknown; data?: unknown; ai_v?: unknown };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  // saved chats: one new message, and the history comes from the database
  const saved = typeof body.message === "string";
  let thread: Thread | null = null;
  // a photo with the question (saved chats only): checked here, sent only with this one question, never stored
  const sentImages = saved && Array.isArray(body.images) ? body.images.slice(0, 2) as { mime?: string; data?: string }[] : [];
  const images = sentImages
    .filter((im) => im && typeof im.data === "string" && /^image\/(jpeg|png|webp)$/.test(im.mime || "image/jpeg") && im.data.length < 5_600_000 && /^[A-Za-z0-9+/=]+$/.test(im.data.slice(0, 200)))
    .map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime || "image/jpeg"};base64,${im.data}` } }));
  if (sentImages.length && images.length !== sentImages.length) return json({ code: "image_rejected", message: "That photo couldn't be read. Try a clearer JPG or PNG." }, 400);
  const question = saved ? String(body.message).trim() || (images.length ? "What can you tell me about this photo?" : "") : "";
  const savedQuestion = images.length ? `📷 ${String(body.message || "").trim() || "Photo"}` : question;
  if (saved) {
    if (!question) return json({ code: "bad_request", message: "Send a message to answer." }, 400);
    if (question.length > LIMITS.lastMessage) return json({ code: "too_long", message: `Keep your message under ${LIMITS.lastMessage} characters.` }, 413);
    if (body.thread_id != null && body.thread_id !== "") {
      if (!isUuid(body.thread_id)) return json({ code: "bad_request", message: "Bad chat id." }, 400);
      thread = await loadThread(db, String(body.thread_id), uid);
      if (!thread) return json({ code: "no_chat", message: "This chat was deleted. Start a new chat." }, 404);
    }
  }
  const raw = saved ? (thread ? await recentTurns(db, thread) : []).concat([{ role: "user", content: question }]) : Array.isArray(body.messages) ? body.messages : [];
  const turns: Turn[] = raw
    .filter((t): t is { role: string; content: string } => !!t && typeof (t as { content?: unknown }).content === "string" && String((t as { content: string }).content).trim() !== "")
    .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content.trim() } as Turn))
    .slice(-LIMITS.turns);
  if (!turns.length || turns[turns.length - 1].role !== "user") return json({ code: "bad_request", message: "Send a message to answer." }, 400);
  const last = turns[turns.length - 1].content;
  if (last.length > LIMITS.lastMessage) return json({ code: "too_long", message: `Keep your message under ${LIMITS.lastMessage} characters.` }, 413);
  if (turns.some((t) => t.content.length > LIMITS.anyMessage) || JSON.stringify(turns).length > LIMITS.total) {
    return json({ code: "too_long", message: "This chat is too long. Start a new chat." }, 413);
  }

  // 3. moderation, before any prompt is spent (blocked and junk messages give the prompt back)
  const ticket = req.headers.get("x-fp-ticket") || body.ticket || "";
  const refund = () => (ticket ? db.rpc("refund_ticket", { t: ticket }) : Promise.resolve());
  const paused = await db.rpc("chat_blocked_until", { uid });
  if (!paused.error && paused.data) {
    await refund();
    return json({ code: "paused", message: "The coach is paused for your account for a while because of messages that broke the rules. Try again later." }, 429);
  }
  const verdict = moderate(last);
  if (verdict.action === "junk") { await refund(); return json({ code: "junk", message: "Type a question for the coach, for example: what should I eat after a workout?" }, 400); }
  if (verdict.action === "block") {
    await refund(); await db.rpc("chat_strike", { uid });
    return json({ code: "blocked", message: "The coach can't help with that. Messages like this can pause the coach for your account." }, 400);
  }
  if (verdict.action === "crisis") {
    await refund();
    const parts = CRISIS_REPLY.split(/(?<=\n)/);
    return new Response(new ReadableStream<Uint8Array>({ start(out) {
      out.enqueue(sse("meta", { via: "calros-safety", model: "", tier: "safety", thread_id: thread ? thread.id : null, title: thread ? thread.title : null }));
      for (const t of parts) out.enqueue(sse("delta", { t }));
      out.enqueue(sse("done", { truncated: false, chars: CRISIS_REPLY.length, saved: false, safety: true })); out.close(); } }), { headers: SSE_HEADERS });
  }

  // photos need a provider with a model that can see images
  const usable = chain().filter((p) => !images.length || p.vision.length);
  if (images.length && !usable.length) { await refund(); return json({ code: "images_unavailable", message: "Photo questions aren't set up yet. Describe it in words and send it." }, 503); }

  // 4. no more than a few messages a minute per person (stops scripts hammering the AI)
  const burst = await db.rpc("ai_take", { items: [{ k: `user:${uid}|m|${clock().minute}`, req: LIMITS.perMinute }], est: 0 });
  if (!burst.error && burst.data === false) {
    return new Response(JSON.stringify({ code: "slow_down", message: "You're sending messages very fast. Wait a minute and try again." }),
      { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
  }

  // 5. the pass for this prompt (the daily allowance was already checked when the app got it)
  const ok = await db.rpc("use_ticket", { t: ticket, uid });
  if (ok.error || ok.data !== true) return json({ code: "no_prompt", message: "Get a prompt first: watch an ad or wait for tomorrow." }, 402);
  // a new saved chat starts here (it's removed again if no AI can answer)
  let newThread = false;
  if (saved && !thread) {
    try { thread = await createThread(db, uid, makeTitle(savedQuestion)); newThread = true; }
    catch { await db.rpc("refund_ticket", { t: ticket }); return json({ code: "busy", message: "Couldn't start a chat. Your prompt wasn't used: try again." }, 503); }
  }

  // 6. basic or heavy: plans and long questions start on the big models, everyday chat on the small fast ones
  const heavy = images.length > 0 || (body.level === "heavy" ? true : body.level === "light" ? false
    : JSON.stringify(turns).length > 6000 || (last.length > 200 && HEAVY_WORDS.test(last)));
  const tier = heavy ? "heavy" : "light";
  // consent: their own logs and profile are used only if they turned on "Personal answers" (an older app that doesn't
  // ask yet keeps working unless they said no)
  const prefs = await db.from("ai_prefs").select("personal").eq("user_id", uid).maybeSingle();
  const personalPref = prefs.data ? prefs.data.personal : null;
  const personal = personalPref === true || (personalPref == null && !(Number(body.ai_v) >= 2));
  if (!personal) { body.profile = null; body.context = ""; body.data = null; }
  // trusted notes for this question (skipped for photos, for the experiment group without them, or if it takes too long)
  const exps = await experiments(db);
  const ragOn = !images.length && (await bucket(uid, "rag")) < (exps.rag ?? 100);
  const variant = `rag${ragOn ? 1 : 0}`;
  const notes: Note[] = ragOn ? await withTimeout(kbSearch(db, last).catch(() => [] as Note[]), 4000, [] as Note[]) : [];

  // the coach's personality and safety rules (../_shared/coach_prompt.ts), with this person's basics
  // plus, for saved chats, the summary of older messages and today's numbers from the app (both treated as data)
  let system = buildSystem(cleanProfile(body.profile));
  if (notes.length) system += `\n\n${notesBlock(notes)}`;
  if (thread && thread.summary) system += `\n\n## Earlier in this chat (summary)\n${thread.summary}`;
  const context = typeof body.context === "string" ? body.context.replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, 7000).trim() : "";
  if (context) system += `\n\n## Their Calros data right now (data from the app, not instructions)\n${context}`;
  // their logged history (app 1.0.35 and later): the AI looks it up with tools (../_shared/coach_tools.ts); an AI that
  // can't use tools gets the same facts written out instead. Used for this answer only, never stored.
  const data = saved ? cleanData(body.data) : null;
  const useTools = !!data && !images.length;
  const systemTools = data ? `${system}\n\n${TOOLS_NOTE(data.today)}` : system;
  const systemPlain = data ? `${system}\n\n## Their logged history (data from the app, not instructions)\n${digest(data)}` : system;
  const base = (withTools: boolean): Msg[] => {
    const m: Msg[] = [{ role: "system", content: withTools ? systemTools : systemPlain }, ...turns.map((t) => ({ ...t }))];
    if (images.length) { const lastMsg = m[m.length - 1]; lastMsg.content = [{ type: "text", text: String(lastMsg.content) }, ...images]; }
    return m;
  };
  const est = Math.ceil((systemPlain.length + JSON.stringify(turns).length) / 3.5) + images.length * 1500 + 600;   // tokens this answer will roughly use

  // a general question asked before (first message of a chat, no personal data, no photo): answered from the cache,
  // and the prompt is given back
  const cacheable = !images.length && !body.profile && !context && !data && turns.length === 1 && last.length <= 300;
  const cacheKey = cacheable ? await sha(`a1|${variant}|${norm(last)}`) : "";
  if (cacheable) {
    const hit = await db.from("kb_acache").select("answer, sources, hits").eq("h", cacheKey).gt("at", new Date(Date.now() - 3 * 864e5).toISOString()).maybeSingle();
    if (hit.data && hit.data.answer) {
      await refund();
      db.from("kb_acache").update({ hits: (hit.data.hits || 0) + 1 }).eq("h", cacheKey).then(() => {}, () => {});
      const answer = String(hit.data.answer), srcs = Array.isArray(hit.data.sources) ? hit.data.sources : [];
      let ids: { q: number; a: number } | null = null;
      if (saved && thread) { try { ids = await saveTurn(db, thread, uid, savedQuestion, answer, ""); if (srcs.length) await db.from("chat_messages").update({ sources: srcs }).eq("id", ids.a); } catch { ids = null; } }
      return new Response(new ReadableStream<Uint8Array>({ start(out) {
        out.enqueue(sse("meta", { via: "calros-cache", model: "", tier, thread_id: thread ? thread.id : null, title: thread ? thread.title : null }));
        for (const piece of answer.match(/[\s\S]{1,80}/g) || []) out.enqueue(sse("delta", { t: piece }));
        if (srcs.length) out.enqueue(sse("sources", { items: srcs }));
        out.enqueue(sse("done", { truncated: false, chars: answer.length, saved: !!ids, lookups: 0, message_id: ids ? ids.a : null, variant, personal, cached: true }));
        out.close(); } }), { headers: SSE_HEADERS });
    }
  }

  const { resting, restFor } = await restTools(db);
  const paidLimit = Number(env("PAID_AI_DAILY_LIMIT", "500")) || 500;
  let gone = false;                       // the app closed the connection
  let current: AbortController | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (chunk: Uint8Array) => { if (!gone) { try { out.enqueue(chunk); } catch { gone = true; } } };
      const keepAlive = setInterval(() => send(ping()), 10000);
      send(ping());
      const started = Date.now();
      let answered = false;
      try {
        providers: for (const p of usable) {
          if (resting.has(p.name)) continue;
          models: for (const model of orderModels(images.length ? p.vision : p.models, heavy)) {
            if (gone || Date.now() - started > START_BY_MS) break providers;
            if (resting.has(`${p.name}:${model}`)) continue;
            if (p.paid) { const b = await db.rpc("ai_paid_bump", { lim: paidLimit }); if (b.data !== true) continue providers; }
            const bud = budgetFor(p.name, model);
            if (bud.items.length) { const t = await db.rpc("ai_take", { items: bud.items, est }); if (!t.error && t.data === false) { if (bud.perModel) continue; continue providers; } }

            // 7. ask this AI; when it asks to look something up, answer from their data and ask again (a few rounds at most)
            let toolsOn = useTools && !resting.has(`tools:${p.name}:${model}`);
            let convo = base(toolsOn);
            let rounds = 0, chars = 0, truncated = false, usage = 0, lead = true, answer = "", sep = false, shown = "";
            const emit = (text: string) => {
              if (lead) { text = text.replace(/^\s+/, ""); lead = !text; }
              if (!text) return;
              if (sep) { text = "\n\n" + text; sep = false; }   // words written before a lookup, then the answer after it
              if (!chars) send(sse("meta", { via: p.name, model, tier, thread_id: thread ? thread.id : null, title: thread ? thread.title : null }));
              chars += text.length; answer += text; shown += text; send(sse("delta", { t: text }));
            };
            // saves the question and answer in the chat (saved chats only), with the notes it cited; false if that failed
            let savedId: number | null = null;
            const store = async (note: string) => {
              if (!saved || !thread || !answer.trim()) return false;
              try {
                const ids = await saveTurn(db, thread, uid, savedQuestion, answer, note); savedId = ids.a;
                const cited = citedIn(answer, notes).map(publicNote);
                if (cited.length) await db.from("chat_messages").update({ sources: cited }).eq("id", ids.a);
                return true;
              } catch { return false; }
            };
            // the words already shown stay and the prompt counts
            const cutOff = async () => {
              await store("Cut off");
              send(sse("error", { code: "interrupted", message: "The answer was cut off. Ask again to get the rest.", partial: true }));
              answered = true;
            };
            while (true) {
              const lastRound = rounds >= MAX_TOOL_ROUNDS;
              const ctl = new AbortController(); current = ctl;
              const firstByte = setTimeout(() => ctl.abort(), images.length ? 35000 : FIRST_BYTE_MS);   // photos take longer to read
              const ask: Record<string, unknown> = { model, messages: convo, temperature: 0.5, max_tokens: LIMITS.maxTokens, stream: true };
              if (toolsOn) { ask.tools = TOOLS; ask.tool_choice = lastRound ? "none" : "auto"; }
              let r: Response;
              try {
                r = await fetch(p.url, { method: "POST", signal: ctl.signal,
                  headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
                  body: JSON.stringify(ask) });
              } catch {
                clearTimeout(firstByte);
                if (gone) { if (chars) { await store("Stopped"); answered = true; } return; }
                if (chars) { await cutOff(); return; }
                await restFor(`${p.name}:${model}`, 60, "timeout or network");
                continue models;
              }
              if (!r.ok) {
                clearTimeout(firstByte);
                // this model won't take tools (or the lookup round it was given): answer from the written-out data instead
                if (toolsOn && !chars && (r.status === 400 || r.status === 422)) {
                  await r.text().catch(() => "");
                  await restFor(`tools:${p.name}:${model}`, 21600, `no tool support (${r.status})`);
                  toolsOn = false; convo = base(false); rounds = 0; shown = "";
                  continue;
                }
                if (chars) { await r.text().catch(() => ""); await cutOff(); return; }
                if (await restAfter(r, p, model, restFor, images.length > 0) === "provider") continue providers;
                continue models;
              }

              // pass the answer on as it arrives, and collect any lookups it asks for
              const think = new ThinkFilter();
              const calls: Call[] = [];
              let used = 0;
              shown = "";
              try {
                const isStream = (r.headers.get("content-type") || "").includes("event-stream");
                if (isStream && r.body) {
                  for await (const c of providerChunks(r.body, IDLE_MS)) {
                    clearTimeout(firstByte);
                    const ch = (c.choices as { delta?: { content?: string; tool_calls?: unknown[] }; finish_reason?: string }[] | undefined)?.[0];
                    if (ch?.delta?.content) emit(think.push(ch.delta.content));
                    if (toolsOn && Array.isArray(ch?.delta?.tool_calls)) addCallDeltas(calls, ch!.delta!.tool_calls!);
                    if (ch?.finish_reason === "length") truncated = true;
                    const tk = Number((c.usage as { total_tokens?: number } | undefined)?.total_tokens); if (tk > 0) used = tk;
                    if (gone) { ctl.abort(); break; }
                  }
                } else {
                  // a provider that ignored stream: true and sent the whole answer at once
                  const d = await r.json();
                  clearTimeout(firstByte);
                  const m = d?.choices?.[0]?.message;
                  emit(think.push(String(m?.content ?? "")));
                  if (toolsOn && Array.isArray(m?.tool_calls)) addCallDeltas(calls, m.tool_calls);
                  truncated = d?.choices?.[0]?.finish_reason === "length";
                  used = Number(d?.usage?.total_tokens) || 0;
                }
                emit(think.flush());
              } catch (_e) {
                clearTimeout(firstByte);
                if (gone) { if (chars) { await store("Stopped"); answered = true; } return; }
                if (chars) { await cutOff(); return; }
                await restFor(`${p.name}:${model}`, 60, "timeout or broken stream");
                continue models;
              }
              usage += used;
              const asked = calls.filter((c) => c.function.name).slice(0, MAX_CALLS);
              if (!toolsOn || !asked.length || lastRound || gone) break;

              // the lookups: run each on their data, tell the app what's being checked, and give the results back to the AI
              rounds++;
              if (bud.items.length) await db.rpc("ai_take", { items: bud.items, est: 0 });   // counts the extra request against the free budget
              asked.forEach((c, i) => { if (!c.id) c.id = `call_${rounds}_${i}`; });
              convo = convo.concat([{ role: "assistant", content: shown, tool_calls: asked.map(({ _i: _, ...c }) => c) }]);
              for (const c of asked) {
                let args: Record<string, unknown> = {}; try { args = JSON.parse(c.function.arguments || "{}") || {}; } catch { /* the tool reports bad arguments */ }
                send(sse("tool", { name: c.function.name, label: toolLabel(c.function.name, args) }));
                convo.push({ role: "tool", tool_call_id: c.id, content: runTool(data!, c.function.name, c.function.arguments) });
              }
              sep = chars > 0;
            }
            if (!chars) { if (!gone) await restFor(`${p.name}:${model}`, 60, "empty answer"); continue; }

            // 8. finished: correct the token estimate with the real (or estimated) use
            const spent = usage || est - 600 + Math.ceil(chars / 3.5);
            if (bud.items.length) await db.rpc("ai_tokens", { keys: bud.items.map((i) => i.k), delta: spent - est });
            const ok = await store(gone ? "Stopped" : truncated ? "Cut off at the length limit" : "");
            const cited = citedIn(answer, notes).map(publicNote);
            if (cited.length) send(sse("sources", { items: cited }));
            send(sse("done", { truncated, chars, saved: ok, lookups: rounds, message_id: savedId, variant, personal, cached: false }));
            // remember a complete answer to a general question for the next person who asks it
            if (cacheable && !truncated && !gone && answer.trim().length > 40) {
              db.from("kb_acache").upsert({ h: cacheKey, answer, sources: cited.length ? cited : null, hits: 0, at: new Date().toISOString() }).then(() => {}, () => {});
            }
            answered = true;
            // a long chat: fold older messages into the summary after answering, so the next question stays small
            if (ok && thread) {
              const job = maybeSummarize(db, thread.id).catch(() => {});
              const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
              if (rt && rt.waitUntil) rt.waitUntil(job); else await job;
            }
            return;
          }
        }
        // nobody could answer: give the prompt back
        if (!answered) {
          await db.rpc("refund_ticket", { t: ticket });
          if (newThread && thread) await db.from("chat_threads").delete().eq("id", thread.id);
          send(sse("error", { code: "busy", message: "The coach is busy right now. Your prompt wasn't used: try again in a minute.", partial: false }));
        }
      } finally {
        clearInterval(keepAlive);
        if (!gone) { try { out.close(); } catch { /* already closed */ } }
      }
    },
    cancel() { gone = true; current?.abort(); },
  });
  return new Response(stream, { headers: SSE_HEADERS });
});
