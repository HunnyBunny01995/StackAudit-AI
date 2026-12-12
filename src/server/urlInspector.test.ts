import test from 'node:test';
import assert from 'node:assert/strict';
import { gitHubApiHeaders, inspectUrlOrRepo, isWakeUpShell } from './urlInspector';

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

const RENDER_SHELL =
  '<html><head><title>Application loading</title></head><body>Application loading...</body></html>';
const REAL_PAGE =
  '<html><head><title>Coin Quest</title></head><body><h1>Coin Quest</h1></body></html>';

/** Mocked live site that answers with the given responses in order. */
function mockLiveSiteFetch(responses: Array<() => Response>): { calls: string[] } {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  let index = 0;
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    const make = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return make();
  }) as typeof fetch;
  (globalThis as unknown as { __restoreFetch: () => void }).__restoreFetch = () => {
    globalThis.fetch = originalFetch;
  };
  return { calls };
}

test('isWakeUpShell detects asleep-host shells and leaves real pages alone', () => {
  assert.equal(isWakeUpShell(503, RENDER_SHELL), true);
  assert.equal(isWakeUpShell(502, '<html>Bad Gateway</html>'), true);
  assert.equal(isWakeUpShell(200, RENDER_SHELL), true);
  assert.equal(isWakeUpShell(200, REAL_PAGE), false);
  assert.equal(isWakeUpShell(404, '<html><title>Not Found</title></html>'), false);
  // A big real page that merely mentions waking up is not a shell.
  assert.equal(isWakeUpShell(200, REAL_PAGE + 'x'.repeat(70_000) + 'waking up'), false);
});

test('live-site audit waits out a sleeping site and grades the real page', async () => {
  const { calls } = mockLiveSiteFetch([
    () => new Response(RENDER_SHELL, { status: 503, headers: { 'Content-Type': 'text/html' } }),
    () => new Response(RENDER_SHELL, { status: 503, headers: { 'Content-Type': 'text/html' } }),
    () => new Response(REAL_PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }),
  ]);
  const sleeps: number[] = [];
  try {
    const result = await inspectUrlOrRepo('https://example.com/', {
      wakeRetry: {
        maxWaitMs: 70_000,
        intervalMs: 5_000,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    });
    assert.equal(calls.length, 3);
    assert.deepEqual(sleeps, [5_000, 5_000]);
    assert.equal(result.metadata.statusCode, 200);
    assert.equal(result.metadata.title, 'Coin Quest');
    const htmlFile = result.files.find((f) => f.path.endsWith('index.html'));
    assert.match(htmlFile?.content ?? '', /Coin Quest/);
    assert.doesNotMatch(htmlFile?.content ?? '', /Application loading/);
    assert.match((result.metadata.notes ?? []).join(' '), /Site was asleep; waited 10s/);
  } finally {
    restoreFetch();
  }
});

test('live-site audit gives up with a clear error instead of grading the shell', async () => {
  const { calls } = mockLiveSiteFetch([
    () => new Response(RENDER_SHELL, { status: 503, headers: { 'Content-Type': 'text/html' } }),
  ]);
  try {
    await assert.rejects(
      inspectUrlOrRepo('https://example.com/', {
        wakeRetry: { maxWaitMs: 10_000, intervalMs: 5_000, sleep: async () => {} },
      }),
      /appears to be asleep or still waking up.*not graded/
    );
    // Initial try plus retries inside the wait budget, then it stops.
    assert.equal(calls.length, 3);
  } finally {
    restoreFetch();
  }
});
