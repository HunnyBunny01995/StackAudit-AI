import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCodingAssistantPrompt, generateUnifiedPatchBundle } from './patchExport';
import type { AuditReport } from '../types/audit';

const SAMPLE: AuditReport = {
  id: 'r1',
  projectName: 'CoinVault',
  sourceType: 'paste',
  auditedAt: '2026-12-09T10:00:00Z',
  summary: 'Summary',
  detectedDomain: 'Numismatics',
  overallHealthScore: 54,
  securityScore: 34,
  userReadinessScore: 68,
  categoryScores: {
    security: 34,
    architecture: 58,
    databaseAndPerf: 52,
    complianceAndQa: 48,
    domainUx: 68,
  },
  technicalIssues: [
    {
      id: 'i1',
      title: 'Hardcoded Secret',
      severity: 'High',
      role: 'Application Security Engineer',
      filePath: 'server.ts',
      lineRange: 'L8',
      riskExplanation: 'Exposed secret.',
      recommendation: 'Use process.env.',
      currentCodeSnippet: "const TOKEN = 'abc';",
      fixedCodeSnippet: 'const TOKEN = process.env.TOKEN;',
    },
  ],
  criteriaScorecard: [
    {
      id: 'c1',
      criterionName: 'OWASP Top 10 Security',
      source: 'preset',
      grade: 'FAIL',
      evidence: 'Hardcoded token',
      fileReferences: ['server.ts'],
      remediation: 'Move to process.env',
    },
  ],
  personaReviews: [],
  filesAuditedCount: 1,
  filteredOutCount: 0,
};

test('generateUnifiedPatchBundle outputs valid git diff headers and hunks', () => {
  const patch = generateUnifiedPatchBundle(SAMPLE);
  assert.match(patch, /diff --git a\/server\.ts b\/server\.ts/);
  assert.match(patch, /--- a\/server\.ts/);
  assert.match(patch, /\+\+\+ b\/server\.ts/);
  assert.match(patch, /-const TOKEN = 'abc';/);
  assert.match(patch, /\+const TOKEN = process\.env\.TOKEN;/);
});

test('generateCodingAssistantPrompt includes failed criteria and prioritized fixes', () => {
  const prompt = generateCodingAssistantPrompt(SAMPLE);
  assert.match(prompt, /\[FAIL\] OWASP Top 10 Security/);
  assert.match(prompt, /\[High\] Hardcoded Secret in `server\.ts:L8`/);
  assert.match(prompt, /const TOKEN = process\.env\.TOKEN;/);
});

/** Structural check: every hunk header's counts match its +/- lines. */
function assertValidPatchStructure(patch: string): void {
  const lines = patch.split('\n');
  let i = 0;
  let sawDiff = false;
  while (i < lines.length) {
    if (lines[i].startsWith('diff --git ')) {
      sawDiff = true;
      i += 1;
      if (lines[i].startsWith('new file mode ')) i += 1;
      assert.match(lines[i], /^--- (a\/|\/dev\/null)/, `bad --- line: ${lines[i]}`);
      i += 1;
      assert.match(lines[i], /^\+\+\+ b\//, `bad +++ line: ${lines[i]}`);
      i += 1;
      let hunks = 0;
      while (i < lines.length && lines[i].startsWith('@@ ')) {
        hunks += 1;
        const header = lines[i].match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/);
        assert.ok(header, `bad hunk header: ${lines[i]}`);
        const oldCount = Number(header[2]);
        const newCount = Number(header[4]);
        i += 1;
        let removed = 0;
        let added = 0;
        while (
          i < lines.length &&
          (lines[i].startsWith('-') || lines[i].startsWith('+') || lines[i].startsWith(' '))
        ) {
          if (lines[i].startsWith('-')) removed += 1;
          else if (lines[i].startsWith('+')) added += 1;
          else {
            removed += 1;
            added += 1;
          }
          i += 1;
        }
        assert.equal(removed, oldCount, 'removed lines must match hunk old count');
        assert.equal(added, newCount, 'added lines must match hunk new count');
      }
      assert.ok(hunks >= 1, 'each file patch needs at least one hunk');
    } else {
      i += 1;
    }
  }
  assert.ok(sawDiff, 'patch must contain at least one diff');
}

function issue(overrides: Partial<AuditReport['technicalIssues'][number]>) {
  return {
    id: 'x',
    title: 'Fix',
    severity: 'High' as const,
    role: 'Application Security Engineer' as const,
    filePath: 'src/app.ts',
    riskExplanation: 'risk',
    recommendation: 'fix it',
    ...overrides,
  };
}

