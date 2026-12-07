# FitPilot.ai accounts and emails (Supabase + Gmail)

Done already: Supabase project **fitpilot** (`lymvxofheywgxrtdqmzu`, Mumbai, free plan) with the migration below applied,
and `mobile/supabase.json` filled in. Left to do: steps 1, 2 and 4 (a Gmail app password, the email settings, the Gmail secrets).

The phone app asks for an email account the first time it opens. Supabase keeps the accounts and sends the sign-up
and password-reset codes. Gmail delivers those emails and the Monday summary.
Both are free at FitPilot's size: Supabase Free, and Gmail (about 500 emails a day).

No secret key is ever put in the app, in GitHub or in a chat. The app carries only the project address and its
**anon / publishable** key, which is designed to be public; the row rules in the migration decide what it can touch.

## 1. A Gmail app password (sends the sign-up and reset codes)
1. Use the Gmail account that should send FitPilot.ai's emails. Turn on **2-Step Verification**:
   myaccount.google.com → Security → 2-Step Verification.
2. myaccount.google.com/apppasswords → name it `FitPilot` → **Create**. Google shows a 16-letter password once.
   Copy it straight into Supabase in step 2 below and the `GMAIL_APP_PASSWORD` Edge Function secret. Never paste it into the app, GitHub or a chat.
3. Gmail sends up to about 500 emails a day, plenty for launch. Move to a domain sender later if you outgrow it.

## 2. Supabase email settings (Dashboard → Authentication)
1. **Sign In / Providers → Email**: Email provider on, **Confirm email** on, **Email OTP length 6**, OTP expiry 3600.
2. **Emails → SMTP Settings → Enable custom SMTP**:
   host `smtp.gmail.com`, port `465`, username = your full Gmail address, password = the 16-letter app password,
   sender email = the same Gmail address, sender name `FitPilot.ai`. Save.
3. **Emails → Templates**: paste `email-templates/confirm-signup.html` into **Confirm signup** (subject: *Your FitPilot.ai code*)
   and `email-templates/reset-password.html` into **Reset password** (subject: *Reset your FitPilot.ai password*).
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
The app always shows "Continue with Google" and "Continue with Facebook" (GitHub only once it is switched on). Until a provider is switched on in Supabase, tapping it tells people to use email for now. Each one opens in a secure
browser tab and comes back to the app at `com.fitpilotcoach.app://login-callback`.

1. Supabase → **Authentication → URL Configuration → Redirect URLs** → add `com.fitpilotcoach.app://login-callback`.
2. **Google:** console.cloud.google.com → APIs & Services → **OAuth consent screen** (External, app name FitPilot, your
   email, privacy policy link) → **Credentials → Create credentials → OAuth client ID → Web application**.
   Authorized redirect URI: `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback`.
   Copy the Client ID and Client secret into Supabase → **Authentication → Providers → Google** → Enable → Save.
3. **Facebook:** developers.facebook.com → **Create app** → "Authenticate and request data from users with Facebook Login".
   Facebook Login → Settings → **Valid OAuth Redirect URIs**: `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback`.
   App settings → Basic: add the privacy policy URL and a data deletion URL, then switch the app to **Live**.
   Copy the App ID and App secret into Supabase → **Authentication → Providers → Facebook** → Enable → Save.
4. **GitHub:** github.com → Settings → Developer settings → **OAuth Apps → New OAuth App**. Name FitPilot, homepage
   `https://fitpilotcoach.com`, Authorization callback URL `https://lymvxofheywgxrtdqmzu.supabase.co/auth/v1/callback`.
   Register, then **Generate a new client secret**. Copy the Client ID and secret into Supabase → **Authentication →
   Providers → GitHub** → Enable → Save.
5. **Instagram** has no sign-in for apps any more (Meta ended it in December 2024); Facebook covers the same Meta accounts.

## Official Facebook and Instagram pages
Sign-in, Explore, the side menu and Settings show "Follow FitPilot.ai" buttons. They open `instagram.com/fitpilot.official` and `facebook.com/fitpilotcoach`.
To use different pages, change `FP_SOCIAL` near the top of the main script in `web/index.html`.
