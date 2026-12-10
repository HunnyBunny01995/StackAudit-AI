import test from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindowLimiter } from './rateLimit';

test('rate limiter allows up to the max, then refuses', () => {
  const limiter = new SlidingWindowLimiter(3, 60_000);
  const now = 1_700_000_000_000;
  assert.equal(limiter.tryAcquire('u1', now).allowed, true);
  assert.equal(limiter.tryAcquire('u1', now + 1_000).allowed, true);
  assert.equal(limiter.tryAcquire('u1', now + 2_000).allowed, true);
  const refused = limiter.tryAcquire('u1', now + 3_000);
  assert.equal(refused.allowed, false);
  assert.ok(refused.retryAfterSeconds > 0);
});

test('rate limiter is per-key and the window slides', () => {
  const limiter = new SlidingWindowLimiter(2, 60_000);
  const now = 1_700_000_000_000;
  assert.equal(limiter.tryAcquire('u1', now).allowed, true);
  assert.equal(limiter.tryAcquire('u1', now + 1_000).allowed, true);
  assert.equal(limiter.tryAcquire('u1', now + 2_000).allowed, false);
  // A different key is unaffected.
  assert.equal(limiter.tryAcquire('u2', now + 2_000).allowed, true);
  // After the window slides past the first hit, u1 is allowed again.
  assert.equal(limiter.tryAcquire('u1', now + 61_000).allowed, true);
});
