import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFileTree,
  detectLanguageFromPath,
  isLikelyBinaryContent,
  selectFilesForAuditBudget,
  shouldExcludeFilePath,
  stripSingleRootDirectory,
} from './fileFilter';
import type { AuditedFile } from '../types/audit';

test('excludes node_modules, .git, dist, lockfiles, and binary assets', () => {
  assert.equal(shouldExcludeFilePath('node_modules/react/index.js'), true);
  assert.equal(shouldExcludeFilePath('my-app/.git/HEAD'), true);
  assert.equal(shouldExcludeFilePath('my-app/dist/bundle.js'), true);
  assert.equal(shouldExcludeFilePath('my-app/package-lock.json'), true);
  assert.equal(shouldExcludeFilePath('my-app/assets/logo.png'), true);
  assert.equal(shouldExcludeFilePath('my-app/public/app.min.js'), true);
  assert.equal(shouldExcludeFilePath('my-app/src/App.tsx'), false);
  assert.equal(shouldExcludeFilePath('my-app/server.ts'), false);
});

test('detects binary content safely', () => {
  assert.equal(isLikelyBinaryContent('export const x = 1;\n'), false);
  assert.equal(isLikelyBinaryContent('hello\x00world'), true);
});

test('strips single root folder wrapper from ZIP exports', () => {
  assert.equal(stripSingleRootDirectory(['repo-main/package.json', 'repo-main/src/App.tsx']), true);
  assert.equal(stripSingleRootDirectory(['package.json', 'src/App.tsx']), false);
});

test('builds sorted nested folder-first file tree', () => {
  const files: AuditedFile[] = [
    { path: 'src/App.tsx', content: 'x', size: 10, language: 'tsx' },
    { path: 'package.json', content: '{}', size: 2, language: 'json' },
    { path: 'src/utils/auth.ts', content: 'y', size: 5, language: 'typescript' },
  ];
  const tree = buildFileTree(files);
  assert.equal(tree[0].name, 'src');
  assert.equal(tree[0].type, 'folder');
  assert.equal(tree[1].name, 'package.json');
  assert.equal(tree[0].children?.[0].name, 'utils');
  assert.equal(tree[0].children?.[1].name, 'App.tsx');
});

test('detectLanguageFromPath identifies common stack files', () => {
  assert.equal(detectLanguageFromPath('src/App.tsx'), 'tsx');
  assert.equal(detectLanguageFromPath('db/schema.sql'), 'sql');
  assert.equal(detectLanguageFromPath('firestore.rules'), 'firestore');
});

test('selectFilesForAuditBudget prioritizes schema and server routes', () => {
  const files: AuditedFile[] = [
    { path: 'README.md', content: 'a'.repeat(500), size: 500, language: 'markdown' },
    { path: 'package.json', content: '{}', size: 2, language: 'json' },
    { path: 'src/db/schema.sql', content: 'CREATE TABLE t (id INT);', size: 24, language: 'sql' },
  ];
  const { selected } = selectFilesForAuditBudget(files, 100, 2);
  assert.equal(selected.length, 2);
  assert.equal(selected[0].path, 'package.json');
  assert.equal(selected[1].path, 'src/db/schema.sql');
});
