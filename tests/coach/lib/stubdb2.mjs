export const calls = [];
export const state = { ticketOk: true, user: { id: "u1" } };
export const tables = { chat_threads: [], chat_messages: [], ai_rest: [] };
let seq = 0, tid = 0;
function q(table) {
  const f = []; let ord = null, lim = null, sel = null, op = "select", payload = null;
  const rows = () => { let r = tables[table].filter(x => f.every(fn => fn(x))); if (ord) r.sort((a, b) => (a[ord.c] > b[ord.c] ? 1 : -1) * (ord.asc ? 1 : -1)); if (lim != null) r = r.slice(0, lim); return r; };
  const run = () => {
    if (op === "insert") { const row = { id: "00000000-0000-4000-8000-" + String(++tid).padStart(12, "0"), title: "New chat", summary: "", summarized_upto: 0, msg_count: 0, updated_at: Date.now(), ...payload }; tables[table].push(row); return { data: row }; }
    if (op === "update") { const r = rows(); r.forEach(x => Object.assign(x, payload)); return { data: r }; }
    if (op === "delete") { const r = rows(); tables[table] = tables[table].filter(x => !r.includes(x)); return { data: r }; }
    return { data: rows() };
  };
  const b = {
    select(s) { sel = s; return b; }, insert(p) { op = "insert"; payload = p; return b; }, update(p) { op = "update"; payload = p; return b; }, delete() { op = "delete"; return b; }, upsert(row) { if (table === "ai_rest") { const i = tables.ai_rest.findIndex(x => x.k === row.k); if (i >= 0) tables.ai_rest[i] = row; else tables.ai_rest.push(row); } if (table === "play_purchases") { const i = tables[table].findIndex(x => x.token === row.token); if (i >= 0) tables[table][i] = row; else tables[table].push(row); } return Promise.resolve({}); },
    eq(c, v) { f.push(x => x[c] === v); return b; }, gt(c, v) { f.push(x => x[c] > v); return b; }, order(c, o) { ord = { c, asc: o.ascending }; return b; }, limit(n) { lim = n; return b; },
    single() { const r = run(); return Promise.resolve({ data: Array.isArray(r.data) ? r.data[0] : r.data }); }, maybeSingle() { const r = run(); return Promise.resolve({ data: (Array.isArray(r.data) ? r.data[0] : r.data) || null }); },
    then(ok, bad) { return Promise.resolve(run()).then(ok, bad); },
  };
  return b;
}
export function createClient() {
  return {
    auth: { getUser: async (jwt) => ({ data: jwt === "good" ? { user: state.user } : jwt === "other" ? { user: { id: "u2" } } : null }) },
    rpc: async (name, a) => { calls.push([name, a]);
      if (name === "use_ticket") return { data: state.ticketOk };
      if (name === "chat_blocked_until") return { data: state.paused || null };
      if (name === "chat_strike") return { data: null };
      if (name === "ai_take") return { data: true };
      if (name === "chat_save") { const th = tables.chat_threads.find(t => t.id === a.t && t.user_id === a.uid); if (!th) return { error: { message: "no such chat" } };
        tables.chat_messages.push({ id: ++seq, thread_id: a.t, user_id: a.uid, role: "user", content: a.q }, { id: ++seq, thread_id: a.t, user_id: a.uid, role: "assistant", content: a.a, note: a.a_note || null }); th.msg_count += 2; return { data: { q: seq - 1, a: seq } }; }
      return { data: true }; },
    from: (t) => q(t),
  };
}