test('patch hunks anchor at reported line numbers and sort within a file', () => {
  const report: AuditReport = {
    ...SAMPLE,
    technicalIssues: [
      issue({
        id: 'b',
        title: 'Second fix',
        lineRange: 'line 20',
        currentCodeSnippet: 'oldB1\noldB2',
        fixedCodeSnippet: 'newB',
      }),
      issue({
        id: 'a',
        title: 'First fix',
        lineRange: 'L8-L9',
        currentCodeSnippet: 'oldA',
        fixedCodeSnippet: 'newA1\nnewA2\nnewA3',
      }),
    ],
  };
  const patch = generateUnifiedPatchBundle(report);
  assertValidPatchStructure(patch);
  // First hunk at line 8 (+2 net lines), second anchored at original
  // line 20, which is line 22 in the new file.
  assert.match(patch, /@@ -8,1 \+8,3 @@/);
  assert.match(patch, /@@ -20,2 \+22,1 @@/);
  assert.ok(patch.indexOf('First fix') < patch.indexOf('Second fix'));
});

test('patch drops duplicate and overlapping fixes instead of emitting broken hunks', () => {
  const report: AuditReport = {
    ...SAMPLE,
    technicalIssues: [
      issue({ id: 'a', lineRange: 'line 5', currentCodeSnippet: 'x\ny', fixedCodeSnippet: 'z' }),
      issue({ id: 'dup', lineRange: 'line 5', currentCodeSnippet: 'x\ny', fixedCodeSnippet: 'z' }),
      issue({ id: 'overlap', lineRange: 'line 6', currentCodeSnippet: 'y', fixedCodeSnippet: 'w' }),
    ],
  };
  const patch = generateUnifiedPatchBundle(report);
  assertValidPatchStructure(patch);
  assert.match(patch, /# Fixes Included: 1/);
  assert.match(patch, /# Fixes Skipped: 2/);
  assert.equal(patch.match(/^@@ /gm)?.length, 1);
});

test('patch creates a proper new-file diff when there is no before snippet', () => {
  const report: AuditReport = {
    ...SAMPLE,
    technicalIssues: [
      issue({
        id: 'new',
        filePath: 'src/headers.ts',
        currentCodeSnippet: undefined,
        fixedCodeSnippet: 'export const a = 1;\nexport const b = 2;',
      }),
    ],
  };
  const patch = generateUnifiedPatchBundle(report);
  assertValidPatchStructure(patch);
  assert.match(patch, /diff --git a\/src\/headers\.ts b\/src\/headers\.ts/);
  assert.match(patch, /new file mode 100644/);
  assert.match(patch, /--- \/dev\/null/);
  assert.match(patch, /@@ -0,0 \+1,2 @@/);
});

test('patch never invents a file for path-less issues', () => {
  const report: AuditReport = {
    ...SAMPLE,
    technicalIssues: [
      issue({ id: 'g', filePath: 'General', title: 'General advice', fixedCodeSnippet: 'do thing' }),
      issue({
        id: 'real',
        filePath: 'server.ts',
        lineRange: 'line 3',
        currentCodeSnippet: 'old',
        fixedCodeSnippet: 'new',
      }),
    ],
  };
  const patch = generateUnifiedPatchBundle(report);
  assertValidPatchStructure(patch);
  assert.doesNotMatch(patch, /diff --git a\/General/);
  assert.match(patch, /# Not patchable \(no file path\): \[High\] General advice/);
});

test('patch keeps shared snippet lines as context for git apply', () => {
  const report: AuditReport = {
    ...SAMPLE,
    technicalIssues: [
      issue({
        id: 'ctx',
        lineRange: 'line 10',
        currentCodeSnippet: 'function f() {\n  return oldValue;\n}',
        fixedCodeSnippet: 'function f() {\n  return newValue;\n}',
      }),
    ],
  };
  const patch = generateUnifiedPatchBundle(report);
  assertValidPatchStructure(patch);
  assert.match(patch, /@@ -10,3 \+10,3 @@/);
  assert.match(patch, /^ function f\(\) \{$/m);
  assert.match(patch, /^- {2}return oldValue;$/m);
  assert.match(patch, /^\+ {2}return newValue;$/m);
  assert.match(patch, /git apply --unidiff-zero/);
});
