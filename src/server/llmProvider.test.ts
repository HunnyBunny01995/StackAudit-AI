import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiCompatibleProvider, googleSchemaToJsonSchema } from './llmProvider';

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    score: { type: 'NUMBER' },
  },
  required: ['title'],
} as const;

test('googleSchemaToJsonSchema converts Google-style schemas', () => {
  const out = googleSchemaToJsonSchema(SCHEMA as never);
  assert.deepEqual(out, {
    type: 'object',
    properties: { title: { type: 'string' }, score: { type: 'number' } },
    required: ['title'],
  });
});

test('OpenAiCompatibleProvider parses a JSON response and sends a key header', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ title: 'ok', score: 7 }) } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
  try {
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'fake-key-for-test-only',
      model: 'test-model',
      displayName: 'test',
    });
    const result = await provider.generateJson({
      systemPrompt: 'You are a tester.',
      userPrompt: 'Return a title.',
      schema: SCHEMA as never,
    });
    assert.equal(result, JSON.stringify({ title: 'ok', score: 7 }));
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/chat\/completions$/);
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer fake-key-for-test-only');
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(body.model, 'test-model');
    assert.equal(body.response_format.type, 'json_schema');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenAiCompatibleProvider surfaces a 401 as a clear key error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })) as typeof fetch;
  try {
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'fake-key-for-test-only',
      model: 'test-model',
      displayName: 'test',
    });
    await assert.rejects(
      () =>
        provider.generateJson({ systemPrompt: 's', userPrompt: 'u', schema: SCHEMA as never }),
      /rejected the API key \(401\/403\)/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenAiCompatibleProvider surfaces a 429 as a rate-limit error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429 })) as typeof fetch;
  try {
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'fake-key-for-test-only',
      model: 'test-model',
      displayName: 'test',
    });
    await assert.rejects(
      () =>
        provider.generateJson({ systemPrompt: 's', userPrompt: 'u', schema: SCHEMA as never }),
      /rate limit was hit \(429\)/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenAiCompatibleProvider reads array-part content', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [
          { message: { content: [{ type: 'text', text: '{"title":' }, { type: 'text', text: '"ok"}' }] } },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;
  try {
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'test' + '-key',
      model: 'test-model',
      displayName: 'test',
    });
    const result = await provider.generateJson({
      systemPrompt: 's',
      userPrompt: 'u',
      schema: SCHEMA as never,
    });
    assert.equal(result, '{"title":"ok"}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
