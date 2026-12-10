# Self-audit: StackAudit AI auditing itself

Emily's plan: the auditor audits its own repo as its first test run.
This is the instruction pack — **do not run it until the setup below is
done.** No Gemini audit has been run yet.

## What to run

1. Open the live app (or local dev server) and sign in with Google.
2. On the **Workspace** tab, choose **Public GitHub URL**.
3. Paste the repo URL: `https://github.com/HunnyBunny01995/StackAudit-AI`
   (or upload a ZIP of the repo if you are auditing the fixed copy
   locally — use the ZIP tab instead, so it audits the fixes, not the
   pre-fix code on GitHub).
4. Project name: `StackAudit AI (self-audit)`.
5. Recommended rulebooks: enable all three — **Security**, **Production
   readiness**, **Database + performance** — this is the point of the test.
6. Recommended personas: let the app auto-detect (it should find
   **Security Auditor** at minimum); or add one manually, e.g.
   **DevOps engineer** for the Render/Firebase setup.
7. Run the audit.

## What is excluded automatically

The URL inspector only fetches repo files under the size limits, and the
client-side filter (`src/utils/fileFilter.ts`) drops:
- `.git`, `node_modules`, `dist`, `build`, `coverage`, `.next`, `vendor`
- `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.kdbx`,
  `*credentials*`, `id_rsa*`, `id_ed25519*`, `.ssh/**`, `.env.example`
  stays (it is a template, not a secret)
- `package-lock.json`, `yarn.lock`, binary files, minified bundles

Before a ZIP self-audit, make sure no real secret file sits in the ZIP —
the filter drops them from the model input, but do not upload them at all.
A fresh repo checkout has none of these.

## Cost / quota note

- One full self-audit = 3 model calls (plus persona-detect) against your
  provider. On the server's default quota that is 1 of your 5 audits/day
  and roughly 120k input tokens + output (see PROVIDERS.md for the
  workload math). On Groq free that is a large slice of its 200k
  tokens/day — use a small bundle or the rule-based mode if you want to
  test the pipeline for free.
- The **rule-based audit** (no key configured) is the free rehearsal:
  run it first, check the pipeline end-to-end (SSE progress, report
  render, save to cloud library), then run the AI panel once with a key.

## What to check in the result

- The report should flag the things the review already found and the
  fixes addressed: unauthenticated endpoints (now fixed), the AI Studio
  config (now deleted), esbuild pin (now fixed), secret exclusion (now
  in place). If it flags any of those as still open, the fix is not
  complete — check the fix list in the review.
- The report should NOT contain any secret values (API keys, tokens) —
  the audit input filters strip them. If one appears, stop and treat it
  as a bug.

## Prerequisites (do these first)

- [ ] Firebase project set up (see FIREBASE_SETUP.md) — sign-in is
      required for the audit API now.
- [ ] LLM provider chosen (see PROVIDERS.md) — or run rule-based first.
- [ ] The fixed copy is live or running locally (`npm run build` /
      `npm run dev` in `~/workspace/stackaudit-ai/`).
