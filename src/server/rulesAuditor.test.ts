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
        content: 'export const AWS_KEY = "AKIA1234567890ABCDEF";\nconst password = "s3cretP@ssw0rd2026";\n',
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

test('known fake/example values in a normal file are not flagged as secrets', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'src/config.ts',
        content:
          'export const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";\n' +
          "const apiKey = 'fake-key-for-test-only';\n" +
          'const password = "hunter2";\n' +
          'const other = "YOUR_API_KEY";\n',
        size: 160,
        language: 'ts',
      },
    ],
  });
  assert.equal(report.technicalIssues.length, 0, 'fake/example values must not flag');
  assert.equal(report.categoryScores.security, 100);
});

test('a fake value does not hide a real secret in the same file', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'src/config.ts',
        content:
          'export const EXAMPLE_KEY = "AKIAIOSFODNN7EXAMPLE";\n' +
          'export const REAL_KEY = "AKIA1234567890ABCDEF";\n',
        size: 110,
        language: 'ts',
      },
    ],
  });
  assert.ok(
    report.technicalIssues.some((f) => f.title.includes('AWS access key')),
    'the real key in the same file must still flag'
  );
});

test('test files do not produce secret or unsafe-pattern findings', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'src/utils/widget.test.ts',
        content:
          'export const AWS_KEY = "AKIA1234567890ABCDEF";\n' +
          "const apiKey = 'real-looking-key-12345678';\n" +
          'const fn = eval(userInput);\n' +
          'el.innerHTML = userHtml;\n',
        size: 180,
        language: 'ts',
      },
      {
        path: 'src/utils/other.spec.ts',
        content: 'const password = "s3cretP@ssw0rd2026";\n',
        size: 45,
        language: 'ts',
      },
    ],
  });
  assert.equal(
    report.technicalIssues.length,
    0,
    'fixtures in test files must not flag: ' + JSON.stringify(report.technicalIssues)
  );
});

test('.env.example placeholders are not flagged as secrets', () => {
  const report = runRulesAudit({
    ...BASE,
    files: [
      {
        path: '.env.example',
        content:
          'VITE_FIREBASE_API_KEY="YOUR_FIREBASE_WEB_API_KEY"\n' +
          'VITE_FIREBASE_AUTH_DOMAIN="YOUR_PROJECT.firebaseapp.com"\n',
        size: 100,
        language: 'text',
      },
    ],
  });
  assert.equal(report.technicalIssues.length, 0, '.env.example placeholders must not flag');
});

test('the auditor does not flag its own pattern definitions, but still catches a real secret in them', () => {
  const definitions =
    "{\n    label: 'eval() / Function() constructor',\n    re: /\\beval\\s*\\(|new\\s+Function\\s*\\(/,\n  },\n" +
    "{\n    label: 'dangerouslySetInnerHTML / innerHTML with untrusted content',\n    re: /dangerouslySetInnerHTML|\\.innerHTML\\s*=/,\n  },\n" +
    "{\n    label: 'document.write()',\n    re: /document\\.write\\s*\\(/,\n  },\n";
  const clean = runRulesAudit({
    ...BASE,
    files: [{ path: 'src/server/rulesAuditor.ts', content: definitions, size: definitions.length, language: 'ts' }],
  });
  const cleanSecretOrUnsafe = clean.technicalIssues.filter(
    (f) => f.title.includes('secret') || f.title.includes('eval') || f.title.includes('innerHTML') || f.title.includes('document.write')
  );
  assert.equal(cleanSecretOrUnsafe.length, 0, 'own definitions must not flag: ' + JSON.stringify(cleanSecretOrUnsafe));

  const withSecret = runRulesAudit({
    ...BASE,
    files: [
      {
        path: 'src/server/rulesAuditor.ts',
        content: definitions + 'const KEY = "AKIA1234567890ABCDEF";\n',
        size: definitions.length + 40,
        language: 'ts',
      },
    ],
  });
  assert.ok(
    withSecret.technicalIssues.some((f) => f.title.includes('AWS access key')),
    'a real secret in rulesAuditor.ts must still flag'
  );
});
