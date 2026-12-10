# LLM providers for StackAudit AI — research, decision, setup

**Decision: the app must run OFF Google AI if possible.**
A published copy must not spend the key owner's limit, tokens, or daily cap.
Hydrogen is free, but it is still the key owner's cap. Argon is paid — never use it.

**What this means in the code:** the audit engine talks to a small
`LlmProvider` interface (`src/server/llmProvider.ts`). The provider is
chosen per request: a key the visitor supplies wins, then a server key,
then — if nothing is configured — the deterministic rule-based audit
(`src/server/rulesAuditor.ts`), which costs zero tokens and always works.
There is no silent paid fallback and no silent Google fallback.

## The workload, so the numbers below mean something

One full audit makes **3 parallel model calls** (plus a 4th persona-detect
call when no personas were given), and the same code bundle (up to 160k
chars ≈ 40k tokens) is sent in full to **each** call. So one full audit
is roughly **120k input tokens + output** (output with high thinking can
be tens of thousands of tokens). A provider fits only if it can take a
~40k-token input in one call, return structured JSON, and survive 3
parallel calls. That rules out more than the headline "free" suggests.

## Research (checked Dec 10, 2026)

### Groq — best free numbers on paper, two real problems
- **Free tier (Groq docs, console.groq.com/docs/rate-limits):**
  `openai/gpt-oss-120b` — 30 requests/min, **1,000 requests/day,
  8,000 tokens/min, 200,000 tokens/day**. No card needed for the Free plan.
- **OpenAI-compatible** endpoint: `https://api.groq.com/openai/v1`.
  Structured JSON output supported. 128k context. Reasoning supported.
- **Problem 1 — the 8,000 tokens/min cap.** One audit call with a 40k-token
  bundle blows the per-minute cap and gets a 429. Groq free only fits
  SMALL audits (a few thousand tokens per call), unless the bundle is
  shrunk first. At 200k tokens/day it is also ~1 full-size audit a day.
