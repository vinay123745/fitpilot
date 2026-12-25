// Calros knowledge job: POST /functions/v1/kb-ingest, started by pg_cron every day (most sources are due every 7-30
// days) or from the admin page. Reads the trusted sources in ../_shared/kb.ts, cleans each page, skips duplicates and
// low-quality text, splits it, makes embeddings and stores the pieces with their address and date.
//   Headers: x-cron-secret (pg_cron) or x-admin-token (admin page).  Body (optional): { "source": "<id>", "force": true }
//   Answer: { ran: [{ source, read, added, unchanged, skipped, errors }], ms }
// It does a few pages per run (so it stays inside the Edge Function time limit) and carries on the next day.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { chunk, cleanHtml, DEFAULT_SOURCES, embed, fdcDoc, parseRobots, robotsAllows, sha, UA, vec, type Robots, type Source } from "../_shared/kb.ts";
import { jobOk } from "../_shared/jobs.ts";
import { CORS, env, json } from "../_shared/providers.ts";

const PAGES_PER_RUN = 12, PAGES_PER_SOURCE = 4, BUDGET_MS = 110000, MIN_QUALITY = 0.45;
// a site that refuses our reader twice (403, 401, 429) is left alone until that source's next turn: never retried harder
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, ms = 15000): Promise<Response> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/json;q=0.9,*/*;q=0.5" }, signal: ctl.signal, redirect: "follow" }); }
  finally { clearTimeout(t); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  if (!(await jobOk(req, db))) return json({ code: "forbidden", message: "Not allowed." }, 403);
  let body: { source?: string; force?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }
  const t0 = Date.now();

  // the sources: the built-in list is added once; after that the table decides (the admin page can switch one off)
  await db.from("kb_sources").upsert(DEFAULT_SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, urls: s.urls, licence: s.licence, credit: s.credit, topic: s.topic, every_days: s.every_days })),
    { onConflict: "id", ignoreDuplicates: true });
  const { data: rows } = await db.from("kb_sources").select("*").eq("enabled", true);
  const due = (rows || []).sort((a: any, b: any) => String(a.last_run || "").localeCompare(String(b.last_run || ""))).filter((s: any) => body.source ? s.id === body.source : body.force || !s.last_run || Date.now() - new Date(s.last_run).getTime() > s.every_days * 864e5 - 36e5);

  const robots = new Map<string, Robots>();
  const ran: Record<string, unknown>[] = [];
  let pagesLeft = PAGES_PER_RUN;
  let quotaHit = false;
  for (const s of due as (Source & { last_run: string | null })[]) {
    if (Date.now() - t0 > BUDGET_MS || pagesLeft <= 0) break;
    const st = { source: s.id, read: 0, added: 0, unchanged: 0, skipped: 0, errors: [] as string[], more: false };
    let refused = 0, lastRefusal = 0, tried = 0;
    try {
      // the pages read longest ago (or never) first
      const { data: known } = await db.from("kb_docs").select("url, fetched_at, hash").eq("source_id", s.id);
      const seen = new Map<string, { at: number; hash: string }>();
      for (const d of known || []) {
        const v = { at: new Date(d.fetched_at).getTime(), hash: d.hash };
        seen.set(d.url, v);
        const frag = String(d.url).split("#")[1]; if (frag) seen.set(decodeURIComponent(frag), v);   // USDA foods are kept by their search words
      }
      const items = s.kind === "fdc" ? s.urls.map((q) => ({ key: q })) : s.urls.map((u) => ({ key: u }));
      const order = items.filter((it) => body.force || !seen.has(it.key) || Date.now() - (seen.get(it.key)!.at) > s.every_days * 864e5 - 36e5);
      for (const it of order) {
        if (Date.now() - t0 > BUDGET_MS || pagesLeft <= 0 || tried >= PAGES_PER_SOURCE) { st.more = true; break; }
        if (refused >= 2) { st.errors.unshift(`the site refused our reader (HTTP ${lastRefusal}); left alone until next turn`); st.more = false; break; }
        pagesLeft--; tried++;
        let doc: { url: string; title: string; text: string; sections: { heading: string; text: string }[]; quality: number; published: string | null } | null = null;
        if (s.kind === "fdc") {
          const key = env("FDC_API_KEY", "DEMO_KEY");
          const r = await get(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(it.key)}&dataType=Foundation,SR%20Legacy&pageSize=1`);
          if (!r.ok) { st.errors.push(`${it.key}: HTTP ${r.status}`); await r.text().catch(() => ""); continue; }
          const d = fdcDoc(((await r.json()).foods || [])[0]);
          if (!d) { st.skipped++; continue; }
          doc = { url: `${d.url}#${encodeURIComponent(it.key)}`, title: d.title, text: d.text, sections: [{ heading: "", text: d.text }], quality: 0.8, published: null };
        } else {
          const u = new URL(it.key);
          if (!robots.has(u.host)) {
            const r = await get(`${u.protocol}//${u.host}/robots.txt`, 8000).catch(() => null);
            robots.set(u.host, r && r.ok ? parseRobots(await r.text()) : { allow: [], disallow: r && r.status >= 500 ? ["/"] : [], delay: 0 });
          }
          const rb = robots.get(u.host)!;
          if (!robotsAllows(rb, u.pathname)) { st.skipped++; st.errors.push(`${u.pathname}: robots.txt says no`); continue; }
          if (rb.delay) await sleep(rb.delay * 1000); else await sleep(400);
          const r = await get(it.key).catch((e) => { st.errors.push(`${u.pathname}: ${e && e.name === "AbortError" ? "timeout" : "network"}`); return null; });
          if (!r) continue;
          if (!r.ok) { if ([401, 403, 429].includes(r.status)) { refused++; lastRefusal = r.status; } st.errors.push(`${u.pathname}: HTTP ${r.status}`); await r.text().catch(() => ""); continue; }
          if (!(r.headers.get("content-type") || "").includes("html")) { st.skipped++; await r.text().catch(() => ""); continue; }
          const c = cleanHtml((await r.text()).slice(0, 1_500_000));
          if (c.quality < MIN_QUALITY || !c.title) { st.skipped++; st.errors.push(`${u.pathname}: low quality (${c.quality})`); continue; }
          doc = { url: it.key, title: c.title, text: c.sections.map((x) => (x.heading ? `${x.heading}\n` : "") + x.text).join("\n\n"), sections: c.sections, quality: c.quality, published: c.published };
        }
        st.read++;
        const hash = await sha(doc.text);
        const was = seen.get(doc.url) || seen.get(it.key);
        if (was && was.hash === hash) { await db.from("kb_docs").update({ fetched_at: new Date().toISOString() }).eq("url", doc.url); st.unchanged++; continue; }
        // the same text already kept under another address: keep it once
        const dup = await db.from("kb_docs").select("id, url").eq("hash", hash).maybeSingle();
        if (dup.data && dup.data.url !== doc.url) { st.skipped++; continue; }
        const pieces = chunk(doc.sections);
        if (!pieces.length) { st.skipped++; continue; }
        const vecs = await embed(pieces.map((p) => (p.heading ? `${p.heading}\n` : "") + p.text), "RETRIEVAL_DOCUMENT", pieces.map(() => doc!.title));
        const up = await db.from("kb_docs").upsert({ source_id: s.id, url: doc.url, title: doc.title, hash, chars: doc.text.length, quality: doc.quality, published: doc.published, fetched_at: new Date().toISOString() },
          { onConflict: "url" }).select("id").single();
        if (up.error) { st.errors.push(`${doc.url}: ${up.error.message}`.slice(0, 160)); continue; }
        await db.from("kb_chunks").delete().eq("doc_id", up.data.id);
        const ins = await db.from("kb_chunks").insert(pieces.map((p, i) => ({ doc_id: up.data.id, n: i, heading: p.heading, text: p.text, embedding: vec(vecs[i]) })));
        if (ins.error) { st.errors.push(`${doc.url}: ${ins.error.message}`.slice(0, 160)); continue; }
        st.added++;
      }
    } catch (e) {
      const m = String((e as Error)?.message || e);
      // the embeddings quota ran out (free tier, per minute or per day): stop the whole run and carry on next time
      if (/embeddings 429/.test(m)) { quotaHit = true; st.more = true; st.errors.push("embeddings quota reached; carrying on next run"); }
      else st.errors.push(m.slice(0, 200));
    }
    const { count } = await db.from("kb_docs").select("id", { count: "exact", head: true }).eq("source_id", s.id);
    const status = `${new Date().toISOString().slice(0, 16)}: read ${st.read}, added ${st.added}, unchanged ${st.unchanged}, skipped ${st.skipped}${st.more ? ", more next run" : ""}${st.errors.length ? `; ${st.errors.slice(0, 3).join("; ")}` : ""}`;
    // a source that isn't finished keeps its old date, so the next run carries on with it
    await db.from("kb_sources").update({ ...(st.more ? {} : { last_run: new Date().toISOString() }), last_status: status.slice(0, 500), docs: count || 0 }).eq("id", s.id);
    ran.push(st);
    if (quotaHit) break;
  }
  return json({ ran, ms: Date.now() - t0 });
});
