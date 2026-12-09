import type {
  AuditReport,
  CriteriaGradeStatus,
  TechnicalIssue,
} from '../types/audit';

export interface CriteriaTransition {
  criterionName: string;
  fromGrade: CriteriaGradeStatus | 'NEW';
  toGrade: CriteriaGradeStatus | 'REMOVED';
  direction: 'improved' | 'regressed' | 'unchanged' | 'added' | 'removed';
}

export interface AuditDiffResult {
  baselineProjectName: string;
  currentProjectName: string;
  baselineAuditedAt: string;
  currentAuditedAt: string;
  overallHealthDelta: number;
  securityDelta: number;
  userReadinessDelta: number;
  categoryDeltas: {
    security: number;
    architecture: number;
    databaseAndPerf: number;
    complianceAndQa: number;
    domainUx: number;
  };
  avgPersonaRatingDelta: number;
  resolvedIssues: TechnicalIssue[];
  newIssues: TechnicalIssue[];
  persistingIssues: TechnicalIssue[];
  criteriaTransitions: CriteriaTransition[];
}

function issueMatchKey(issue: TechnicalIssue): string {
  const normTitle = issue.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const normFile = issue.filePath.toLowerCase().trim();
  return `${normFile}::${normTitle}`;
}

function avgStars(report: AuditReport): number {
  if (report.personaReviews.length === 0) return 0;
  return (
    report.personaReviews.reduce((sum, r) => sum + r.starRating, 0) /
    report.personaReviews.length
  );
}

const GRADE_RANK: Record<CriteriaGradeStatus, number> = {
  FAIL: 0,
  PARTIAL: 1,
  PASS: 2,
};

export function diffAuditReports(
  baseline: AuditReport,
  current: AuditReport
): AuditDiffResult {
  const baselineIssueMap = new Map<string, TechnicalIssue>();
  for (const issue of baseline.technicalIssues) {
    baselineIssueMap.set(issueMatchKey(issue), issue);
  }

  const currentIssueMap = new Map<string, TechnicalIssue>();
  for (const issue of current.technicalIssues) {
    currentIssueMap.set(issueMatchKey(issue), issue);
  }

  const resolvedIssues: TechnicalIssue[] = [];
  const persistingIssues: TechnicalIssue[] = [];
  const newIssues: TechnicalIssue[] = [];

  for (const [key, baseIssue] of baselineIssueMap.entries()) {
    if (!currentIssueMap.has(key)) {
      resolvedIssues.push(baseIssue);
    } else {
      persistingIssues.push(currentIssueMap.get(key)!);
    }
  }

  for (const [key, curIssue] of currentIssueMap.entries()) {
    if (!baselineIssueMap.has(key)) {
      newIssues.push(curIssue);
    }
  }

  const baseCriteria = new Map<string, CriteriaGradeStatus>();
  for (const item of baseline.criteriaScorecard) {
    baseCriteria.set(item.criterionName.toLowerCase().trim(), item.grade);
  }

  const curCriteria = new Map<string, { name: string; grade: CriteriaGradeStatus }>();
  for (const item of current.criteriaScorecard) {
    curCriteria.set(item.criterionName.toLowerCase().trim(), {
      name: item.criterionName,
      grade: item.grade,
    });
  }

  const criteriaTransitions: CriteriaTransition[] = [];

  for (const item of current.criteriaScorecard) {
    const key = item.criterionName.toLowerCase().trim();
    const prev = baseCriteria.get(key);
    if (!prev) {
      criteriaTransitions.push({
        criterionName: item.criterionName,
        fromGrade: 'NEW',
        toGrade: item.grade,
        direction: 'added',
      });
    } else if (GRADE_RANK[item.grade] > GRADE_RANK[prev]) {
      criteriaTransitions.push({
        criterionName: item.criterionName,
        fromGrade: prev,
        toGrade: item.grade,
        direction: 'improved',
      });
    } else if (GRADE_RANK[item.grade] < GRADE_RANK[prev]) {
      criteriaTransitions.push({
        criterionName: item.criterionName,
        fromGrade: prev,
        toGrade: item.grade,
        direction: 'regressed',
      });
    } else {
      criteriaTransitions.push({
        criterionName: item.criterionName,
        fromGrade: prev,
        toGrade: item.grade,
        direction: 'unchanged',
      });
    }
  }

  for (const item of baseline.criteriaScorecard) {
    const key = item.criterionName.toLowerCase().trim();
    if (!curCriteria.has(key)) {
      criteriaTransitions.push({
        criterionName: item.criterionName,
        fromGrade: item.grade,
        toGrade: 'REMOVED',
        direction: 'removed',
      });
    }
  }

  return {
    baselineProjectName: baseline.projectName,
    currentProjectName: current.projectName,
    baselineAuditedAt: baseline.auditedAt,
    currentAuditedAt: current.auditedAt,
    overallHealthDelta: current.overallHealthScore - baseline.overallHealthScore,
    securityDelta: current.securityScore - baseline.securityScore,
    userReadinessDelta: current.userReadinessScore - baseline.userReadinessScore,
    categoryDeltas: {
      security: current.categoryScores.security - baseline.categoryScores.security,
      architecture: current.categoryScores.architecture - baseline.categoryScores.architecture,
      databaseAndPerf:
        current.categoryScores.databaseAndPerf - baseline.categoryScores.databaseAndPerf,
      complianceAndQa:
        current.categoryScores.complianceAndQa - baseline.categoryScores.complianceAndQa,
      domainUx: current.categoryScores.domainUx - baseline.categoryScores.domainUx,
    },
    avgPersonaRatingDelta: Number((avgStars(current) - avgStars(baseline)).toFixed(1)),
    resolvedIssues,
    newIssues,
    persistingIssues,
    criteriaTransitions,
  };
}
