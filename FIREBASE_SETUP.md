# Firebase setup for StackAudit AI

The app needs **your own Firebase project**. It used to ship with a
committed `firebase-applet-config.json` pointing at Google's shared
AI Studio project (`gen-lang-client-0668155476`) — that file is deleted
and the app no longer reads it. Everything below is about your project.

## 1. Create the Firebase project

1. Go to [Firebase console](https://console.firebase.google.com) and
   **Add project**. Name it anything (e.g. `stackaudit-ai`).
2. Accept the defaults. You do **not** need Google Analytics.

## 2. Enable Google sign-in

1. Console → **Build → Authentication → Get started**.
2. **Sign-in method → Google → Enable** (pick a support email — any
   Google account address is fine) → **Save**.
3. **Authentication → Settings → Authorized domains** → add your live
   site's domain (e.g. `stackaudit-ai.onrender.com`). `localhost` is
   already allowed for local dev.

## 3. Create the Firestore database

1. Console → **Build → Firestore Database → Create database**.
2. Start in **production mode** (the repo's `firestore.rules` are the
   deny-by-default rules — deploy them next), pick a location
   (nearest to you), and create.
3. Note whether you made the **(default)** database or a **named** one:
   if named, you will set `VITE_FIREBASE_DATABASE_ID` to that name.

## 4. Copy the web-app config

1. Console → **Project settings (gear) → Your apps → </> Web app** →
   **Register app** (any nickname, e.g. `stackaudit-ai-web`).
2. Firebase shows a config object with `apiKey`, `authDomain`,
   `projectId`, `storageBucket`, `messagingSenderId`, `appId`. Copy
   each value into these env vars (AI Studio: **Secrets**; Render:
   **Environment** — they are baked into the build, so redeploy after
   changing them):
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_DATABASE_ID` — only if you made a named database.
3. Also set `FIREBASE_PROJECT_ID` (same value as
   `VITE_FIREBASE_PROJECT_ID`) on the **server** — that is all the
   server needs to verify sign-in tokens.

## 5. Deploy the Firestore rules

The repo's `firestore.rules` are deny-by-default: only a signed-in user
with a verified email can read/write their own audits and rulebooks.

1. Install the Firebase CLI once: `npm install -g firebase-tools`
2. Sign in: `firebase login`
3. In the repo folder, edit `firebase.json` and replace
   `REPLACE-WITH-YOUR-DATABASE-ID` with your database id
   (`(default)` for the default database, or your named database id).
4. Deploy:
   ```
   firebase deploy --only firestore
   ```
   (For a named database: `firebase deploy --only firestore:<database-id>`.)
5. Verify in the console: **Firestore → Rules** should show the deployed
   rules with a timestamp. If the rules fail to deploy, the app cannot
   save audits — the audit API itself still works.

## 6. (Optional) Service account for the server

Token verification works with just `FIREBASE_PROJECT_ID`. You only need
a service account if the server ever needs Admin access (it does not
today). If you add one later: **Project settings → Service accounts →
Generate new private key** → download the JSON → paste its whole
contents into `FIREBASE_SERVICE_ACCOUNT_JSON` as a server env var
(Render: Environment, one line). **Never commit the JSON file.**

## 7. Local development without Firebase

Set `AUTH_MODE=dev` in a local `.env` (never in production). The API
then accepts requests without a token as a local dev user. The server
**refuses to start** with `AUTH_MODE=dev` when `NODE_ENV=production`,
and refuses to start in production with no Firebase credentials at all.

## What you need to supply (checklist)

- [ ] Firebase project id and the six web-app config values (step 4)
- [ ] Google sign-in enabled, live domain added to authorized domains
- [ ] Firestore database created (default or named — note which)
- [ ] `firestore.rules` deployed (step 5)
- [ ] `FIREBASE_PROJECT_ID` set as a server env var (step 4.3)
