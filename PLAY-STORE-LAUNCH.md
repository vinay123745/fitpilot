# FitPilot: payments and Google Play launch

## 1. Payments: international with Razorpay

Razorpay is the only payment service you need.

| Where | Shown in | How people pay |
|---|---|---|
| India | INR | Google Pay, PhonePe, Amazon Pay, any UPI app, cards |
| Every other country | Their own currency (36 currencies) | Visa, Mastercard and Amex cards, PayPal |

- **Plans everywhere:** pay once for 1, 3 or 12 months, or auto-renew monthly or yearly.
- **Prices:** $3 a month and $10 a year, converted to the local currency every day.
- **Stripe:** optional. If you add a Stripe key, people get "Pay with card instead" as a second choice. New Stripe accounts in India are invite-only, so Razorpay alone is fine.

**To switch it on:**

1. In the Razorpay Dashboard, go to **Account & Settings → International payments** and activate **International cards**. Razorpay reviews your website, which needs the About, Contact, Pricing, Terms, Privacy and Refunds pages; they are all there.
2. For PayPal, open **Account & Settings → Payment methods**, turn on PayPal and link your PayPal business account.
3. In Render, set `RAZORPAY_INTERNATIONAL` to `1`. This is already in `render.yaml`. Set it to `0` to keep Razorpay to India only.
4. Redeploy. Make one test payment in INR and one in USD with your test keys, then switch to your live keys.

## 2. Google Play: Pro is sold with Google Play Billing

FitPilot is an Android app, and Google Play requires its own billing for subscriptions sold inside a Play app. So:

| Where | How people pay |
|---|---|
| **Play Store app** (opens with `?source=play`) | Google Play Billing, in the phone's own currency: cards, UPI, Google Pay, carrier billing and Play balance |
| **Website** in Chrome | Razorpay, as before |

- **In the Play app:**
  - The payment form shows Google Play's prices.
  - Tapping Continue opens Google Play's own payment sheet.
  - The server confirms every purchase with Google and acknowledges it. Google refunds purchases that aren't acknowledged within 3 days.
  - Pro then switches on.
- **On a new phone or after a reinstall,** Pro comes back by itself from the person's Google account. "Restore purchases" does the same.
- **Cancelling and changing payment method** happen in the Play Store. Settings → Your plan → **Manage in Google Play** opens it.
- **Fees:** Google keeps 15% of subscription payments (on your first 1 million USD a year).
- **If Play billing isn't set up yet** (no service account on the server), the Play app sells nothing and shows a "part of FitPilot Pro" page instead. That's also allowed.

### Set up Google Play Billing (once)

Do this **after step 6**. Play Console lets you create subscriptions only once the app exists and an `.aab` built with "Google Play billing: On" has been uploaded to a testing track.

1. **Payments profile:** in Play Console, open **Setup → Payments profile** and create one. It needs your bank account and, in India, your PAN/GST details.
2. **Create the two subscriptions:** open **Monetize with Play → Products → Subscriptions → Create subscription**.

   | Product ID | Name | Base plan | Price |
   |---|---|---|---|
   | `pro_monthly` | FitPilot Pro Monthly | Auto-renewing, every 1 month | ₹269 (or US$3), then "Update prices" for all countries |
   | `pro_yearly` | FitPilot Pro Yearly | Auto-renewing, every 1 year | ₹889 (or US$10), then "Update prices" for all countries |

   Activate both base plans. You can also add a free-trial offer in Play Console.
3. **Service account** (this is how the server checks purchases):
   1. In Google Cloud Console, create or choose a project and enable the **Google Play Android Developer API**.
   2. In **IAM → Service accounts**, create one (for example `fitpilot-billing`). Open **Keys → Add key → JSON**. A file downloads.
   3. In Play Console, open **Users and permissions → Invite new users** and enter the service account's email. For the FitPilot app, give **View financial data** and **Manage orders and subscriptions**.
   4. In Render → Environment, add `PLAY_SERVICE_ACCOUNT_JSON` and paste the **whole JSON file** as its value. Only put it in Render, never in the code or in a chat.
   5. Redeploy. It can take up to 24 hours after the invitation before Google accepts the service account.
4. **Test it:**
   1. Play Console → **Setup → License testing**: add your Gmail address (test purchases are free and renew quickly).
   2. Install the app from your closed-testing link and buy Pro. Pro should switch on, and Settings should say "paid with Google Play".

## 3. Before you start

- [ ] The server (Supabase) is set up: AI keys and settings in `DEPLOY.md`, sections 2 and 3.
- [ ] The public pages (Render static site `calros-legal`) open: `https://calros-legal.onrender.com/privacy.html` and `https://calros-legal.onrender.com/delete-account.html`
      (`launch/play-store/README.md`, "Before you start").
