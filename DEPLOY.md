# Deploying Calros

Calros has two parts, and they're deployed separately:

- **The server**, on Supabase (project `lymvxofheywgxrtdqmzu`): the database, sign-in, and four Edge Functions.
- **The Android app** (`com.calros.app`), built on GitHub and released on Google Play. The app carries its own copy of
  the screens (`web/index.html` → `mobile/www`), so **every change to the app's screens needs a new Play release**.

Store setup (listing, Data safety, content rating, testers) is in `PLAY-STORE-LAUNCH.md`. Sign-in and emails are in
`supabase/README.md`. Tests are in `tests/coach/README.md`.

## 1. What's live now (13 December 2026)

| Part | Version | Notes |
|---|---|---|
| `chat` function | v6 | Coach chat: streaming, saved chats, photos, lookups in the person's logs |
| `ai` function | v11 | The app's other AI tasks (plans, meal estimates). The repo version uses the shared AI list in `_shared/providers.ts`; it works the same, and goes live the next time you run the deploy script |
| `verify-purchase` function | v1 | Checks Google Play subscriptions; waits for `GOOGLE_PLAY_SERVICE_ACCOUNT` |
| `weekly-summary` function | v1 | Monday email; started by a scheduled job |
| Database | 7 of 8 migrations | All applied except `20261213c_data_retention.sql` (a nightly clean-up that enforces the privacy policy's 60-day and 30-day limits), which is waiting for your OK |
| Scheduled jobs | 3 | `fitpilot-weekly-summary` (Mon 03:30 UTC), `fitpilot-ai-cleanup` (daily 21:15 UTC), `calros-brain-cleanup` (Sun 04:20 UTC) |
| App | 1.0.35 (build 36) | Signed `.aab` and `.apk` built; not yet uploaded to Play |
| Purchase checks | off | `fp_settings.purchases.verify = false`: the server trusts the plan the app reports, until the Play key is added (section 5) |

Every table has row-level security on. Supabase's security adviser lists only expected notices: tables that only the
server uses (no policies on purpose), and functions the app is meant to call (`start_prompt`, `my_allowance`,
`ad_watched`, `brain_pack`, `delete_my_chats`, `delete_my_account`).

## 2. Secrets (keys)

Keys go **only** in Supabase → **Edge Functions → Secrets** (Manage secrets). Never in the app, in GitHub or in a
chat. Every function reads the same list. After adding or changing a secret, new requests use it straight away; no
redeploy is needed.

**Needed for the coach to answer** (at least one; more is better, because each has a free daily limit):

| Secret | Where to get it | Free allowance (roughly) |
|---|---|---|
| `GEMINI_API_KEY` | aistudio.google.com → Get API key | 250–1,000 requests a day per model; also reads photos |
| `GROQ_API_KEY` | console.groq.com → API Keys | 1,000–14,400 a day per model |
| `CEREBRAS_API_KEY` | cloud.cerebras.ai → API Keys | 14,400 a day per model |
| `MISTRAL_API_KEY` | console.mistral.ai → API Keys (free "Experiment" plan) | 1 billion tokens a month |
| `OPENROUTER_API_KEY` | openrouter.ai → Keys | 50 a day (1,000 after a one-time $10 top-up) |
| `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | dash.cloudflare.com → AI → Workers AI | 10,000 "neurons" a day |
| `NVIDIA_API_KEY`, `ZAI_API_KEY`, `GLM_API_KEY`, `HETZNER_API_KEY`, `MODELSCOPE_API_KEY`, `COHERE_API_KEY`, `SILICONFLOW_API_KEY`, `LLM7_API_KEY`, `OLLAMA_API_KEY`, `HF_TOKEN`, `CHUTES_API_KEY`, `QWEN_API_KEY` | each provider's console | optional extras |

**Paid backups** (used only when every free one is busy, at most `PAID_AI_DAILY_LIMIT` answers a day, default 500):
`DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`. Set a monthly spending cap in each
provider's console.

**Other secrets:**

| Secret | For | Notes |
|---|---|---|
| `GOOGLE_PLAY_SERVICE_ACCOUNT` | `verify-purchase` | The whole JSON key file of a Google Cloud service account (section 5) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | `weekly-summary` | Already set up (see `supabase/README.md`) |

**Optional settings** (also in Secrets): `PAID_AI_DAILY_LIMIT` (default 500), `AI_SAFE_SHARE` (share of each free
limit to use, default 0.9), `AI_CHAIN` (your own order, e.g. `groq,gemini,cerebras`), `<NAME>_MODEL` to put one model
first, `<NAME>_RPD` / `_RPM` / `_TPD` to change a provider's limit, `CLAUDE_FIRST=true` to answer with Claude first.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set by Supabase itself.

## 3. Dashboard settings to check once

- [ ] **Authentication → Sign In / Providers → Allow anonymous sign-ins: on.** The app signs people in quietly before
      they make an account, so the coach and prompt counts work from the first minute.
- [ ] **Authentication → Attack Protection → Prevent use of leaked passwords: on** (needs the Pro plan; skip on Free).
- [ ] **Authentication → URL Configuration**: the site URL and redirect URLs from `supabase/README.md`.
- [ ] **Edge Functions → Secrets**: at least one AI key from section 2.
- [ ] **Project Settings → Billing**: the Free plan pauses a project after 7 days without use. Before launch, either
      upgrade to Pro ($25 a month) or make sure someone uses the app at least weekly.

## 4. Deploying server changes

**Functions.** With the Supabase CLI installed and `supabase login` done once:

```bash
bash supabase/deploy.sh          # runs the tests, then deploys ai, chat, verify-purchase and weekly-summary
bash supabase/deploy.sh chat     # just one function
```

The script stops if any test fails. Shared code in `supabase/functions/_shared/` is bundled into each function
automatically, so after changing a shared file deploy every function that uses it (`ai` and `chat` share
`providers.ts`).

**Database changes.** Add a new file to `supabase/migrations/` (name it `YYYYMMDD_what_it_does.sql`). Then open
Supabase → **SQL Editor**, paste the file and run it. Write migrations so they can safely run twice
(`create table if not exists`, `create or replace function`, `drop policy if exists` before `create policy`).
Don't use `supabase db push`: the applied migrations have different version numbers in the dashboard, so it would try
to run them all again.

**Check after deploying:**
1. Supabase → Edge Functions → the function → **Logs**: no errors after a few requests.
2. On a phone, ask the coach one question (see the manual checklist in `tests/coach/README.md`).

**Rolling back a function:** check out the last good commit and deploy that one function again:
`git checkout <good-commit> -- supabase/functions && bash supabase/deploy.sh chat`, then `git checkout main -- supabase/functions`.

## 5. Turning on purchase checks (before charging real money)

Until this is done, the server believes the plan the app reports.

1. **Google Cloud console** (the project linked to your Play account): create a service account, then Keys → Add key → JSON.
2. **Play Console → Users and permissions → Invite new users**: the service account's email, with **View financial
   data** (and **Manage orders and subscriptions**). It can take up to a day to start working.
3. **Supabase → Edge Functions → Secrets**: add `GOOGLE_PLAY_SERVICE_ACCOUNT` and paste the whole JSON file.
4. Buy a test subscription with a license-tester account (Play Console → Settings → License testing). In Supabase →
   Table Editor → `play_purchases`, a row should appear within a minute with `state` = `ACTIVE`.
5. Then switch the checks on, in the SQL Editor:
   ```sql
   update public.fp_settings set value = jsonb_set(value, '{verify}', 'true') where key = 'purchases';
   ```
   From then on, paid limits only apply to purchases Google confirms. **Trial accounts older than 15 days become Free.**
   To switch back off, run the same line with `'false'`.

## 6. Releasing the Android app

1. **Version.** In `mobile/android/app/build.gradle`, raise `versionCode` by 1 and set `versionName` (e.g. 36 →
   37, "1.0.35" → "1.0.36"). Play refuses a bundle whose version code isn't higher than the last one.
2. **Build.** `cd mobile && npm run sync`, then commit and push to `main`. The **Android build** workflow builds an
   unsigned `FitPilot-unsigned.aab` and puts it on the `android-build` branch (about 8 minutes).
3. **Sign.** Signing happens outside GitHub, so the upload key is never stored there. Put
   `FitPilot-unsigned.aab` and `bundletool.jar` in one folder and run
   `bash tools/sign-release.sh /path/to/fitpilot-upload.keystore`. You get `Calros.aab` (for Play) and `Calros.apk`
   (to install on a phone).
4. **Test.** Install `Calros.apk` on a phone and go through the manual checklist in `tests/coach/README.md`.
5. **Upload.** Play Console → Test and release → **Internal testing** → Create new release → upload `Calros.aab`.
   Internal testers get it within minutes. Then promote the same release to **Closed testing**, and after the
   closed-test rule is met (`PLAY-STORE-LAUNCH.md`, section 8) to **Production**, starting with a staged rollout
   (for example 20%).
6. **Release notes**: a few plain lines on what changed.

**Upload key.** Every update must be signed with the same upload key (`fitpilot-upload.keystore`, alias `fitpilot`;
SHA-256 `7D:7C:4A:63:4E:F4:35:A0:2F:DF:04:61:39:B1:25:BC:5B:58:00:80:74:EB:A9:CA:CA:4E:42:E1:5C:70:F6:2B`). Keep two
copies offline (for example a USB stick and a password manager). Google Play App Signing holds the real app-signing
key, so if the upload key is ever lost: Play Console → Test and release → Setup → App signing → **Request upload key
reset**.

**If a release has a bad bug:** Play Console → the release → **Halt rollout**. An app can't go back to a lower
version code, so fix the bug and release a new version with a higher code.

## 7. Watching it after launch

Run these in the SQL Editor:

```sql
-- AI requests and tokens today, per provider (free budgets)
select split_part(k, '|', 1) as who, sum(req) as requests, sum(tok) as tokens
from ai_usage where k like '%|d|' || to_char(now(), 'YYYY-MM-DD') group by 1 order by 2 desc;

-- providers resting right now, and why ("key refused" = a wrong or expired key)
select k, why, until from ai_rest where until > now() order by until desc;

-- chats per day this week
select date(created_at) as day, count(*) as new_chats from chat_threads where created_at > now() - interval '7 days' group by 1 order by 1;
```

Also check Edge Functions → Logs for errors after each release, and each paid provider's dashboard for spending.
