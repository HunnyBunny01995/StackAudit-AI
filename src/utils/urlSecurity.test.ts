import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateOrReservedIp, parseGitHubRepoUrl, validatePublicHttpUrl } from './urlSecurity';

test('blocks loopback, private, and cloud metadata IPs', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.4.12'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('140.82.114.4'), false);
});

test('validatePublicHttpUrl rejects local/internal hosts and non-http schemes', () => {
  assert.throws(() => validatePublicHttpUrl('http://localhost:3000'));
  assert.throws(() => validatePublicHttpUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(() => validatePublicHttpUrl('file:///etc/passwd'));
  assert.throws(() => validatePublicHttpUrl('https://user:pass@example.com'));
  const valid = validatePublicHttpUrl('https://github.com/vercel/next.js');
  assert.equal(valid.hostname, 'github.com');
});

test('parseGitHubRepoUrl extracts owner, repo, and optional branch', () => {
  assert.deepEqual(parseGitHubRepoUrl('https://github.com/facebook/react'), {
    owner: 'facebook',
    repo: 'react',
    branch: undefined,
  });
  assert.deepEqual(parseGitHubRepoUrl('https://github.com/expressjs/express/tree/master'), {
    owner: 'expressjs',
    repo: 'express',
    branch: 'master',
  });
  assert.equal(parseGitHubRepoUrl('https://example.com/foo/bar'), null);
});
