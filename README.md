# StackAudit AI

Give it code — a ZIP upload, a public GitHub URL, pasted files, or an
Android APK / iPhone IPA app package — and
it audits the code like a small panel of engineers: security,
architecture, database, QA, plus domain personas you pick. It scores the
code, lists concrete fixes, and saves reports and reusable rulebooks.

## How it works

- **Rule-based audit (default, free).** With no AI key configured
  anywhere, audits run on deterministic static checks: leaked secrets,
  unsafe patterns, open Firestore rules, missing auth on server routes,
  wildcard dependencies, and basic hygiene. It costs zero tokens and
  always works. The report says plainly that no AI ran.
- **AI panel (optional, bring your own key).** A visitor can paste their
  own LLM key in the app (Groq, OpenRouter, or Gemini), or the server
  can be configured with one. The visitor's key is used for that request
  only, is kept in that browser tab, and is never stored or logged
  server-side. There is no silent paid fallback and no silent Google
  fallback. See [PROVIDERS.md](PROVIDERS.md).
- **Sign-in required.** The audit API requires a verified Google
  sign-in (Firebase Auth), and every signed-in user gets a daily quota
  (default: 500,000 estimated tokens/day, 5 audits/day). The quota guard
  fails closed.

## Run it locally

```bash
npm install
cp .env.example .env   # then fill in your own values, never commit .env
npm run build
npm start
```

For local development without Firebase credentials, set
`AUTH_MODE=dev` in `.env` — never in production. In production the
server refuses to start without Firebase Auth configured; a project ID
alone (`FIREBASE_PROJECT_ID`) is enough to verify sign-in tokens. See
[FIREBASE_SETUP.md](FIREBASE_SETUP.md).

Tests:

```bash
npm test
```

## Deploy

The repo includes a Render Blueprint ([render.yaml](render.yaml)):
Render → New → Blueprint → pick this repo. It creates a free Web
Service. Set the `VITE_FIREBASE_*` values from your own Firebase web
app in the service's Environment (they are baked into the browser
build, so redeploy after changing them), deploy the
`firestore.rules` to your Firebase project, and add the Render domain
to Firebase Authentication → Settings → Authorized domains. No secrets
are stored in this repo — keys live only in env vars.

If GitHub-URL audits fail with `GitHub API returned 403 (Forbidden)`,
that is GitHub's unauthenticated rate limit (60/hour on a shared IP).
Set the optional server env var `GITHUB_TOKEN` to a fine-grained
personal access token (read-only, public repositories) in Render —
see [PROVIDERS.md](PROVIDERS.md) — or use the ZIP tab, which never
touches the GitHub API.

## Self-audit

The app can audit its own repo — see
[SELF_AUDIT.md](SELF_AUDIT.md). Run the rule-based audit first (free,
no key), then the AI panel once with a key if you want the deeper
review.
