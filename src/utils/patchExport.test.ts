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
