/**
 * Token-based daily quota guard for StackAudit AI.
 *
 * Why tokens, not just requests: the Gemini model (gemini-4-hydrogen) is
 * FREE on the Gemini API free tier, but that free tier has a DAILY TOKEN
 * LIMIT. Google does NOT publish a fixed daily
 * token number for Hydrogen — the official rate-limits page
 * (ai.google.dev/gemini-api/docs/rate-limits) says limits "can be viewed in
 * Google AI Studio" per project. The exact number is therefore UNVERIFIED.
 *
 * This guard is deliberately conservative and fail-closed:
 * - Every Gemini-costing request is charged BEFORE it runs, from an estimate.
 * - Input tokens are estimated as characters / 4 (the usual rough ratio for
 *   code and English text).
 * - Output tokens can never be known in advance, so a fixed output reserve
 *   is charged per model call. The reserve is never refunded, so the guard
 *   always over-counts rather than under-counts.
 * - If the estimate would take a user over their daily token budget (or the
 *   daily request cap), the request is refused with HTTP 429 and nothing is
 *   sent to Gemini.
 *
 * A full audit makes 3 parallel model calls (plus a 4th persona-detect call
 * when no personas were supplied), and the same code bundle is sent in full
 * to each call — so one full audit at the maximum 160k-char bundle costs
 * roughly 3 x (40k input + 2k prompt + 16k output reserve) = ~174k tokens
 * by this estimate. With the default 500k token/day budget that is about
 * 2 full-size audits a day, or more small ones (the 5-audit/day request cap
 * binds first for small audits).
 *
 * Limits are set by environment variables (see .env.example). If you
 * check the real daily limit in AI Studio
 * (aistudio.google.com/rate-limit) and it is higher, raise
 * QUOTA_TOKENS_PER_DAY; if it is lower, drop it. The per-user budget here
 * is a share of the project's daily allowance, not the allowance itself —
 * Google's own per-project limit is the final backstop, and on the free
 * tier going over it returns a 429 error, not a bill.
 *
 * The ledger is in-memory: it resets if the server restarts. That is safe
 * (fail-closed) for a single-instance Render free-tier server. A
 * Firestore-backed ledger is the upgrade path if the app ever runs on
 * more than one instance.
 */

export interface QuotaLimits {
  /** Max estimated tokens per user per day (UTC day). */
  tokensPerDay: number;
  /** Max Gemini-costing requests (audit / detect / follow-up) per user per day. */
  auditsPerDay: number;
  /** Max /api/fetch-url calls per user per day (no Gemini cost). */
  fetchesPerDay: number;
  /** Output tokens reserved per model call (charged up front, never refunded). */
  outputReservePerCall: number;
  /** Prompt/instruction overhead tokens assumed per model call. */
  promptOverheadPerCall: number;
}

export const DEFAULT_QUOTA_LIMITS: QuotaLimits = {
  // 2M estimated tokens/day: a full-size audit estimates ~175-240k, so
  // the 5-audits/day cap binds first. The old 500k default blocked the
  // owner mid-day after ~2 audits (2026-12-15) even though the server
  // key is a free OpenRouter model whose real cap is requests/day.
  tokensPerDay: 2_000_000,
  auditsPerDay: 5,
  fetchesPerDay: 50,
  outputReservePerCall: 16_000,
  promptOverheadPerCall: 2_000,
};

/** Rough token estimate for a chunk of text: ~4 characters per token. */
export function estimateTokensFromChars(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 4);
}

export function bundleChars(files: Array<{ content: string }>): number {
  return files.reduce((total, f) => total + (f.content?.length ?? 0), 0);
}

// The auditor clips the bundle to MAX_AUDIT_CONTEXT_CHARS (160k chars,
// src/utils/fileFilter.ts) before anything is sent to a model, so the
// estimate must cap at the same size. Estimating from the raw upload
// charged a 99-file package ~1.57M tokens for a ~174k-token audit and
// blocked the owner mid-day (2026-12-15).
export const MAX_ESTIMATED_BUNDLE_CHARS = 160_000;

export function estimatedBundleChars(files: Array<{ content: string }>): number {
  return Math.min(bundleChars(files), MAX_ESTIMATED_BUNDLE_CHARS);
}

/**
 * Estimated tokens for a full audit run. The bundle goes to 3 parallel
 * phase calls; a 4th persona-detect call runs when no personas were given.
 */
export function estimateAuditTokens(
  files: Array<{ content: string }>,
  hasPersonas: boolean,
  limits: QuotaLimits = DEFAULT_QUOTA_LIMITS
): number {
  const calls = hasPersonas ? 3 : 4;
  const perCall =
    estimateTokensFromChars(estimatedBundleChars(files)) +
    limits.promptOverheadPerCall +
    limits.outputReservePerCall;
  return calls * perCall;
}

/** Estimated tokens for one persona-detect call. */
export function estimateDetectTokens(
  files: Array<{ content: string }>,
  limits: QuotaLimits = DEFAULT_QUOTA_LIMITS
): number {
  return (
    estimateTokensFromChars(estimatedBundleChars(files)) +
    limits.promptOverheadPerCall +
    limits.outputReservePerCall
  );
}

