import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRulebookSaveTarget } from './rulebookSave';
import type { TeamRulebook } from '../types/audit';

function rulebook(overrides: Partial<TeamRulebook>): TeamRulebook {
  return {
    id: 'rb-1',
    name: 'HIPAA Pack',
    description: '',
    enabledPresetIds: [],
    customRules: [],
    personas: [],
    ...overrides,
  };
}

test('saving under an existing name updates that rulebook instead of duplicating', () => {
  const saved = [rulebook({ id: 'rb-1', name: 'HIPAA Pack' })];
  assert.deepEqual(resolveRulebookSaveTarget(saved, 'HIPAA Pack', null), {
    id: 'rb-1',
    isUpdate: true,
  });
  // Case and stray spaces do not make it a different rulebook.
  assert.deepEqual(resolveRulebookSaveTarget(saved, '  hipaa pack ', null), {
    id: 'rb-1',
    isUpdate: true,
  });
});

test('saving under a new name creates a new rulebook', () => {
  const saved = [rulebook({ id: 'rb-1', name: 'HIPAA Pack' })];
  assert.deepEqual(resolveRulebookSaveTarget(saved, 'Coin Shop Pack', 'rb-1'), {
    isUpdate: false,
  });
  assert.deepEqual(resolveRulebookSaveTarget([], 'Anything', null), { isUpdate: false });
  assert.deepEqual(resolveRulebookSaveTarget(saved, '   ', null), { isUpdate: false });
});

test('built-in starter packs are never update targets', () => {
  const saved = [rulebook({ id: 'builtin-1', name: 'Starter', isBuiltIn: true })];
  assert.deepEqual(resolveRulebookSaveTarget(saved, 'Starter', 'builtin-1'), {
    isUpdate: false,
  });
});

test('with older same-name duplicates, the loaded one is updated', () => {
  const saved = [
    rulebook({ id: 'rb-old', name: 'Pack' }),
    rulebook({ id: 'rb-loaded', name: 'Pack' }),
  ];
  assert.deepEqual(resolveRulebookSaveTarget(saved, 'Pack', 'rb-loaded'), {
    id: 'rb-loaded',
    isUpdate: true,
  });
});
