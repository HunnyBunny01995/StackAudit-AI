import test from 'node:test';
import assert from 'node:assert/strict';
import { runRulesAudit } from './rulesAuditor';

const BASE = {
  projectName: 'Test App',
  sourceType: 'zip' as const,
  files: [{ path: 'src/app.ts', content: 'export const x = 1;\n', size: 20, language: 'ts' }],
  filteredOutCount: 0,
  presetCriteria: [],
  customRules: [],
};

test('rules audit reports a secret and a dangerous pattern, and is honest about what it is', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'src/config.ts',
        content: 'export const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";\nconst password = "hunter2";\n',
        size: 80,
        language: 'ts',
      },
      {
        path: 'src/unsafe.ts',
        content: 'const fn = eval(userInput);\n',
        size: 30,
        language: 'ts',
      },
    ],
  });
  assert.match(report.summary, /Rule-based audit/);
  assert.match(report.summary, /no AI model/);
  const allText = JSON.stringify(report);
  assert.match(allText, /AWS access key/);
  assert.match(allText, /eval/);
  assert.ok(report.overallHealthScore < 100, 'findings should lower the score');
  assert.ok(report.categoryScores.security < 100, 'security score should drop');
  assert.equal(report.personaReviews.length, 1);
  assert.match(report.personaReviews[0].personaName, /Rule-Based/);
  // Criteria are graded PARTIAL in rules mode — no LLM ran to confirm them.
  assert.ok(report.criteriaScorecard.length === 0 || report.criteriaScorecard.every((c) => c.grade === 'PARTIAL'));
});

test('rules audit flags wide-open Firestore rules as critical', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'firestore.rules',
        content: 'rules_version = "2";\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if true;\n    }\n  }\n}',
        size: 180,
        language: 'text',
      },
    ],
  });
  assert.ok(report.technicalIssues.length > 0, 'should have findings');
  assert.ok(
    report.technicalIssues.some((f) => f.severity === 'Critical'),
    'open rules are Critical'
  );
  assert.ok(report.categoryScores.security < 100, 'security score should drop');
  assert.ok(report.overallHealthScore < 90, 'critical finding should drag the score down');
});

test('rules audit flags unauthenticated server routes', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'server.ts',
        content: "app.post('/api/audit', async (req, res) => { res.json({}); });\n",
        size: 70,
        language: 'ts',
      },
    ],
  });
  assert.ok(
    report.technicalIssues.some((f) => f.title.includes('No authentication found on server routes')),
    'unauthenticated route should be flagged'
  );
});

test('clean code still gets a rules audit with a high score', () => {
  const report = runRulesAudit(BASE);
  // No findings: security/architecture/compliance scores stay 100,
  // databaseAndPerf is fixed at 75 and domainUx at 70 in rules mode.
  // Weighted: 100*.28 + 100*.2 + 75*.18 + 100*.16 + 70*.18 = 90.1 -> 90.
  assert.equal(report.overallHealthScore, 90);
  assert.match(report.summary, /Rule-based audit/);
});
