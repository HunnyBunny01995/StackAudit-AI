import type { AuditReport } from '../types/audit';
import { computeReportStats, sortIssuesBySeverity } from './reportFilters';

export function exportReportToMarkdown(report: AuditReport): string {
  const stats = computeReportStats(report);
  const sortedIssues = sortIssuesBySeverity(report.technicalIssues);

  const lines: string[] = [];

  lines.push(`# StackAudit AI Report — ${report.projectName}`);
  lines.push('');
  lines.push(`- **Audited At:** ${report.auditedAt}`);
  lines.push(`- **Detected Domain:** ${report.detectedDomain}`);
  lines.push(`- **Source Type:** ${report.sourceType.toUpperCase()}`);
  lines.push(`- **Files Audited:** ${report.filesAuditedCount} (${report.filteredOutCount} ignored/binary excluded)`);
  lines.push('');
  lines.push('## Executive Scores');
  lines.push('');
  lines.push(`| Metric | Score |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Overall Health | **${report.overallHealthScore} / 100** |`);
  lines.push(`| Security Posture | **${report.securityScore} / 100** |`);
  lines.push(`| User & Domain Readiness | **${report.userReadinessScore} / 100** |`);
  lines.push('');
  lines.push('### Category Breakdown');
  lines.push(`- Application Security: ${report.categoryScores.security}/100`);
  lines.push(`- Full-Stack Architecture: ${report.categoryScores.architecture}/100`);
  lines.push(`- Database & Performance: ${report.categoryScores.databaseAndPerf}/100`);
  lines.push(`- QA & Compliance: ${report.categoryScores.complianceAndQa}/100`);
  lines.push(`- Domain UX & Trust: ${report.categoryScores.domainUx}/100`);
  lines.push('');
  lines.push('### Summary');
  lines.push(report.summary);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(
    `## Criteria Scorecard (${stats.criteriaCounts.PASS} PASS · ${stats.criteriaCounts.PARTIAL} PARTIAL · ${stats.criteriaCounts.FAIL} FAIL)`
  );
  lines.push('');
  if (report.criteriaScorecard.length === 0) {
    lines.push('_No criteria were evaluated._');
  } else {
    lines.push('| Criterion | Source | Grade | Evidence | Files |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const item of report.criteriaScorecard) {
      const files = item.fileReferences.length > 0 ? item.fileReferences.map((f) => `\`${f}\``).join(', ') : 'General';
      const safeEvidence = item.evidence.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
      const safeName = item.criterionName.replace(/\|/g, '\\|');
      lines.push(`| ${safeName} | ${item.source} | **${item.grade}** | ${safeEvidence} | ${files} |`);
    }
  }
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(`## Peer & Domain User Persona Reviews (Average: ${stats.avgPersonaRating} / 5.0 ★)`);
  lines.push('');
  for (const review of report.personaReviews) {
    lines.push(`### ${review.personaName} — ${review.roleTitle} (${review.starRating}/5 ★)`);
    lines.push('');
    lines.push(`> ${review.verdictSummary}`);
    lines.push('');
    lines.push(`**Domain Accuracy & Trust:** ${review.domainAccuracyAndTrust}`);
    lines.push('');
    if (review.whatWorksWell.length > 0) {
      lines.push('**What Works Well:**');
      for (const item of review.whatWorksWell) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }
    if (review.uxFrictionPoints.length > 0) {
      lines.push('**UX Friction Points:**');
      for (const item of review.uxFrictionPoints) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }
    if (review.missingDomainFeatures.length > 0) {
      lines.push('**Missing Domain Features:**');
      for (const item of review.missingDomainFeatures) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }
    if (review.recommendations.length > 0) {
      lines.push('**Domain Recommendations:**');
      for (const item of review.recommendations) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }
  }

  lines.push('---');
  lines.push('');
  lines.push(
    `## Technical Findings (${stats.severityCounts.Critical} Critical · ${stats.severityCounts.High} High · ${stats.severityCounts.Medium} Medium · ${stats.severityCounts.Low} Low · ${stats.severityCounts.Info} Info)`
  );
  lines.push('');

  if (sortedIssues.length === 0) {
    lines.push('_No technical issues reported._');
  } else {
    sortedIssues.forEach((issue, idx) => {
      lines.push(`### ${idx + 1}. [${issue.severity.toUpperCase()}] ${issue.title}`);
      lines.push(`- **Auditor Role:** ${issue.role}`);
      lines.push(`- **Location:** \`${issue.filePath}${issue.lineRange ? `:${issue.lineRange}` : ''}\``);
      lines.push('');
      lines.push(`**Risk Explanation:** ${issue.riskExplanation}`);
      lines.push('');
      lines.push(`**Recommendation:** ${issue.recommendation}`);
      lines.push('');
      if (issue.currentCodeSnippet) {
        lines.push('**Current Code:**');
        lines.push('```');
        lines.push(issue.currentCodeSnippet.trim());
        lines.push('```');
        lines.push('');
      }
      if (issue.fixedCodeSnippet) {
        lines.push('**Suggested Fix:**');
        lines.push('```');
        lines.push(issue.fixedCodeSnippet.trim());
        lines.push('```');
        lines.push('');
      }
    });
  }

  return lines.join('\n');
}
