import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson } from './jsonRepair';

test('parses clean JSON', () => {
  assert.deepEqual(parseModelJson('{"a":1}'), { a: 1 });
});

test('parses fenced JSON', () => {
  assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
});

test('parses JSON with prose around it', () => {
  assert.deepEqual(
    parseModelJson('Here is the audit:\n{"a":1}\nHope that helps!'),
    { a: 1 }
  );
});

test('repairs trailing commas', () => {
  assert.deepEqual(parseModelJson('{"a":[1,2,],"b":2,}'), { a: [1, 2], b: 2 });
});

test('repairs raw newlines inside strings', () => {
  assert.deepEqual(parseModelJson('{"a":"line one\nline two"}'), {
    a: 'line one\nline two',
  });
});

test('repairs truncated output', () => {
  assert.deepEqual(
    parseModelJson('{"summary":"ok","issues":[{"title":"x","severity":"high"'),
    { summary: 'ok', issues: [{ title: 'x', severity: 'high' }] }
  );
});

test('repairs truncation mid-string', () => {
  assert.deepEqual(parseModelJson('{"summary":"half a sent'), {
    summary: 'half a sent',
  });
});

test('returns null for unusable output', () => {
  assert.equal(parseModelJson('no json here'), null);
  assert.equal(parseModelJson(''), null);
  assert.equal(parseModelJson('[1,2,3]'), null);
});
