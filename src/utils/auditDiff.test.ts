import test from 'node:test';
import assert from 'node:assert/strict';
import { diffAuditReports } from './auditDiff';
import type { AuditReport } from '../types/audit';

function makeReport(overrides: Partial<AuditReport>): AuditReport {
  return {
    id: 'r1',
    projectName: 'CoinVault',
    sourceType: 'paste',
    auditedAt: '2026-12-09T10:00:00Z',
    summary: 'Summary',
    detectedDomain: 'Numismatics',
    overallHealthScore: 50,
    securityScore: 40,
    userReadinessScore: 60,
    categoryScores: {
      security: 40,
      architecture: 55,
      databaseAndPerf: 50,
      complianceAndQa: 45,
      domainUx: 60,
    },
    technicalIssues: [],
    criteriaScorecard: [],
    personaReviews: [
      {
        id: 'p1',
        personaName: 'Arthur',
        roleTitle: 'Specialist',
        starRating: 3,
        verdictSummary: 'Ok',
        domainAccuracyAndTrust: 'Ok',
        uxFrictionPoints: [],
        missingDomainFeatures: [],
        whatWorksWell: [],
        recommendations: [],
      },
    ],
    filesAuditedCount: 4,
    filteredOutCount: 0,
    ...overrides,
  };
}

test('diffAuditReports computes score deltas, resolved/new issues, and criteria flips', () => {
  const baseline = makeReport({
    overallHealthScore: 54,
    securityScore: 34,
    technicalIssues: [
      {
        id: 'i1',
        title: 'SQL Injection',
        severity: 'Critical',
        role: 'Application Security Engineer',
        filePath: 'server.ts',
        riskExplanation: 'sqli',
        recommendation: 'param',
      },
      {
        id: 'i2',
        title: 'Missing Index',
        severity: 'Medium',
        role: 'Database & Performance Lead',
        filePath: 'schema.sql',
        riskExplanation: 'scan',
        recommendation: 'index',
      },
    ],
    criteriaScorecard: [
      {
        id: 'c1',
        criterionName: 'OWASP Top 10 Security',
        source: 'preset',
        grade: 'FAIL',
        evidence: 'sqli',
        fileReferences: ['server.ts'],
      },
      {
        id: 'c2',
        criterionName: 'WCAG Accessibility',
        source: 'preset',
        grade: 'PARTIAL',
        evidence: 'labels',
        fileReferences: [],
      },
    ],
  });

  const current = makeReport({
    id: 'r2',
    overallHealthScore: 82,
    securityScore: 88,
    technicalIssues: [
      {
        id: 'i2-new',
        title: 'Missing Index',
        severity: 'Medium',
        role: 'Database & Performance Lead',
        filePath: 'schema.sql',
        riskExplanation: 'scan',
        recommendation: 'index',
      },
      {
        id: 'i3',
        title: 'Missing CSP Header',
        severity: 'Low',
        role: 'Application Security Engineer',
        filePath: 'server.ts',
        riskExplanation: 'csp',
        recommendation: 'add helmet',
      },
    ],
    criteriaScorecard: [
      {
        id: 'c1',
        criterionName: 'OWASP Top 10 Security',
        source: 'preset',
        grade: 'PASS',
        evidence: 'fixed',
        fileReferences: ['server.ts'],
      },
      {
        id: 'c2',
        criterionName: 'WCAG Accessibility',
        source: 'preset',
        grade: 'FAIL',
        evidence: 'broken',
        fileReferences: [],
      },
    ],
    personaReviews: [
      {
        id: 'p1',
        personaName: 'Arthur',
        roleTitle: 'Specialist',
        starRating: 5,
        verdictSummary: 'Great',
        domainAccuracyAndTrust: 'Great',
        uxFrictionPoints: [],
        missingDomainFeatures: [],
        whatWorksWell: [],
        recommendations: [],
      },
    ],
  });

  const diff = diffAuditReports(baseline, current);
  assert.equal(diff.overallHealthDelta, 28);
  assert.equal(diff.securityDelta, 54);
  assert.equal(diff.avgPersonaRatingDelta, 2.0);
  assert.equal(diff.resolvedIssues.length, 1);
  assert.equal(diff.resolvedIssues[0].title, 'SQL Injection');
  assert.equal(diff.persistingIssues.length, 1);
  assert.equal(diff.persistingIssues[0].title, 'Missing Index');
  assert.equal(diff.newIssues.length, 1);
  assert.equal(diff.newIssues[0].title, 'Missing CSP Header');

  const owaspFlip = diff.criteriaTransitions.find((t) => t.criterionName === 'OWASP Top 10 Security');
  assert.equal(owaspFlip?.direction, 'improved');
  const wcagFlip = diff.criteriaTransitions.find((t) => t.criterionName === 'WCAG Accessibility');
  assert.equal(wcagFlip?.direction, 'regressed');
});
