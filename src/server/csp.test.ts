import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Regression guard: Firebase Auth loads its sign-in popup machinery from
// apis.google.com. When script-src was 'self' only, every sign-in tap
// failed with auth/internal-error and signed-out visitors were locked
// out (found 2026-12-14, same bug as Coin Quest). Pin the allowance so
// a future CSP tightening cannot silently break sign-in again.
test('CSP script-src allows apis.google.com for Firebase sign-in', () => {
  const serverPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../server.ts'
  );
  const source = readFileSync(serverPath, 'utf8');
  assert.match(source, /"script-src 'self' https:\/\/apis\.google\.com"/);
});

test('CSP connect-src enumerates Firebase endpoints, no googleapis wildcard', () => {
  const serverPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../server.ts'
  );
  const source = readFileSync(serverPath, 'utf8');
  assert.doesNotMatch(source, /\*\.googleapis\.com/);
  for (const host of [
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'firestore.googleapis.com',
  ]) {
    assert.match(source, new RegExp(host.replace(/\./g, '\\.')));
  }
});
