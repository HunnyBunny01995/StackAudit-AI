/**
 * Tiny in-memory per-key sliding-window rate limiter (burst protection).
 *
 * This is the per-minute/per-second guard the daily quota does NOT provide:
 * the quota caps a user per day, but nothing stopped one user firing all
 * 5 audits in a few seconds. These limits sit in front of the expensive
 * endpoints and return HTTP 429 when a key bursts.
 *
 * In-memory by design, same as the quota ledger: a restart clears the
 * windows, which is safe (fail-open on restart, fail-closed on quota).
 * Keys are per-uid for authenticated routes, falling back to per-IP.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds to wait before retrying, when not allowed. */
  retryAfterSeconds: number;
}

interface Window {
  timestamps: number[];
}

export class SlidingWindowLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  tryAcquire(key: string, now = Date.now()): RateLimitResult {
    const cutoff = now - this.windowMs;
    let win = this.windows.get(key);
    if (!win) {
      win = { timestamps: [] };
      this.windows.set(key, win);
    }
    win.timestamps = win.timestamps.filter((t) => t > cutoff);
    if (win.timestamps.length >= this.maxRequests) {
      const oldest = win.timestamps[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    win.timestamps.push(now);
    // Prune idle windows so the map does not grow forever.
    if (this.windows.size > 10_000) {
      for (const [k, w] of this.windows) {
        if (w.timestamps.length === 0 || w.timestamps[w.timestamps.length - 1] <= cutoff) {
          this.windows.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/** Burst limits per endpoint (per user, per minute). */
export const auditLimiter = new SlidingWindowLimiter(5, 60_000);
export const fetchLimiter = new SlidingWindowLimiter(10, 60_000);
export const globalLimiter = new SlidingWindowLimiter(60, 60_000);