- [ ] You have a Google Play developer account (25 USD, one time). Personal accounts need an ID check.

## 4. Build the Android app (phone-only, no website needed)

FitPilot for Android carries the whole app inside it (folder `mobile/`, built with Capacitor):

- It needs no website and works offline: food logging from the built-in food tables, plans, workouts with photos, trackers, the quiz, the notebook, and the coach, answered by FitPilot's own engine on the phone.
- Photo logging and the AI service are left out.
- Pro is sold with Google Play Billing (`pro_monthly`, `pro_yearly`) and checked on the phone.
- Package `com.fitpilotcoach.app`, target Android 16 (API 36), runs on Android 7 and newer.

**Build it, either way:**
- **GitHub:** connect GitHub to Claude (claude.ai → Settings → Connectors → GitHub). The **Android build** workflow then makes the `.aab` and an APK.
- **Android Studio:**
  1. Unzip `FitPilot-Android-Studio.zip` and open `mobile/android`.
  2. Choose Build → Generate Signed App Bundle or APK.
  3. Pick `fitpilot-upload.keystore` with alias `fitpilot` (the password is in `KEEP-THIS-SAFE.txt`).

**Keep the upload key safe** (`FitPilot-upload-key.zip`). Every update must be signed with it.

## 6. Play Console: create the app



**Create app:**
- Name: FitPilot
- Default language: English (United States)
- App or game: App
- Free or paid: **Free** (Pro is an in-app subscription)

**Store listing** (**Grow users → Store presence → Main store listing**):

- **App name** (30 characters max): `FitPilot: Workout & Diet Plan`
- **Short description** (80 characters max): `Workout and diet plans for your goal, macro tracking and real exercise photos.`
- **Full description:**

```
FitPilot builds your workout plan and diet plan from your goal, then helps you follow them every day.

TRACK FOOD THE EASY WAY
• Just type what you ate ("2 rotis, dal and a bowl of curd"): calories, protein, carbs and fat are worked out for you
• Indian and international foods, with a large built-in food database
• Daily calorie and macro targets set from your body, activity and goal

WORKOUT PLANS FOR YOUR GOAL
• A weekly plan for gym, home or bodyweight training, built around your days and experience
• Plans for 12 sports, from running and cycling to football, cricket and swimming, with sport-specific strength work
• Real photos of every exercise, start and finish positions, step-by-step form tips and muscles worked
• A workout library by category: gym splits, home, cardio and HIIT, mobility and sports

STAY ON TRACK
• Water, sleep, steps and habit trackers
• Weight tracker with trends
• Weekly summary and streaks
• Three quick fitness questions a day: morning, afternoon and night

FITPILOT PRO
Pro (monthly or yearly subscription through Google Play) adds workout plans, the AI coach, the notebook, the nutrition guide, strength and PR tracking, insights and more AI chats a day, with no ads. The free version includes food logging, trackers, weigh-ins, the weekly summary and the daily quiz.

FitPilot gives general fitness and nutrition information. It isn't medical advice: talk to a doctor before starting a new diet or exercise programme, especially if you have a health condition.
```

**Graphics** (all in this folder):

| Item | File |
|---|---|
| App icon | `app-icon-512.png` |
| Feature graphic | `feature-graphic-1024x500.png` |
| Phone screenshots | `screenshots/phone-1.png` to `phone-6.png` (1080 × 1920) |

**Category and contact:**
- Category: **Health & Fitness**
- Email: your business email
- Website: `https://calros-legal.onrender.com/`

## 7. Play Console: App content

Go to **Policy → App content** and fill in each section:

- **Privacy policy:** `https://calros-legal.onrender.com/privacy.html` (built from `site/` with `tools/build_legal_site.py`, served by the Render static site `calros-legal`)
- **Ads:** **Yes, my app contains ads.** The free version shows ads.
- **App access:** "All functionality is available without special access". Accounts are optional, and Pro features show a lock page.
- **Content rating:** start the questionnaire, with category Health & Fitness.
  - Answer **No** to violence, sexuality, drugs, gambling and user-to-user chat.
  - Answer **No** to "users can interact or exchange content". The AI coach is a chat with the app, not with other people.
- **Target audience:** **18 and over.** Choosing under-13s brings the Families policy and different rules for ads.
- **News app:** No.
- **Health apps:** tick **Fitness** (activity and exercise tracking) and **Nutrition and weight management**. It is not a medical device and makes no medical claims.
- **Government app / Financial features:** No.
- **Account deletion:**
  - Users can create an account: **Yes**.
  - Delete-account URL: `https://calros-legal.onrender.com/delete-account.html`.
  - In the app, it's under Settings → Account → Delete account.
