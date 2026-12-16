import test from 'node:test';
import assert from 'node:assert/strict';
import { DailyQuota, estimateAuditTokens, estimateTokensFromChars } from './quota';

test('estimateTokensFromChars uses chars/4', () => {
  assert.equal(estimateTokensFromChars(4000), 1000);
  assert.equal(estimateTokensFromChars(100), 25);
});

test('estimateAuditTokens counts 3 phase calls plus persona detect', () => {
  const files = [{ path: 'a.ts', content: 'x'.repeat(40_000), size: 40_000, language: 'ts' }];
  const withDetect = estimateAuditTokens(files, false);
  const withoutDetect = estimateAuditTokens(files, true);
  // 3 calls × (10k bundle tokens + 2k overhead + 16k reserve) = 84k; +1 detect call ≈ 28k
  assert.equal(withoutDetect, 84_000);
  assert.equal(withDetect, 112_000);
});

test('quota allows within limits and denies over them', () => {
  const quota = new DailyQuota({
    tokensPerDay: 10_000,
    auditsPerDay: 2,
    fetchesPerDay: 1,
    outputReservePerCall: 16_000,
    promptOverheadPerCall: 2_000,
  });
  const ok = quota.tryReserveAudit('user-1', 9_000);
  assert.equal(ok.allowed, true);
  // Second audit of 9k tokens exceeds the 10k daily token budget.
  const denied = quota.tryReserveAudit('user-1', 9_000);
  assert.equal(denied.allowed, false);
  assert.match(denied.reason ?? '', /[Dd]aily token budget/);
  // A different user is unaffected.
  const other = quota.tryReserveAudit('user-2', 9_000);
  assert.equal(other.allowed, true);
});

test('audit count limit is enforced even when tokens remain', () => {
  const quota = new DailyQuota({
    tokensPerDay: 1_000_000,
    auditsPerDay: 1,
    fetchesPerDay: 10,
    outputReservePerCall: 16_000,
    promptOverheadPerCall: 2_000,
  });
  assert.equal(quota.tryReserveAudit('user-1', 100).allowed, true);
  const denied = quota.tryReserveAudit('user-1', 100);
  assert.equal(denied.allowed, false);
  assert.match(denied.reason ?? '', /audit limit/);
});

test('fetch limit is enforced per user', () => {
  const quota = new DailyQuota({
    tokensPerDay: 1_000_000,
    auditsPerDay: 5,
    fetchesPerDay: 1,
    outputReservePerCall: 16_000,
    promptOverheadPerCall: 2_000,
  });
  assert.equal(quota.tryReserveFetch('user-1').allowed, true);
  const denied = quota.tryReserveFetch('user-1');
  assert.equal(denied.allowed, false);
  assert.match(denied.reason ?? '', /fetch limit/);
});

test('rule-based audits are count-only and do not spend tokens', () => {
  const quota = new DailyQuota({
    tokensPerDay: 10,
    auditsPerDay: 5,
    fetchesPerDay: 10,
    outputReservePerCall: 16_000,
    promptOverheadPerCall: 2_000,
  });
  // Token budget is only 10, but a request-only reservation still passes.
  assert.equal(quota.tryReserveRequest('user-1').allowed, true);
  assert.equal(quota.tryReserveRequest('user-1').allowed, true);
  // And an LLM audit of real tokens is still blocked by the tiny budget.
  assert.equal(quota.tryReserveAudit('user-1', 1_000).allowed, false);
});

test('estimate caps at the clipped audit bundle, not the raw upload', () => {
  // 99-file package, ~2M chars raw: auditor clips to 160k chars before
  // any model call, so estimate = 3 x (40k + 2k + 16k) = 174k, not ~1.57M.
  const files = Array.from({ length: 99 }, (_, i) => ({
    path: `f${i}.ts`,
    content: 'x'.repeat(20_000),
    size: 20_000,
    language: 'ts',
  }));
  assert.equal(estimateAuditTokens(files, true), 174_000);
});

test('refundAudit gives back tokens and the audit slot', () => {
  const quota = new DailyQuota({
    tokensPerDay: 100_000,
    auditsPerDay: 1,
    fetchesPerDay: 10,
    outputReservePerCall: 16_000,
    promptOverheadPerCall: 2_000,
  });
  assert.equal(quota.tryReserveAudit('user-1', 90_000).allowed, true);
  assert.equal(quota.tryReserveAudit('user-1', 1_000).allowed, false);
  quota.refundAudit('user-1', 90_000);
  assert.equal(quota.tryReserveAudit('user-1', 90_000).allowed, true);
});
