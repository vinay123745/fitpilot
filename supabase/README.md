# Calros.ai accounts and emails (Supabase + Gmail)

Done already: Supabase project **fitpilot** (`lymvxofheywgxrtdqmzu`, Mumbai, free plan) with the migration below applied,
and `mobile/supabase.json` filled in. Left to do: steps 1, 2 and 4 (a Gmail app password, the email settings, the Gmail secrets).

The phone app has no sign-up or login (removed in 1.0.18). On first open it quietly gets an anonymous ID from Supabase so the AI coach and ad rewards are counted per phone. Turn this on once: Supabase → Authentication → Sign In / Providers → **Allow anonymous sign-ins** → Save. Without it the app still works and the coach uses the built-in engine. Supabase keeps the accounts and sends the sign-up
and password-reset codes. Gmail delivers those emails and the Monday summary.
Both are free at Calros's size: Supabase Free, and Gmail (about 500 emails a day).

No secret key is ever put in the app, in GitHub or in a chat. The app carries only the project address and its
**anon / publishable** key, which is designed to be public; the row rules in the migration decide what it can touch.

## 1. A Gmail app password (sends the sign-up and reset codes)
1. Use the Gmail account that should send Calros.ai's emails. Turn on **2-Step Verification**:
   myaccount.google.com → Security → 2-Step Verification.
2. myaccount.google.com/apppasswords → name it `Calros` → **Create**. Google shows a 16-letter password once.
   Copy it straight into Supabase in step 2 below and the `GMAIL_APP_PASSWORD` Edge Function secret. Never paste it into the app, GitHub or a chat.
3. Gmail sends up to about 500 emails a day, plenty for launch. Move to a domain sender later if you outgrow it.

## 2. Supabase email settings (Dashboard → Authentication)
1. **Sign In / Providers → Email**: Email provider on, **Confirm email** on, **Email OTP length 6**, OTP expiry 3600.
2. **Emails → SMTP Settings → Enable custom SMTP**:
   host `smtp.gmail.com`, port `465`, username = your full Gmail address, password = the 16-letter app password,
   sender email = the same Gmail address, sender name `Calros.ai`. Save.
3. **Emails → Templates**: paste `email-templates/confirm-signup.html` into **Confirm signup** (subject: *Your Calros.ai code*)
   and `email-templates/reset-password.html` into **Reset password** (subject: *Reset your Calros.ai password*).
   These show a 6-digit code (the app asks for the code). Supabase's default email sends a link instead, which the app can't use.
4. **URL Configuration → Site URL**: `https://fitpilotcoach.com` (it is still `http://localhost:3000`).
5. **Rate Limits**: raise "emails sent per hour" to 100 once Gmail SMTP is saved.

## 3. Database
Run `migrations/20261207_accounts_and_weekly_email.sql` (Claude applies it through the Supabase connector, or paste it
into **SQL Editor** and Run). It creates the profile and daily-totals tables with per-person row rules, the
delete-my-account function, and the Monday 9:00 India-time job that sends the summary.

## 4. Gmail for the Monday summary email (Edge Function secrets, typed by you)
Supabase → **Edge Functions → Secrets** → add `GMAIL_USER` (your Gmail address) and `GMAIL_APP_PASSWORD`
(the same 16-letter app password from step 1). The `weekly-summary` function sends every Monday through Gmail.

## 5. The app
Create `mobile/supabase.json` (Claude does this from **Project Settings › API**):

    { "url": "https://YOURREF.supabase.co", "key": "the anon or publishable key" }

The build refuses a secret (`service_role` / `sb_secret_`) key. Then push to `main`: GitHub builds the app.

## Test it
Sign up in the app with your own email, enter the code, log a meal. To try the summary without waiting for Monday,
open Edge Functions → weekly-summary and send a test request the next day (it uses the last 7 full days).

## Google, GitHub and Facebook sign-in
The app always shows "Continue with Google" and "Continue with Facebook" (GitHub only once it is switched on).
Each one opens a secure browser tab, the person picks their account, and the app opens again signed in
(it returns at `com.calros.app://login-callback`). Until a provider is switched on in Supabase, tapping it says
"use your email for now". Three things must be true for it to work with no hurdle:

### A. Supabase (2 minutes)
1. **Authentication → URL Configuration**
   - Site URL: `https://calros.ai` (or `https://fitpilotcoach.com` until calros.ai is live)
   - Redirect URLs → **Add URL**: `com.calros.app://login-callback` → Save.

### B. Google (10 minutes) — console.cloud.google.com
1. Top bar → **New project** → name `Calros` → Create, and make sure it is selected.
2. **APIs & Services → OAuth consent screen** (Google Auth Platform) → **Get started**:
   app name `Calros.ai`, support email = your Gmail, audience **External**, contact email = your Gmail → Create.
3. **Branding**: add the app logo (`Calros-play-icon-512.png`), home page, privacy policy and terms links.
   **Authorized domains**: `supabase.co` and your own domain (`calros.ai` or `fitpilotcoach.com`).
4. **Audience → Publish app → Confirm** (status must say **In production**, otherwise only test users can sign in).
   Calros only asks for name, email and photo, so Google does not need to review it.
5. **Clients → Create client** → type **Web application**, name `Calros Supabase`.
   Authorized redirect URIs → **Add URI**: `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback` → Create.
6. Copy the **Client ID** and **Client secret** into Supabase → **Authentication → Sign In / Providers → Google**
   → Enable → paste both → Save.

### C. Facebook (10 minutes) — developers.facebook.com
1. **My Apps → Create app** → name `Calros.ai`, your email → use case
   **"Authenticate and request data from users with Facebook Login"** → no business portfolio → Create.
2. **Use cases → Authentication → Customize → Permissions**: next to **email** press **Add**
   (public_profile is already there).
3. **Use cases → Authentication → Customize → Settings** (Facebook Login settings):
   **Client OAuth login** = Yes, **Web OAuth login** = Yes,
   **Valid OAuth Redirect URIs**: `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback` → Save.
4. **App settings → Basic**: App icon (`Calros-play-icon-512.png`), Privacy policy URL, Terms URL,
   User data deletion = **Data deletion instructions URL** (`https://fitpilotcoach.com/delete-account.html`),
   Category **Health & fitness** → Save. Copy the **App ID** and **App secret** (Show).
5. Supabase → **Authentication → Sign In / Providers → Facebook** → Enable → paste the App ID as "Facebook client ID"
   and the App secret as "Facebook secret" → Save.
6. Back in Facebook: **Publish** (top of the app dashboard, or App Mode → **Live**). In Development mode only you
   and people you add as testers can sign in.

### D. GitHub (optional, 3 minutes)
github.com → Settings → Developer settings → **OAuth Apps → New OAuth App**: name `Calros.ai`, homepage your site,
Authorization callback URL `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback` → Register → **Generate a new client secret**.
Paste both into Supabase → Providers → GitHub → Enable → Save.

### Check
Open the app → Sign up → **Continue with Google** → pick your account → the app opens signed in.
Same for Facebook. If it fails, the message on screen (or Supabase → Logs → Auth) names the missing setting.
Instagram has no sign-in for apps (Meta ended it in December 2024); Facebook covers the same Meta accounts.

## Official Facebook and Instagram pages
Sign-in, Explore, the side menu and Settings show "Follow Calros.ai" buttons. They open `instagram.com/_carlos.ai` and `facebook.com/fitpilotcoach`.
To use different pages, change `FP_SOCIAL` near the top of the main script in `web/index.html`.
