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

- [ ] The server is live on Render at your domain (`https://fitpilotcoach.com`), with HTTPS.
- [ ] `https://fitpilotcoach.com/privacy.html` and `https://fitpilotcoach.com/delete-account.html` open.
- [ ] You have a Google Play developer account (25 USD, one time). Personal accounts need an ID check.

## 4. Build the Android app (no coding, about 10 minutes)

1. Go to **pwabuilder.com**, enter `https://fitpilotcoach.com` and press **Start**.
2. Choose **Package for stores → Android → Generate package**. Under **All settings**, fill in:

   | Field | Value |
   |---|---|
   | Package ID | `com.fitpilotcoach.app` (it can never be changed later) |
   | App name | `FitPilot` |
   | Short name | `FitPilot` |
   | App version | `1.0.0` |
   | Version code | `1` (add 1 for every update you upload) |
   | Host | `fitpilotcoach.com` |
   | Start URL | `/?source=play` (**important**: this is what turns off selling in the app) |
   | Theme colour, Background colour, Navigation colour | `#0F3B2C` |
   | Display mode | Standalone |
   | Notification delegation | On |
   | Location delegation | Off |
   | Google Play billing | **On** (this is what lets the app use Google Play's payment sheet) |
   | Signing key | Create new |

3. Download the zip. It contains:
   - `app-release-bundle.aab`, which you upload to Play;
   - an `.apk` to test on your phone;
   - `signing.keystore` and `signing-key-info.txt`. **Keep these two safe and private, with a backup.** You need them for every update.
   - `assetlinks.json`.
4. Install the `.apk` on your Android phone and check that it opens without a browser address bar.

## 5. Link the app to your website

Without this link, the app shows a browser bar at the top.

1. In Play Console, open your app → **Test and release → Setup → App signing**, and copy the **SHA-256 certificate fingerprint**. Play re-signs your app, so use this one, not your upload key's.
2. In Render → Environment, set:
   - `ANDROID_SHA256` to that fingerprint (it looks like `AB:CD:…`, 32 pairs);
   - `ANDROID_PACKAGE` to `com.fitpilotcoach.app`.
3. Redeploy, then open `https://fitpilotcoach.com/.well-known/assetlinks.json`. It should show your package name and fingerprint.
4. If you also want the version you sideloaded to work full screen, add the fingerprint from `signing-key-info.txt` to `ANDROID_SHA256` as well, separated by a comma.

## 6. Play Console: create the app

When the app is live, set `PLAY_STORE_URL` in Render to `https://play.google.com/store/apps/details?id=com.fitpilotcoach.app`. From then on, the website's "Download" button on Android phones opens the Play Store listing.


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
- Website: `https://fitpilotcoach.com`

## 7. Play Console: App content

Go to **Policy → App content** and fill in each section:

- **Privacy policy:** `https://fitpilotcoach.com/privacy.html`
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
  - Delete-account URL: `https://fitpilotcoach.com/delete-account.html`.
  - In the app, it's under Settings → Account → Delete account.
- **Data safety:** the answers below match what the app does today.

**Data safety answers.** These apply across the whole form:
- Is data encrypted in transit? **Yes** (HTTPS).
- Can users request deletion? **Yes.**

| Data type | Collected? | Shared? | Optional? | Purpose |
|---|---|---|---|---|
| Personal info: email address | Yes | No | Yes (accounts are optional) | Account management |
| Personal info: name | Yes | No | Yes | Account management |
| Financial info: purchase history | Yes (Google Play or website purchases) | No | Yes (only if they buy Pro) | App functionality, account management |
| Health and fitness: fitness info and health info | Yes, processed ephemerally (see note) | Yes, with AI service providers | Yes | App functionality |
| Photos | Yes, processed ephemerally (only when they log food by photo) | Yes, with AI service providers | Yes | App functionality |
| App info and performance: crash logs | No | — | — | — |
| Device or other IDs | Yes (if Google AdSense is on) | Yes (advertising) | No | Advertising |

Note: food logs, workouts, weight and notes are stored on the phone. What reaches the server is the text or photo of an AI request, which is answered and then discarded. That's why those rows say "processed ephemerally". If you later save logs on the server, update this form.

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

**Website changes** (the app's screens, features and prices) go live in the Play app as soon as you redeploy the server. You don't need to upload anything to Play.

**For changes to the Android shell itself** (name, icon, colours), rebuild in PWABuilder:
- Use the **same package ID and the same signing.keystore** ("Use mine" under signing key).
- Bump the version code (2, 3, …).
- Upload the new `.aab`.
