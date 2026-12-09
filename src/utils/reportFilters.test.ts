import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReportStats,
  filterTechnicalIssues,
  parseRulesFromText,
  sortIssuesBySeverity,
} from './reportFilters';
import type { AuditReport, TechnicalIssue } from '../types/audit';

const SAMPLE_ISSUES: TechnicalIssue[] = [
  {
    id: '1',
    title: 'Missing index on email',
    severity: 'Medium',
    role: 'Database & Performance Lead',
    filePath: 'src/db/schema.sql',
    riskExplanation: 'Full table scan.',
    recommendation: 'Add index.',
  },
  {
    id: '2',
    title: 'Hardcoded secret key',
    severity: 'Critical',
    role: 'Application Security Engineer',
    filePath: 'server.ts',
    riskExplanation: 'Secret committed.',
    recommendation: 'Move to env.',
  },
  {
    id: '3',
    title: 'Missing loading spinner',
    severity: 'Low',
    role: 'QA & Compliance Lead',
    filePath: 'src/App.tsx',
    riskExplanation: 'Poor UX.',
    recommendation: 'Add spinner.',
  },
];

test('sortIssuesBySeverity orders Critical before Medium before Low', () => {
  const sorted = sortIssuesBySeverity(SAMPLE_ISSUES);
  assert.deepEqual(
    sorted.map((i) => i.severity),
    ['Critical', 'Medium', 'Low']
  );
});

test('filterTechnicalIssues filters by severity, role, and search query', () => {
  assert.equal(filterTechnicalIssues(SAMPLE_ISSUES, { severity: 'Critical' }).length, 1);
  assert.equal(
    filterTechnicalIssues(SAMPLE_ISSUES, { role: 'Database & Performance Lead' }).length,
    1
  );
  assert.equal(filterTechnicalIssues(SAMPLE_ISSUES, { searchQuery: 'server.ts' }).length, 1);
});

test('parseRulesFromText strips markdown bullets, checkboxes, and headings', () => {
  const raw = `# Checklist\n- [ ] Check RBAC on all admin routes\n1. Validate forms on client and server\n* Enforce rate limit\n# Ignored\n`;
  assert.deepEqual(parseRulesFromText(raw), [
    'Check RBAC on all admin routes',
    'Validate forms on client and server',
    'Enforce rate limit',
  ]);
});

test('computeReportStats counts severities, criteria grades, and persona rating average', () => {
  const report: AuditReport = {
    id: 'r1',
    projectName: 'Test',
    sourceType: 'paste',
    auditedAt: '2026-12-09T00:00:00Z',
    summary: 'Summary',
    detectedDomain: 'FinTech',
    overallHealthScore: 70,
    securityScore: 60,
    userReadinessScore: 80,
    categoryScores: {
      security: 60,
      architecture: 75,
      databaseAndPerf: 70,
      complianceAndQa: 65,
      domainUx: 80,
    },
    technicalIssues: SAMPLE_ISSUES,
    criteriaScorecard: [
      { id: 'c1', criterionName: 'OWASP', source: 'preset', grade: 'FAIL', evidence: 'bad', fileReferences: [] },
      { id: 'c2', criterionName: 'A11y', source: 'preset', grade: 'PASS', evidence: 'good', fileReferences: [] },
      { id: 'c3', criterionName: 'Custom 1', source: 'custom', grade: 'PARTIAL', evidence: 'meh', fileReferences: [] },
    ],
    personaReviews: [
      {
        id: 'p1',
        personaName: 'Alice',
        roleTitle: 'Expert',
        starRating: 4,
        verdictSummary: 'Good',
        domainAccuracyAndTrust: 'Accurate',
        uxFrictionPoints: [],
        missingDomainFeatures: [],
        whatWorksWell: [],
        recommendations: [],
      },
      {
        id: 'p2',
        personaName: 'Bob',
        roleTitle: 'Novice',
        starRating: 3,
        verdictSummary: 'Okay',
        domainAccuracyAndTrust: 'Clear',
        uxFrictionPoints: [],
        missingDomainFeatures: [],
        whatWorksWell: [],
        recommendations: [],
      },
    ],
    filesAuditedCount: 3,
    filteredOutCount: 0,
  };

  const stats = computeReportStats(report);
  assert.equal(stats.severityCounts.Critical, 1);
  assert.equal(stats.criteriaCounts.PASS, 1);
  assert.equal(stats.criteriaCounts.FAIL, 1);
  assert.equal(stats.criteriaCounts.PARTIAL, 1);
  assert.equal(stats.avgPersonaRating, 3.5);
});
