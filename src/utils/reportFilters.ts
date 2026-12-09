import type {
  AuditReport,
  AuditSeverity,
  AuditorRole,
  CriteriaScorecardItem,
  TechnicalIssue,
} from '../types/audit';

export const SEVERITY_ORDER: Record<AuditSeverity, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
  Info: 4,
};

export function sortIssuesBySeverity(issues: TechnicalIssue[]): TechnicalIssue[] {
  return [...issues].sort((a, b) => {
    const diff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (diff !== 0) return diff;
    return a.title.localeCompare(b.title);
  });
}

export function filterTechnicalIssues(
  issues: TechnicalIssue[],
  options: {
    severity?: AuditSeverity | 'All';
    role?: AuditorRole | 'All';
    searchQuery?: string;
  }
): TechnicalIssue[] {
  const { severity = 'All', role = 'All', searchQuery = '' } = options;
  const query = searchQuery.trim().toLowerCase();

  return sortIssuesBySeverity(issues).filter((issue) => {
    if (severity !== 'All' && issue.severity !== severity) return false;
    if (role !== 'All' && issue.role !== role) return false;
    if (query) {
      const haystack = `${issue.title} ${issue.filePath} ${issue.riskExplanation} ${issue.recommendation} ${issue.role}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export function computeReportStats(report: AuditReport): {
  severityCounts: Record<AuditSeverity, number>;
  criteriaCounts: { PASS: number; PARTIAL: number; FAIL: number };
  avgPersonaRating: number;
} {
  const severityCounts: Record<AuditSeverity, number> = {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
    Info: 0,
  };

  for (const issue of report.technicalIssues) {
    if (severityCounts[issue.severity] !== undefined) {
      severityCounts[issue.severity] += 1;
    }
  }

  const criteriaCounts = {
    PASS: 0,
    PARTIAL: 0,
    FAIL: 0,
  };

  for (const item of report.criteriaScorecard) {
    if (criteriaCounts[item.grade] !== undefined) {
      criteriaCounts[item.grade] += 1;
    }
  }

  const avgPersonaRating =
    report.personaReviews.length > 0
      ? Number(
          (
            report.personaReviews.reduce((sum, p) => sum + p.starRating, 0) /
            report.personaReviews.length
          ).toFixed(1)
        )
      : 0;

  return {
    severityCounts,
    criteriaCounts,
    avgPersonaRating,
  };
}

export function parseRulesFromText(rawText: string): string[] {
  return rawText
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*+]|\d+[.)])\s*/, '')
        .replace(/^\[[ xX]?\]\s*/, '')
        .trim()
    )
    .filter((line) => line.length >= 4 && !line.startsWith('#'));
}

export function gradeLabelPriority(item: CriteriaScorecardItem): number {
  if (item.grade === 'FAIL') return 0;
  if (item.grade === 'PARTIAL') return 1;
  return 2;
}