- **Use it as:** visitor bring-your-own-key for small/medium audits, or
  server key. Set
  `QUOTA_TOKENS_PER_DAY=150000` (below Groq's 200k/day, leaving headroom).

### OpenRouter free models — best request economics, shaky roster
- **Free tier (OpenRouter limits page):** models ending in `:free` —
  **20 requests/min, 50 requests/day** with under $10 of credits bought
  (1,000/day after a $10 purchase). **No token cap** — a 200k-token
  request costs one request. No card needed for free models.
- 50 requests/day ≈ 12 full audits a day (3–4 calls each). That is the
  best free economics of any option here.
- **Catches:** the free roster **rotates weekly** — `gpt-oss-120b:free`
  was free in mid-2026 and is not free now. Current free models (late
  2026) include Gemma 4 31B, NVIDIA Nemotron 3 Ultra, and others; quality
  for a code audit varies by model. Upstream 429s are common even under
  the limits, and free-model data may be used for training.
- **OpenAI-compatible** endpoint: `https://openrouter.ai/api/v1`.
  Structured output supported on most free models; the `openrouter/free`
  router picks an available free model for you.
- **Use it as:** the default server key if you create an OpenRouter
  account (email/GitHub, no card) — with `LLM_MODEL=openrouter/free` —
  or as a visitor key. Expect occasional 429s and model churn.

### Cloudflare Workers AI — real, but ~1–2 full audits a day
- **Free tier (Cloudflare docs, developers.cloudflare.com/workers-ai):
  10,000 Neurons/day at no charge**, reset daily at 00:00 UTC. No card
  needed for the free allocation (going over it needs the Workers Paid
  plan, $5/month minimum — the quota guard below is what stops that).
- Cost depends on the model. On Llama 3.3 70B (128k context), a full
  audit is roughly 9,000 neurons — nearly the whole day. On
  `@cf/openai/gpt-oss-120b` it is roughly 6,000 neurons — about 1.7 full
  audits a day. Small models are far cheaper but too weak for a quality
  audit panel.
- Access is via a Cloudflare API token + account ID (REST API), so the
  app would call Cloudflare from the server — feasible, but **not yet
  implemented**: there is no Cloudflare driver in this codebase. It needs
  a Cloudflare account (free) and a driver written against
  `api.cloudflare.com/client/v4/accounts/<id>/ai/run/<model>`.
- **Use it as:** a later addition, not the first provider.

### Hugging Face Inference Providers — NOT free any more
- **Free accounts get no monthly inference credits any more** (changed
  autumn 2026; a live call from a free account returns HTTP 402
  "Purchase pre-paid credits"). PRO ($9/month) includes $2 of credit.
  The old "~1,000 free requests a day" figure described the retired
  serverless Inference API. **Do not plan around Hugging Face as a free
  provider.**

### Google Gemini (Hydrogen) — verified, kept as opt-in only
- **Verified Dec 10, 2026 from Google's own pricing page
  (ai.google.dev/gemini-api/docs/pricing): `gemini-4-hydrogen` IS a real
  API model. Free tier: input, output (including thinking tokens), and
  caching are all "Free of charge", rate-limited. Paid tier: $1.50 / $7.50
  per 1M tokens. Free-tier data may be used to improve Google's products.**
- **The catch:** Google publishes NO fixed daily token number for
  Hydrogen — limits are shown per project in AI Studio
  (aistudio.google.com/rate-limit). The exact number is unverified, which
  is why the quota guard uses a conservative default (500k
  tokens/user/day) and an env var. Whether a key is free or paid depends
  on billing on the Google Cloud project behind it.
- **Argon is paid and deprecated** (routes to Carbon from Dec 15, 2026).
  Never use it.
- **Use it as:** your own key for your own use (e.g. in AI Studio), or
  a visitor's key — never as the published default.

### Others, not verified for this app
- **Cerebras** now requires a card for its trial; **Together AI**
  requires a $5 purchase; **Mistral** has a no-card free mode but its
  limits and model fit were not verified for this workload. Any of them
  can be plugged in later through the `openai-compatible` provider.

## The publishable design (what is implemented)

1. **Rule-based audit is the default.** No key configured anywhere →
   the audit runs on static rules. It always works and costs nothing.
   The report says so plainly.
2. **Bring-your-own-key.** A visitor can paste their own Groq /
   OpenRouter / Gemini key in the workspace ("AI panel — use your own
   key"). It is kept in that browser tab only (session storage), sent
   with each audit request, and never stored or logged server-side.
   Their key, their cap — never the owner's.
3. **Server key (optional).** If you want the AI panel on without
   visitors bringing keys, set `LLM_PROVIDER` + the key in Render
   env vars. Recommended first choice: OpenRouter free (`LLM_PROVIDER=
   openrouter`, `LLM_MODEL=openrouter/free`) — no card, 50 requests/day.
4. **Quota guard (per signed-in user, fail-closed).** Token-based
   (`src/server/quota.ts`): every LLM audit is charged an estimate
   before it runs. Defaults: 500,000 tokens/day, 5 audits/day.
   Per-provider tuning: Groq → `QUOTA_TOKENS_PER_DAY=150000`;
   OpenRouter free → the 50-request/day platform cap is the binding
   limit, the token budget rarely binds.
5. **Gemini stays as an opt-in provider** (`LLM_PROVIDER=gemini`,
   `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-4-hydrogen`). It is not the
   default and is never used silently.

## GitHub token (optional, fixes the 403 rate limit)

The GitHub-URL audit fetches a public repo through the GitHub API
(`src/server/urlInspector.ts`). With no token, GitHub allows only
**60 requests/hour per originating IP** — and the Render server shares
its egress IP with many other apps, so the budget runs out and audits
fail with `GitHub API returned 403 (Forbidden)`. The ZIP tab never
touches the GitHub API, so it always works without a token.

Set `GITHUB_TOKEN` as a server env var in Render (Environment, not a
`VITE_*` var — it is server-only, so no rebuild is needed, just a
redeploy/restart). Use a **fine-grained personal access token** with
read-only access to public repositories only (no other permissions, no
expiry needed but an expiry is fine). Authenticated, the limit is
**5,000 requests/hour**. The token is sent only to `api.github.com`,
never to `raw.githubusercontent.com`, and is never logged or put in an
error message. With no token set, the app behaves exactly as before.

## Setup

- **GitHub token (fixes the 403):** create a fine-grained personal
  access token at github.com/settings/tokens (read-only, public
  repositories only) and set `GITHUB_TOKEN=<token>` in Render env
  vars, then redeploy. Optional — the ZIP tab works without it.
- **OpenRouter (recommended first):** create an account at
  openrouter.ai (email or GitHub, no card), create a key at
  openrouter.ai/keys, set `LLM_PROVIDER=openrouter`,
  `LLM_API_KEY=<key>`, `LLM_MODEL=openrouter/free` in Render env vars.
- **Groq:** create a key at console.groq.com/keys and set
  `LLM_PROVIDER=groq`,
  `LLM_API_KEY=<key>`, `LLM_MODEL=openai/gpt-oss-120b`,
  `QUOTA_TOKENS_PER_DAY=150000`.
- **No key at all:** nothing to do — the app runs rule-based audits.
- **Visitors:** they paste their own key in the workspace; no account
  setup needed on the owner's side.
