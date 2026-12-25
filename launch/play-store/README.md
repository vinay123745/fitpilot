# Calros.ai: launch on Google Play

Everything to upload is in this folder. Work through the steps in order in **Play Console** (play.google.com/console).
Text to paste is in `3-text/`; images are in `2-graphics/`; the app is in `1-app/`.

| Folder | What's inside |
|---|---|
| `1-app/` | `Calros-1.0.41.aab` (upload to Play), `Calros-1.0.41.apk` (install on a phone to test first) |
| `2-graphics/` | App icon 512 × 512, feature graphic 1024 × 500, phone screenshots 1080 × 1920 (`real-phone-screenshots/`: 4 from the app on your phone; `phone-screenshots/`: 8 more) |
| `3-text/` | Store listing text, App content answers (incl. Data safety), subscriptions, release notes |

## Before you start (once)
1. **Public pages** (privacy policy, terms, delete account; Play checks these links) are already live on Render
   (static site `calros-legal`, free). Open https://calros-legal.onrender.com/privacy.html and
   https://calros-legal.onrender.com/delete-account.html once to check. To change them, edit `site/`, run
   `python3 tools/build_legal_site.py` and push: Render republishes automatically.
2. **Server:** add at least one AI key in Supabase (Edge Functions → Secrets), and turn on anonymous sign-ins
   (`DEPLOY.md`, sections 2 and 3).
3. **Test the APK:** install `1-app/Calros-1.0.41.apk` on an Android phone and go through the checklist in
   `tests/coach/README.md`.

## Step 1. Create the app
Play Console → **Create app**:
- App name: `Calros.ai`. Default language: English (India) or English (United States).
- App or game: **App**. Free or paid: **Free** (subscriptions are inside the app).
- Accept the declarations.
The package name is set by the first upload: `com.calros.app`. It can't be changed later.

## Step 2. App content (Policy and programs → App content)
Answer every section from `3-text/app-content-answers.md`: privacy policy, app access, ads, content rating, target
audience, news, health apps, government and financial features, advertising ID, account deletion and **Data safety**.

## Step 3. Store listing (Grow users → Store presence → Main store listing)
- Paste the name, short and full description from `3-text/store-listing.md`.
- Upload `2-graphics/app-icon-512.png`, `2-graphics/feature-graphic-1024x500.png` and the phone screenshots in order: the 4 in
  `real-phone-screenshots/` first, then any of the 8 in `phone-screenshots/` (Play takes up to 8).
- Store settings: category **Health & Fitness**, tags, and contact email/website from the same file.

## Step 4. Subscriptions (Monetize with Play → Products → Subscriptions)
Create the six subscriptions in `3-text/subscriptions.md` with **exactly** those product IDs, and activate them.
(Play lets you create subscriptions only after a bundle has been uploaded once, so you may need to do Step 5 first
and come back.) Add your Gmail under Settings → **License testing** to buy test subscriptions without being charged.

## Step 5. Upload the app (Test and release → Testing → Internal testing)
1. **Create new release**. If asked about **Play App Signing**, choose **Use Google-generated key** (recommended). Your
   upload key stays `fitpilot-upload.keystore`.
2. Upload `1-app/Calros-1.0.41.aab`. Release name: `1.0.41`.
3. Release notes: paste from `3-text/release-notes.txt`.
4. Save → Review release → **Start rollout to Internal testing**. Add yourself as a tester (Testers tab) and install
   from the opt-in link.

## Step 6. Closed testing, then production
- **Personal developer accounts** made after 13 November 2023 must run a **closed test with at least 12 testers,
  opted in for 14 days in a row**, before applying for production. Create a Closed testing track, promote the same
  release to it, add 12+ testers' Gmail addresses (or a Google Group), and share the opt-in link.
- Organisation accounts can skip this and go straight to production.
- Then: Dashboard → **Apply for production** → create a Production release with the same bundle → **Staged rollout**
  (for example 20%) → Send for review. Review usually takes from a day to a week.

## After launch
- Purchase checks: add the Google Play service account key and switch checks on (`DEPLOY.md`, section 5).
- Updates: raise the version, build, sign and upload (`DEPLOY.md`, section 6). Always use the same upload key.
