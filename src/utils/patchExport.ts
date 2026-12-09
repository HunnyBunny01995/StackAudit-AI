import type { AuditReport, TechnicalIssue } from '../types/audit';
import { sortIssuesBySeverity } from './reportFilters';

export function generateUnifiedPatchBundle(report: AuditReport): string {
  const issuesWithFixes = sortIssuesBySeverity(report.technicalIssues).filter(
    (issue) => Boolean(issue.fixedCodeSnippet?.trim())
  );

  if (issuesWithFixes.length === 0) {
    return `# No automated code patches available for ${report.projectName}\n`;
  }

  const byFile = new Map<string, TechnicalIssue[]>();
  for (const issue of issuesWithFixes) {
    const file = issue.filePath || 'General';
    const list = byFile.get(file) ?? [];
    list.push(issue);
    byFile.set(file, list);
  }

  const lines: string[] = [];
  lines.push(`# StackAudit AI Unified Remediation Patch Bundle`);
  lines.push(`# Project: ${report.projectName}`);
  lines.push(`# Audited: ${report.auditedAt}`);
  lines.push(`# Fixes Included: ${issuesWithFixes.length}`);
  lines.push('');

  for (const [filePath, issues] of byFile.entries()) {
    const cleanPath = filePath.replace(/^\/+/, '');
    lines.push(`diff --git a/${cleanPath} b/${cleanPath}`);
    lines.push(`--- a/${cleanPath}`);
    lines.push(`+++ b/${cleanPath}`);

    for (const issue of issues) {
      const beforeLines = (issue.currentCodeSnippet ?? '').trimEnd().split('\n');
      const afterLines = (issue.fixedCodeSnippet ?? '').trimEnd().split('\n');
      const oldCount = beforeLines[0] === '' && beforeLines.length === 1 ? 0 : beforeLines.length;
      const newCount = afterLines.length;
      lines.push(
        `@@ -1,${oldCount} +1,${newCount} @@ [${issue.severity}] ${issue.title} (${issue.lineRange ?? 'snippet'})`
      );
      if (oldCount > 0) {
        for (const l of beforeLines) {
          lines.push(`-${l}`);
        }
      }
      for (const l of afterLines) {
        lines.push(`+${l}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function generateCodingAssistantPrompt(report: AuditReport): string {
  const sortedIssues = sortIssuesBySeverity(report.technicalIssues);
  const failedCriteria = report.criteriaScorecard.filter((c) => c.grade !== 'PASS');

  const lines: string[] = [];
  lines.push(
    `Apply the following verified fixes to "${report.projectName}" (${report.detectedDomain}) from my StackAudit AI review:`
  );
  lines.push('');

  if (failedCriteria.length > 0) {
    lines.push('## Failed / Partial Criteria to Satisfy');
    for (const item of failedCriteria) {
      lines.push(
        `- [${item.grade}] ${item.criterionName}: ${item.remediation || item.evidence} (Files: ${
          item.fileReferences.join(', ') || 'General'
        })`
      );
    }
    lines.push('');
  }

  lines.push('## Prioritized Code Fixes');
  sortedIssues.forEach((issue, idx) => {
    lines.push(
      `${idx + 1}. [${issue.severity}] ${issue.title} in \`${issue.filePath}${
        issue.lineRange ? `:${issue.lineRange}` : ''
      }\``
    );
    lines.push(`   Fix: ${issue.recommendation}`);
    if (issue.fixedCodeSnippet) {
      lines.push('   ```');
      lines.push(issue.fixedCodeSnippet.trim());
      lines.push('   ```');
    }
  });

  if (report.personaReviews.length > 0) {
    lines.push('');
    lines.push('## Domain & UX Fixes');
    for (const review of report.personaReviews) {
      if (review.recommendations.length > 0) {
        lines.push(`- ${review.personaName} (${review.roleTitle}): ${review.recommendations.join('; ')}`);
      }
    }
  }

  return lines.join('\n');
}