/** Estimated tokens for one follow-up Q&A call. */
export function estimateFollowupTokens(
  files: Array<{ content: string }>,
  questionChars: number,
  historyChars: number,
  limits: QuotaLimits = DEFAULT_QUOTA_LIMITS
): number {
  return (
    estimateTokensFromChars(estimatedBundleChars(files) + questionChars + historyChars) +
    limits.promptOverheadPerCall +
    limits.outputReservePerCall
  );
}

interface DayUsage {
  day: string;
  tokensUsed: number;
  auditsUsed: number;
  fetchesUsed: number;
}

export interface ReserveResult {
  allowed: boolean;
  reason?: string;
  remainingTokens: number;
  remainingAudits: number;
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export class DailyQuota {
  private readonly limits: QuotaLimits;
  private readonly usage = new Map<string, DayUsage>();

  constructor(limits: QuotaLimits = DEFAULT_QUOTA_LIMITS) {
    this.limits = limits;
  }

  getLimits(): QuotaLimits {
    return this.limits;
  }

  private entryFor(uid: string): DayUsage {
    const day = utcDay();
    const existing = this.usage.get(uid);
    if (existing && existing.day === day) return existing;
    const fresh: DayUsage = { day, tokensUsed: 0, auditsUsed: 0, fetchesUsed: 0 };
    this.usage.set(uid, fresh);
    return fresh;
  }

  /**
   * Try to reserve `tokens` for one Gemini-costing request. Returns
   * allowed:false (and reserves nothing) when the daily token budget or
   * the daily request cap would be exceeded.
   */
  tryReserveAudit(uid: string, tokens: number): ReserveResult {
    const entry = this.entryFor(uid);
    const remainingTokens = this.limits.tokensPerDay - entry.tokensUsed;
    const remainingAudits = this.limits.auditsPerDay - entry.auditsUsed;
    if (entry.auditsUsed >= this.limits.auditsPerDay) {
      return {
        allowed: false,
        reason: `Daily audit limit reached (${this.limits.auditsPerDay} Gemini requests per day). Try again tomorrow.`,
        remainingTokens,
        remainingAudits: 0,
      };
    }
    if (entry.tokensUsed + tokens > this.limits.tokensPerDay) {
      return {
        allowed: false,
        reason: `Daily token budget reached (${this.limits.tokensPerDay.toLocaleString()} estimated tokens per day). This request would need about ${tokens.toLocaleString()} tokens and only ${remainingTokens.toLocaleString()} are left today. Try a smaller codebase or try again tomorrow.`,
        remainingTokens,
        remainingAudits,
      };
    }
    entry.tokensUsed += tokens;
    entry.auditsUsed += 1;
    return {
      allowed: true,
      remainingTokens: this.limits.tokensPerDay - entry.tokensUsed,
      remainingAudits: this.limits.auditsPerDay - entry.auditsUsed,
    };
  }

  /**
   * Give back a reservation whose model call failed (provider busy,
   * timeout, bad response). Failed calls must not eat the day's budget —
   * free-model 429s otherwise burn credits for no report (2026-12-15).
   */
  refundAudit(uid: string, tokens: number): void {
    const entry = this.entryFor(uid);
    entry.tokensUsed = Math.max(0, entry.tokensUsed - tokens);
    entry.auditsUsed = Math.max(0, entry.auditsUsed - 1);
  }

  /**
   * Try to reserve one request that costs no LLM tokens (rule-based audit).
   * Counts against the daily request cap only — tokens stay untouched.
   */
  tryReserveRequest(uid: string): ReserveResult {
    const entry = this.entryFor(uid);
    if (entry.auditsUsed >= this.limits.auditsPerDay) {
      return {
        allowed: false,
        reason: `Daily audit limit reached (${this.limits.auditsPerDay} requests per day). Try again tomorrow.`,
        remainingTokens: this.limits.tokensPerDay - entry.tokensUsed,
        remainingAudits: 0,
      };
    }
    entry.auditsUsed += 1;
    return {
      allowed: true,
      remainingTokens: this.limits.tokensPerDay - entry.tokensUsed,
      remainingAudits: this.limits.auditsPerDay - entry.auditsUsed,
    };
  }

  /** Try to reserve one no-Gemini-cost fetch-url call (count cap only). */
  tryReserveFetch(uid: string): ReserveResult {
    const entry = this.entryFor(uid);
    const remainingTokens = this.limits.tokensPerDay - entry.tokensUsed;
    if (entry.fetchesUsed >= this.limits.fetchesPerDay) {
      return {
        allowed: false,
        reason: `Daily URL-fetch limit reached (${this.limits.fetchesPerDay} per day). Try again tomorrow.`,
        remainingTokens,
        remainingAudits: this.limits.auditsPerDay - entry.auditsUsed,
      };
    }
    entry.fetchesUsed += 1;
    return {
      allowed: true,
      remainingTokens,
      remainingAudits: this.limits.auditsPerDay - entry.auditsUsed,
    };
  }
}
