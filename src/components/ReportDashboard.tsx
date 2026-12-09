import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode,
  FileDiff,
  GitCompare,
  Info,
  MessageSquare,
  Search,
  ShieldAlert,
  Star,
  XCircle,
} from 'lucide-react';
import type {
  AuditReport,
  AuditSeverity,
  AuditedFile,
  AuditorRole,
  CriteriaGradeStatus,
} from '../types/audit';
import {
  computeReportStats,
  filterTechnicalIssues,
  gradeLabelPriority,
} from '../utils/reportFilters';
import {
  generateCodingAssistantPrompt,
  generateUnifiedPatchBundle,
} from '../utils/patchExport';
import { LiveTelemetryCard } from './LiveTelemetryCard';
import { FollowUpDrawer, type FollowUpTarget } from './FollowUpDrawer';

interface ReportDashboardProps {
  report: AuditReport;
  files: AuditedFile[];
  onExportMarkdown: () => void;
  onCompareHistory: () => void;
  onBackToWorkspace: () => void;
}

type ReportTab = 'overview' | 'scorecard' | 'issues';

const SEVERITY_OPTIONS: Array<AuditSeverity | 'All'> = [
  'All',
  'Critical',
  'High',
  'Medium',
  'Low',
  'Info',
];

const ROLE_OPTIONS: Array<AuditorRole | 'All'> = [
  'All',
  'Application Security Engineer',
  'Principal Full-Stack Architect',
  'Database & Performance Lead',
  'QA & Compliance Lead',
];

function scoreColorClass(score: number): string {
  if (score >= 80) return 'text-emerald-400';
  if (score >= 60) return 'text-amber-400';
  return 'text-red-400';
}

function barColorClass(score: number): string {
  if (score >= 80) return 'bg-emerald-500';
  if (score >= 60) return 'bg-amber-500';
  return 'bg-red-500';
}

function severityTextStyle(severity: AuditSeverity): string {
  switch (severity) {
    case 'Critical':
      return 'text-red-400';
    case 'High':
      return 'text-orange-400';
    case 'Medium':
      return 'text-amber-400';
    case 'Low':
      return 'text-blue-400';
    case 'Info':
      return 'text-slate-400';
  }
}

function gradeBadge(grade: CriteriaGradeStatus) {
  if (grade === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>PASS</span>
      </span>
    );
  }
  if (grade === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-red-400">
        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>FAIL</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-amber-400">
      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
      <span>PARTIAL</span>
    </span>
  );
}