- **Data safety:** the answers below match what the app does today.

**Data safety answers** (updated 13 December 2026 for the coach chat, saved chats, voice and AdMob). Whole form:
- Does your app collect or share any of the required user data types? **Yes.**
- Is all user data encrypted in transit? **Yes** (HTTPS everywhere).
- Do you provide a way for users to request that their data is deleted? **Yes**: in the app (Settings → Account →
  Delete account; chats under Settings → Delete all my chats) and at `https://calros-legal.onrender.com/delete-account.html`.

"Shared" below means sent to another company for its own use as well as ours. The AI rows say **Yes** because some free
AI services may use requests to improve their products (Google's free Gemini tier does). If you later use only paid AI
tiers that don't, those rows can become **No** (service providers working for you don't count as sharing).

| Data type (Play's name) | Collected | Shared | Kept or ephemeral | Optional | Purposes |
|---|---|---|---|---|---|
| Personal info → **Name** | Yes | No | Kept | Yes (accounts are optional) | Account management |
| Personal info → **Email address** | Yes | No | Kept | Yes | Account management, Developer communications (Monday email) |
| Personal info → **User IDs** | Yes (a random account ID) | No | Kept | No | App functionality, Fraud prevention, security and compliance |
| Financial info → **Purchase history** | Yes | No | Kept | Yes (only if they buy) | App functionality, Account management |
| Health and fitness → **Health info** (weight, sleep, food) | Yes | Yes (AI providers) | Kept (daily totals for the weekly email, chats) | Yes | App functionality, Personalization, Developer communications |
| Health and fitness → **Fitness info** (workouts, lifts, steps) | Yes | Yes (AI providers) | Kept (daily totals, chats) | Yes | App functionality, Personalization |
| Messages → **Other in-app messages** (coach chat) | Yes | Yes (AI providers) | Kept until deleted | Yes | App functionality |
| Photos and videos → **Photos** | Yes | Yes (AI providers) | Ephemeral (not stored) | Yes | App functionality |
| Audio → **Voice or sound recordings** | Yes | Yes (the phone's speech service, usually Google) | Ephemeral | Yes | App functionality |
| Location → **Approximate location** | Yes (from the IP address for ads; the optional weather location, rounded to ~10 km) | Yes (Google AdMob; Open-Meteo for weather) | Kept by Google (ads); weather requests aren't kept | No | Advertising or marketing, Fraud prevention, App functionality |
| App activity → **App interactions** | Yes (ad views and taps) | Yes (Google AdMob) | Kept by Google | No | Advertising or marketing, Analytics, Fraud prevention |
| App info and performance → **Crash logs**, **Diagnostics** | Yes (Google AdMob) | Yes (Google AdMob) | Kept by Google | No | Analytics, Fraud prevention |
| Device or other IDs → **Device or other IDs** (advertising ID, app set ID) | Yes | Yes (Google AdMob) | Kept by Google | No | Advertising or marketing, Fraud prevention, Analytics |

Not collected: precise location, contacts, calendar, files and docs, web browsing, installed apps, other financial
info, race, religion, sexual orientation, political views.

The rows for Google AdMob come from Google's own list for the Mobile Ads SDK
(developers.google.com/admob/android/privacy/play-data-disclosure). Check it again when you update the ads plugin.
Keep this table, the privacy policy (`server/public/privacy.html`) and the app in step: if the app starts keeping
something new, update all three.

## 8. Testing, then production

1. **Closed testing first.** Personal developer accounts created after 13 November 2023 must run a closed test with **at least 12 testers, opted in for 14 days in a row**, before they can apply for production.
   - Go to **Test and release → Testing → Closed testing → Create track**.
   - Upload `app-release-bundle.aab`, add your testers' Gmail addresses (a Google Group works), and send them the opt-in link.
   - Organisation accounts can skip this step.
2. After 14 days, apply for production access in **Dashboard**. Then create a **Production** release with the same `.aab`. Review usually takes 1 to 7 days.
3. **Release notes for 1.0.0:**

```
First release of FitPilot: workout and diet plans for your goal, food and macro tracking, real exercise photos, sports plans, trackers and a daily quiz.
```

## 9. Updating the app later

The app carries its own copy of the screens (built with Capacitor from `web/index.html`), so **every change to the
app's screens, features or prices needs a new Play release**. Server changes (AI, chat, database) go live without one.

The full steps (version number, GitHub build, signing with `tools/sign-release.sh`, internal → closed → production
testing, and what to do if a release goes wrong) are in **`DEPLOY.md`, section 6**. Always use the same upload key
(`fitpilot-upload.keystore`) and a higher version code than the last upload.
