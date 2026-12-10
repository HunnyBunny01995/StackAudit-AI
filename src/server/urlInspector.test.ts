import test from 'node:test';
import assert from 'node:assert/strict';
import { gitHubApiHeaders, inspectUrlOrRepo } from './urlInspector';

function withGitHubToken(token: string | undefined, fn: () => void | Promise<void>): Promise<void> {
  const previous = process.env.GITHUB_TOKEN;
  if (token === undefined) {
    delete process.env.GITHUB_TOKEN;
  } else {
    process.env.GITHUB_TOKEN = token;
  }
  const result = fn();
  const done = async (): Promise<void> => {
    if (previous === undefined) {
      delete process.env.GITHUB_TOKEN;
    } else {
      process.env.GITHUB_TOKEN = previous;
    }
  };
  return Promise.resolve(result).then(done, async (err) => {
    await done();
    throw err;
  });
}

test('gitHubApiHeaders sends no Authorization header without a token', async () => {
  await withGitHubToken(undefined, () => {
    const headers = gitHubApiHeaders();
    assert.equal(headers.Accept, 'application/vnd.github+json');
    assert.equal(headers.Authorization, undefined);
    assert.equal('Authorization' in headers, false);
  });
});

test('gitHubApiHeaders sends Bearer token when GITHUB_TOKEN is set', async () => {
  await withGitHubToken('test-token', () => {
    const headers = gitHubApiHeaders();
    assert.equal(headers.Accept, 'application/vnd.github+json');
    assert.equal(headers.Authorization, 'Bearer test-token');
  });
});

test('gitHubApiHeaders ignores a blank token', async () => {
  await withGitHubToken('   ', () => {
    assert.equal('Authorization' in gitHubApiHeaders(), false);
  });
});

/** Mocked GitHub API + raw file server for inspectUrlOrRepo. */
function mockGitHubFetch(calls: Array<{ url: string; init: RequestInit }>): void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const urlString = String(url);
    if (urlString.startsWith('https://api.github.com/repos/') && urlString.includes('/git/trees/')) {
      return new Response(
        JSON.stringify({ tree: [{ path: 'src/index.ts', type: 'blob', size: 10 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlString.startsWith('https://api.github.com/repos/')) {
      return new Response(
        JSON.stringify({ default_branch: 'main', language: 'TypeScript' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlString.startsWith('https://raw.githubusercontent.com/')) {
      return new Response('export const x = 1;\n', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  // Restore is handled by the caller via (globalThis as any).__restoreFetch
  (globalThis as unknown as { __restoreFetch: () => void }).__restoreFetch = () => {
    globalThis.fetch = originalFetch;
  };
}

function restoreFetch(): void {
  const restore = (globalThis as unknown as { __restoreFetch?: () => void }).__restoreFetch;
  if (restore) restore();
}

test('GitHub repo fetch sends Authorization to api.github.com when token is set', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  mockGitHubFetch(calls);
  try {
    await withGitHubToken('test-token', async () => {
      const result = await inspectUrlOrRepo('https://github.com/HunnyBunny01995/StackAudit-AI');
      assert.equal(result.projectName, 'HunnyBunny01995/StackAudit-AI');
      assert.equal(result.files.length, 1);
      assert.equal(result.files[0].path, 'src/index.ts');
    });
    const apiCalls = calls.filter((c) => c.url.startsWith('https://api.github.com/'));
    assert.equal(apiCalls.length, 2);
    for (const call of apiCalls) {
      assert.equal(
        (call.init.headers as Record<string, string>).Authorization,
        'Bearer test-token'
      );
    }
    // Raw file downloads never carry the token.
    const rawCalls = calls.filter((c) => c.url.startsWith('https://raw.githubusercontent.com/'));
    assert.equal(rawCalls.length, 1);
    assert.equal(
      (rawCalls[0].init.headers as Record<string, string>).Authorization,
      undefined
    );
  } finally {
    restoreFetch();
  }
});

test('GitHub repo fetch sends no Authorization header without a token', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  mockGitHubFetch(calls);
  try {
    await withGitHubToken(undefined, async () => {
      const result = await inspectUrlOrRepo('https://github.com/HunnyBunny01995/StackAudit-AI');
      assert.equal(result.files.length, 1);
    });
    for (const call of calls) {
      assert.equal(
        (call.init.headers as Record<string, string>).Authorization,
        undefined
      );
    }
  } finally {
    restoreFetch();
  }
});