export function ReportDashboard({
  report,
  files,
  onExportMarkdown,
  onCompareHistory,
  onBackToWorkspace,
}: ReportDashboardProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const [severityFilter, setSeverityFilter] = useState<AuditSeverity | 'All'>('All');
  const [roleFilter, setRoleFilter] = useState<AuditorRole | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [followUpTarget, setFollowUpTarget] = useState<FollowUpTarget | null>(null);

  const stats = useMemo(() => computeReportStats(report), [report]);

  const filteredIssues = useMemo(
    () =>
      filterTechnicalIssues(report.technicalIssues, {
        severity: severityFilter,
        role: roleFilter,
        searchQuery,
      }),
    [report.technicalIssues, severityFilter, roleFilter, searchQuery]
  );

  const sortedCriteria = useMemo(
    () =>
      [...report.criteriaScorecard].sort(
        (a, b) => gradeLabelPriority(a) - gradeLabelPriority(b)
      ),
    [report.criteriaScorecard]
  );

  async function handleCopyFix(issueId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(issueId);
      setTimeout(() => {
        setCopiedId((prev) => (prev === issueId ? null : prev));
      }, 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  function handleDownloadPatch() {
    const patch = generateUnifiedPatchBundle(report);
    const blob = new Blob([patch], { type: 'text/x-diff;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = report.projectName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    link.href = url;
    link.download = `${safeName || 'stackaudit'}-fixes.patch`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyAssistantPrompt() {
    try {
      const prompt = generateCodingAssistantPrompt(report);
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="space-y-6">
      {/* Executive Header & Score Summary */}
      <section
        aria-labelledby="report-project-title"
        className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{report.detectedDomain}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{report.filesAuditedCount} files audited</span>
              {report.filteredOutCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{report.filteredOutCount} excluded</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{new Date(report.auditedAt).toLocaleString()}</span>
            </div>
            <h1 id="report-project-title" className="mt-1.5 text-2xl font-semibold text-slate-50">
              {report.projectName}
            </h1>
            <p className="mt-2 max-w-4xl text-sm leading-relaxed text-slate-300">
              {report.summary}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBackToWorkspace}
              className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Configure New Audit
            </button>
            <button
              type="button"
              onClick={onCompareHistory}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Compare Runs</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyAssistantPrompt()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedPrompt ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-400">Prompt Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy AI Fix Prompt</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadPatch}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download .patch</span>
            </button>
            <button
              type="button"
              onClick={onExportMarkdown}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download .md</span>
            </button>
          </div>
        </div>

        {/* Top 3 Primary Scores + 5 Category Breakdown */}
        <div className="mt-5 grid gap-6 lg:grid-cols-[1.1fr_1.4fr]">
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-400">Overall Health</div>
              <div
                className={`mt-1.5 sm:mt-2 font-mono text-2xl sm:text-3xl font-semibold tabular-nums ${scoreColorClass(
                  report.overallHealthScore
                )}`}
              >
                {report.overallHealthScore}
                <span className="text-xs sm:text-sm font-normal text-slate-500">/100</span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-400">Security Posture</div>
              <div
                className={`mt-1.5 sm:mt-2 font-mono text-2xl sm:text-3xl font-semibold tabular-nums ${scoreColorClass(
                  report.securityScore
                )}`}
              >
                {report.securityScore}
                <span className="text-xs sm:text-sm font-normal text-slate-500">/100</span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-400">User Readiness</div>
              <div
                className={`mt-1.5 sm:mt-2 font-mono text-2xl sm:text-3xl font-semibold tabular-nums ${scoreColorClass(
                  report.userReadinessScore
                )}`}
              >
                {report.userReadinessScore}
                <span className="text-xs sm:text-sm font-normal text-slate-500">/100</span>
              </div>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'App Security', score: report.categoryScores.security },
              { label: 'Architecture', score: report.categoryScores.architecture },
              { label: 'DB & Perf', score: report.categoryScores.databaseAndPerf },
              { label: 'QA & Rules', score: report.categoryScores.complianceAndQa },
              { label: 'Domain UX', score: report.categoryScores.domainUx },
            ].map((cat) => (
              <div
                key={cat.label}
                className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0B0F17] p-3"
              >
                <div className="text-xs text-slate-400">{cat.label}</div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
                    {cat.score}
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">/100</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full ${barColorClass(cat.score)}`}
                    style={{ width: `${Math.max(4, Math.min(100, cat.score))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {report.liveDomTelemetry && (
          <LiveTelemetryCard telemetry={report.liveDomTelemetry} />
        )}
      </section>

      {/* Report Section Tabs */}
      <div
        role="tablist"
        aria-label="Audit report views"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-[#111827] p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'overview'
              ? 'bg-blue-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Peer & User Reviews ({report.personaReviews.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'scorecard'}
          onClick={() => setActiveTab('scorecard')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'scorecard'
              ? 'bg-blue-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Criteria Scorecard ({stats.criteriaCounts.PASS} PASS · {stats.criteriaCounts.PARTIAL} PARTIAL · {stats.criteriaCounts.FAIL} FAIL)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'issues'}
          onClick={() => setActiveTab('issues')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'issues'
              ? 'bg-blue-600 text-white'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Technical Findings ({report.technicalIssues.length})
        </button>
      </div>

      {/* TAB 1: Peer & User Reviews */}
      {activeTab === 'overview' && (
        <section aria-label="Peer and Domain User Reviews" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <h2 className="text-base font-semibold text-slate-100">
              Peer & Domain-Expert Walkthroughs
            </h2>
            <span className="tabular-nums">
              Average Usability & Trust Rating:{' '}
              <strong className="text-slate-100">{stats.avgPersonaRating} / 5.0</strong>
            </span>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {report.personaReviews.map((review) => (
              <article
                key={review.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#111827] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
                    <div>
                      <h3 className="text-base font-semibold text-slate-50">
                        {review.personaName}
                      </h3>
                      <p className="mt-0.5 text-xs text-blue-400">{review.roleTitle}</p>
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      aria-label={`${review.starRating} out of 5 stars`}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`h-4 w-4 ${
                            n <= review.starRating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-700'
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                      <span className="ml-1.5 font-mono text-xs text-slate-300 tabular-nums">
                        {review.starRating}/5
                      </span>
                    </div>
                  </div>

                  <p className="mt-4 text-sm font-medium text-slate-200">
                    “{review.verdictSummary}”
                  </p>

                  <div className="mt-4 space-y-4 text-xs leading-relaxed">
                    <div>
                      <h4 className="font-semibold text-slate-300">Domain Accuracy & Trust</h4>
                      <p className="mt-1 text-slate-400">{review.domainAccuracyAndTrust}</p>
                    </div>

                    {review.whatWorksWell.length > 0 && (
                      <div>
                        <h4 className="font-semibold text-emerald-400">What Works Well</h4>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                          {review.whatWorksWell.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {review.uxFrictionPoints.length > 0 && (
                      <div>
                        <h4 className="font-semibold text-amber-400">UX Friction Points</h4>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                          {review.uxFrictionPoints.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {review.missingDomainFeatures.length > 0 && (
                      <div>
                        <h4 className="font-semibold text-red-400">Missing Domain Features</h4>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                          {review.missingDomainFeatures.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {review.recommendations.length > 0 && (
                      <div className="border-t border-slate-800/80 pt-3">
                        <h4 className="font-semibold text-blue-400">Domain Recommendations</h4>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                          {review.recommendations.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex justify-end border-t border-slate-800/80 pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      setFollowUpTarget({
                        responderRole: `${review.personaName} (${review.roleTitle})`,
                        subtitle: review.verdictSummary,
                        responderContext: `Domain Accuracy: ${review.domainAccuracyAndTrust}\nFriction: ${review.uxFrictionPoints.join('; ')}\nMissing Features: ${review.missingDomainFeatures.join('; ')}`,
                        suggestedPrompts: [
                          'What exact domain fields or validation rules should I add first?',
                          'Where would you get confused on the current screen flow?',
                          'What data model or UI copy would earn your trust?',
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ask {review.personaName}</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* TAB 2: Criteria Scorecard */}
      {activeTab === 'scorecard' && (
        <section
          aria-label="Criteria Scorecard"
          className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-100">
              Strict Criteria Compliance Scorecard
            </h2>
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span className="text-emerald-400 font-medium">{stats.criteriaCounts.PASS} PASS</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-amber-400 font-medium">{stats.criteriaCounts.PARTIAL} PARTIAL</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-red-400 font-medium">{stats.criteriaCounts.FAIL} FAIL</span>
            </div>
          </div>

          {sortedCriteria.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No preset profiles or custom rules were included in this audit.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-[#0B0F17] text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Grade</th>
                    <th className="px-5 py-3 font-medium">Criterion</th>
                    <th className="px-5 py-3 font-medium">Source</th>
                    <th className="px-5 py-3 font-medium">Evidence & Remediation</th>
                    <th className="px-5 py-3 font-medium">Files</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {sortedCriteria.map((item) => (
                    <tr key={item.id} className="align-top hover:bg-slate-800/30">
                      <td className="px-5 py-4 whitespace-nowrap">{gradeBadge(item.grade)}</td>
                      <td className="px-5 py-4 font-medium text-slate-100 min-w-[200px]">
                        {item.criterionName}
                      </td>
                      <td className="px-5 py-4 text-slate-400 whitespace-nowrap">
                        {item.source === 'custom' ? 'Custom Rule' : 'Preset'}
                      </td>
                      <td className="px-5 py-4 text-slate-300 leading-relaxed min-w-[280px]">
                        <p>{item.evidence}</p>
                        {item.remediation && (
                          <p className="mt-1.5 text-slate-400">
                            <span className="font-medium text-slate-300">Fix: </span>
                            {item.remediation}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-4 font-mono text-[11px] text-slate-400">
                        {item.fileReferences.length > 0
                          ? item.fileReferences.join(', ')
                          : 'Project-wide'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Technical Findings */}
      {activeTab === 'issues' && (
        <section aria-label="Technical Issues" className="space-y-4">
          {/* Filter Controls */}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-[#111827] p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#0B0F17] p-1">
              {SEVERITY_OPTIONS.map((sev) => {
                const count =
                  sev === 'All'
                    ? report.technicalIssues.length
                    : stats.severityCounts[sev];
                const isSelected = severityFilter === sev;
                return (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sev} ({count})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label htmlFor="role-filter" className="sr-only">
                Filter by auditor role
              </label>
              <select
                id="role-filter"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as AuditorRole | 'All')}
                className="rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                {ROLE_OPTIONS.map((role) => (
                  <option key={role} value={role}>
                    {role === 'All' ? 'All Engineering Roles' : role}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search technical issues"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by file or keyword..."
                  className="w-full sm:w-56 rounded-lg border border-slate-800 bg-[#0B0F17] py-2 pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {filteredIssues.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-8 text-center text-sm text-slate-400">
              No technical issues match the active filters.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredIssues.map((issue) => (
                <article
                  key={issue.id}
                  className="rounded-xl border border-slate-800 bg-[#111827] p-5"
                >
                  <div className="flex flex-col gap-2 border-b border-slate-800/80 pb-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-semibold ${severityTextStyle(
                            issue.severity
                          )}`}
                        >
                          {issue.severity === 'Critical' || issue.severity === 'High' ? (
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Info className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{issue.severity}</span>
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400">{issue.role}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="inline-flex items-center gap-1 font-mono text-slate-300">
                          <FileCode className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                          {issue.filePath}
                          {issue.lineRange ? `:${issue.lineRange}` : ''}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-semibold text-slate-50">
                        {issue.title}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setFollowUpTarget({
                          responderRole: issue.role,
                          subtitle: `${issue.title} (${issue.filePath})`,
                          responderContext: `Issue: ${issue.title}\nSeverity: ${issue.severity}\nFile: ${issue.filePath}\nRisk: ${issue.riskExplanation}\nRecommendation: ${issue.recommendation}`,
                          suggestedPrompts: [
                            'Give me the complete refactored file or migration for this fix.',
                            'How do I write an automated test to prove this is fixed?',
                            'Are there any edge cases or side effects with this remediation?',
                          ],
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Ask {issue.role.split(' ')[0]}</span>
                    </button>
                  </div>

                  <div className="mt-3 grid gap-4 md:grid-cols-2 text-xs leading-relaxed">
                    <div>
                      <h4 className="font-semibold text-slate-300">Risk Explanation</h4>
                      <p className="mt-1 text-slate-400">{issue.riskExplanation}</p>
                    </div>
                    <div>
                      <h4 className="font-semibold text-slate-300">Recommended Fix</h4>
                      <p className="mt-1 text-slate-300">{issue.recommendation}</p>
                    </div>
                  </div>

                  {(issue.currentCodeSnippet || issue.fixedCodeSnippet) && (
                    <div className="mt-4 grid gap-3 lg:grid-cols-2">
                      {issue.currentCodeSnippet && (
                        <div className="rounded-lg border border-red-500/20 bg-[#0B0F17] overflow-hidden">
                          <div className="border-b border-slate-800 px-3 py-1.5 text-[11px] font-medium text-red-400">
                            Current Code
                          </div>
                          <pre className="overflow-x-auto p-3 font-mono text-xs text-slate-300">
                            <code>{issue.currentCodeSnippet}</code>
                          </pre>
                        </div>
                      )}

                      {issue.fixedCodeSnippet && (
                        <div className="rounded-lg border border-emerald-500/25 bg-[#0B0F17] overflow-hidden">
                          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
                            <span className="text-[11px] font-medium text-emerald-400">
                              Suggested Fix
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyFix(issue.id, issue.fixedCodeSnippet!)
                              }
                              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                            >
                              {copiedId === issue.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  <span>Copy Fix</span>
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="overflow-x-auto p-3 font-mono text-xs text-slate-200">
                            <code>{issue.fixedCodeSnippet}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      <FollowUpDrawer
        key={followUpTarget?.responderRole ?? 'closed'}
        target={followUpTarget}
        projectName={report.projectName}
        detectedDomain={report.detectedDomain}
        reportSummary={report.summary}
        files={files}
        onClose={() => setFollowUpTarget(null)}
      />
    </div>
  );
}
