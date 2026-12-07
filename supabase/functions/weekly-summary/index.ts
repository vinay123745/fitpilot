// FitPilot weekly summary: the Monday job calls this; it fetches the due emails from the database and sends each one
// through Gmail (smtp.gmail.com, port 465) with the Gmail address and app password kept in this function's secrets.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const secret = req.headers.get("x-cron-secret") || "";
  const ok = await db.rpc("weekly_cron_secret_ok", { s: secret });
  if (ok.error || ok.data !== true) return json({ error: "not allowed" }, 401);

  const user = Deno.env.get("GMAIL_USER"), pass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s+/g, "");
  if (!user || !pass) return json({ error: "GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set" }, 500);
  const mail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });

  const { data: due, error } = await db.rpc("weekly_summary_batch", { max_n: 400 });   // Gmail allows about 500 a day
  if (error) return json({ error: error.message }, 500);
  let sent = 0; const failed: string[] = [];
  for (const m of due || []) {
    try {
      await mail.sendMail({ from: { name: "FitPilot", address: user }, to: m.email, subject: m.subject, html: m.html,
        text: m.html.replace(/<\/tr>/g, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").trim() });
      sent++;
      await new Promise((r) => setTimeout(r, 250));
    } catch (e) {
      failed.push(m.email); await db.rpc("weekly_summary_failed", { addr: m.email });
      console.error("send failed", m.email, String(e).slice(0, 200));
    }
  }
  mail.close();
  return json({ due: (due || []).length, sent, failed: failed.length });
});
