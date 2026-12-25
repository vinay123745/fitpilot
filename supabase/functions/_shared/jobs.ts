// Who may start the scheduled AI jobs (kb-ingest, rec-train) and use the admin page:
//  - pg_cron, with the random secret kept in Vault (ai_cron_secret), or
//  - you, from the admin page, with ADMIN_TOKEN (an Edge Function secret you choose: 24+ random characters).
// deno-lint-ignore-file no-explicit-any
export function adminOk(req: Request): boolean {
  const want = (Deno.env.get("ADMIN_TOKEN") || "").trim();
  const got = (req.headers.get("x-admin-token") || "").trim();
  if (want.length < 24 || got.length !== want.length) return false;
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);   // same time whatever the input
  return d === 0;
}
export async function jobOk(req: Request, db: any): Promise<boolean> {
  if (adminOk(req)) return true;
  const s = req.headers.get("x-cron-secret") || "";
  if (s.length < 32) return false;
  const { data } = await db.rpc("ai_cron_secret_ok", { s });
  return data === true;
}
// experiment groups: the same person always lands in the same group (0-99) for an experiment
export async function bucket(uid: string, name: string): Promise<number> {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${name}|${uid}`)));
  return ((b[0] << 8) | b[1]) % 100;
}
export async function experiments(db: any): Promise<Record<string, number>> {
  const { data } = await db.from("fp_settings").select("value").eq("key", "experiments").maybeSingle();
  const v = (data && data.value) || {};
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) out[k] = Math.max(0, Math.min(100, Number(n) || 0));
  return out;
}
