import test from 'node:test';
import assert from 'node:assert/strict';
import { exportReportToMarkdown } from './markdownExport';
import type { AuditReport } from '../types/audit';

test('exportReportToMarkdown formats executive scores, scorecard, personas, and code fixes', () => {
  const report: AuditReport = {
    id: 'rep-1',
    projectName: 'CoinVault',
    sourceType: 'zip',
    auditedAt: '2026-12-09T12:00:00Z',
    summary: 'Strong prototype with auth gaps.',
    detectedDomain: 'Numismatics / Coin Collecting',
    overallHealthScore: 74,
    securityScore: 62,
    userReadinessScore: 81,
    categoryScores: {
      security: 62,
      architecture: 78,
      databaseAndPerf: 70,
      complianceAndQa: 75,
      domainUx: 81,
    },
    technicalIssues: [
      {
        id: 'iss-1',
        title: 'SQL Injection in search',
        severity: 'Critical',
        role: 'Application Security Engineer',
        filePath: 'server.ts',
        lineRange: 'L22',
        riskExplanation: 'Raw string interpolation.',
        recommendation: 'Use bound parameters.',
        currentCodeSnippet: 'db.query(`SELECT * FROM coins WHERE name = ${q}`)',
        fixedCodeSnippet: 'db.query("SELECT * FROM coins WHERE name = $1", [q])',
      },
    ],
    criteriaScorecard: [
      {
        id: 'crit-1',
        criterionName: 'OWASP Top 10 Security',
        source: 'preset',
        grade: 'FAIL',
        evidence: 'Unsanitized SQL query in server.ts',
        fileReferences: ['server.ts'],
      },
    ],
    personaReviews: [
      {
        id: 'per-1',
        personaName: 'Dr. Arthur Pendelton',
        roleTitle: 'Certified Numismatic Specialist',
        starRating: 4,
        verdictSummary: 'Solid grading UI, needs Sheldon details.',
        domainAccuracyAndTrust: 'Sheldon scale stops at MS-65 instead of MS-70.',
        uxFrictionPoints: ['Mint mark field lacks P/D/S/CC/O presets.'],
        missingDomainFeatures: ['PCGS/NGC certification lookup'],
        whatWorksWell: ['Clean vault grid'],
        recommendations: ['Extend grade selector to MS-70 / PF-70'],
      },
    ],
    filesAuditedCount: 12,
    filteredOutCount: 420,
  };

  const md = exportReportToMarkdown(report);
  assert.match(md, /# StackAudit AI Report — CoinVault/);
  assert.match(md, /\| Overall Health \| \*\*74 \/ 100\*\* \|/);
  assert.match(md, /\| OWASP Top 10 Security \| preset \| \*\*FAIL\*\*/);
  assert.match(md, /Dr\. Arthur Pendelton — Certified Numismatic Specialist \(4\/5 ★\)/);
  assert.match(md, /\[CRITICAL\] SQL Injection in search/);
  assert.match(md, /db\.query\("SELECT \* FROM coins WHERE name = \$1", \[q\]\)/);
});
