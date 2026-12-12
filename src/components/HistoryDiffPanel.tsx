import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  GitCompare,
  LogIn,
  TrendingDown,
  TrendingUp,
  Trash2,
} from 'lucide-react';
import type { AuditReport } from '../types/audit';
import { diffAuditReports } from '../utils/auditDiff';

interface HistoryDiffPanelProps {
  userEmail: string | null;
  isAuthReady: boolean;
  onSignIn: () => void;
  savedAudits: AuditReport[];
  isLoading: boolean;
  activeReport: AuditReport | null;
  onOpenReport: (report: AuditReport) => void;
  onDeleteAudit: (id: string) => Promise<void>;
  onLoadSampleComparison: () => void;
}

function DeltaBadge({ value, unit = '' }: { value: number; unit?: string }) {
  if (value > 0) {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
        <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
        +{value}
        {unit}
      </span>
    );
  }
  if (value < 0) {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-red-400 tabular-nums">
        <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
        {value}
        {unit}
      </span>
    );
  }
  return (
    <span className="font-mono text-xs text-slate-400 tabular-nums">0{unit}</span>
  );
}

export function HistoryDiffPanel({
  userEmail,
  isAuthReady,
  onSignIn,
  savedAudits,
  isLoading,
  activeReport,
  onOpenReport,
  onDeleteAudit,
  onLoadSampleComparison,
}: HistoryDiffPanelProps) {
  const [baselineId, setBaselineId] = useState<string>('');
  const [currentId, setCurrentId] = useState<string>('');

  const availableReports = useMemo(() => {
    const map = new Map<string, AuditReport>();
    if (activeReport) {
      map.set(activeReport.id, activeReport);
    }
    for (const item of savedAudits) {
      map.set(item.id, item);
    }
    return Array.from(map.values());
  }, [activeReport, savedAudits]);

  const resolvedCurrent =
    availableReports.find((r) => r.id === currentId) ?? availableReports[0] ?? null;
  const resolvedBaseline =
    availableReports.find((r) => r.id === baselineId) ?? availableReports[1] ?? null;

  const diff = useMemo(() => {
    if (!resolvedBaseline || !resolvedCurrent || resolvedBaseline.id === resolvedCurrent.id) {
      return null;
    }
    return diffAuditReports(resolvedBaseline, resolvedCurrent);
  }, [resolvedBaseline, resolvedCurrent]);

  return (
    <div className="space-y-6">
      {/* Saved Audits Library */}
      <section
        aria-labelledby="history-heading"
        className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-3 border-b border-slate-800 pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 id="history-heading" className="text-xl font-semibold text-slate-50">
              Saved Audit History & Re-Audit Diffing
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Review past runs saved to your account and compare any baseline audit against a newer re-audit to verify resolved issues and score gains.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onLoadSampleComparison}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Demo Diff (v0.9 vs Current)</span>
            </button>

            {isAuthReady && !userEmail && (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign in to Sync History</span>
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Loading saved audits...
          </div>
        ) : availableReports.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-slate-800 bg-[#0B0F17]/70 p-8 text-center">
            <p className="text-sm text-slate-300">No saved audits yet.</p>
            <p className="mt-1 text-xs text-slate-400">
              Sign in with Google and run an audit to save reports automatically, or click Demo Diff above to inspect a baseline comparison.
            </p>
          </div>
        ) : (
          <div className="mt-5 overflow-x-auto rounded-lg border border-slate-800 bg-[#0B0F17]">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Project</th>
                  <th className="px-4 py-3 font-medium">Domain</th>
                  <th className="px-4 py-3 font-medium text-right">Health</th>
                  <th className="px-4 py-3 font-medium text-right">Security</th>
                  <th className="px-4 py-3 font-medium text-right">UX</th>
                  <th className="px-4 py-3 font-medium">Audited</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {availableReports.map((item) => {
                  const isSavedInDb = savedAudits.some((s) => s.id === item.id);
                  return (
                    <tr key={item.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-medium text-slate-100 whitespace-nowrap">
                        {item.projectName}
                      </td>
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                        {item.detectedDomain}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-100 tabular-nums">
                        {item.overallHealthScore}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-200 tabular-nums">
                        {item.securityScore}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-200 tabular-nums">
                        {item.userReadinessScore}
                      </td>
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                        {new Date(item.auditedAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenReport(item)}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                          >
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            <span>Open</span>
                          </button>
                          {isSavedInDb && (
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Delete the saved audit for "${item.projectName}"? This cannot be undone.`
                                  )
                                ) {
                                  void onDeleteAudit(item.id);
                                }
                              }}
                              aria-label={`Delete saved audit ${item.projectName}`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Re-Audit Diff Comparison */}
      {availableReports.length >= 2 && (
        <section
          aria-labelledby="diff-heading"
          className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
        >
          <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 id="diff-heading" className="text-lg font-semibold text-slate-50">
                Re-Audit Diff Comparison
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Compare an earlier baseline run against a newer audit to verify fixes and track regressions.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="baseline-select" className="block text-[11px] font-medium text-slate-400">
                  Baseline (Before)
                </label>
                <select
                  id="baseline-select"
                  value={resolvedBaseline?.id ?? ''}
                  onChange={(e) => setBaselineId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200"
                >
                  {availableReports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.projectName} ({r.overallHealthScore}/100)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="current-select" className="block text-[11px] font-medium text-slate-400">
                  Re-Audit (After)
                </label>
                <select
                  id="current-select"
                  value={resolvedCurrent?.id ?? ''}
                  onChange={(e) => setCurrentId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs text-slate-200"
                >
                  {availableReports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.projectName} ({r.overallHealthScore}/100)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {!diff ? (
            <p className="mt-4 text-xs text-slate-400">
              Select two distinct audit runs above to compare changes.
            </p>
          ) : (
            <div className="mt-5 space-y-6">
              {/* Score Deltas */}
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                  <div className="text-xs text-slate-400">Overall Health Delta</div>
                  <div className="mt-1.5">
                    <DeltaBadge value={diff.overallHealthDelta} unit=" pts" />
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                  <div className="text-xs text-slate-400">Security Delta</div>
                  <div className="mt-1.5">
                    <DeltaBadge value={diff.securityDelta} unit=" pts" />
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                  <div className="text-xs text-slate-400">User Readiness Delta</div>
                  <div className="mt-1.5">
                    <DeltaBadge value={diff.userReadinessDelta} unit=" pts" />
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                  <div className="text-xs text-slate-400">Persona Rating Delta</div>
                  <div className="mt-1.5">
                    <DeltaBadge value={diff.avgPersonaRatingDelta} unit=" ★" />
                  </div>
                </div>
              </div>

              {/* Criteria Transitions */}
              {diff.criteriaTransitions.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-slate-200">Criteria Grade Changes</h3>
                  <div className="mt-2.5 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0B0F17]">
                    {diff.criteriaTransitions.map((t) => (
                      <div
                        key={t.criterionName}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                      >
                        <span className="font-medium text-slate-200">{t.criterionName}</span>
                        <div className="flex items-center gap-2 font-mono">
                          <span className="text-slate-400">{t.fromGrade}</span>
                          <ArrowRight className="h-3 w-3 text-slate-500" aria-hidden="true" />
                          <span
                            className={
                              t.direction === 'improved'
                                ? 'text-emerald-400 font-semibold'
                                : t.direction === 'regressed'
                                  ? 'text-red-400 font-semibold'
                                  : 'text-slate-300'
                            }
                          >
                            {t.toGrade}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Resolved vs New vs Persisting Issues */}
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="rounded-lg border border-emerald-500/20 bg-[#0B0F17] p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Resolved Issues ({diff.resolvedIssues.length})</span>
                  </div>
                  <ul className="mt-3 space-y-2 text-xs text-slate-300">
                    {diff.resolvedIssues.length === 0 ? (
                      <li className="text-slate-500">None resolved between runs.</li>
                    ) : (
                      diff.resolvedIssues.map((iss) => (
                        <li key={iss.id} className="border-b border-slate-800/70 pb-2 last:border-0">
                          <div className="font-medium text-slate-100">{iss.title}</div>
                          <div className="font-mono text-[11px] text-slate-500">{iss.filePath}</div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                <div className="rounded-lg border border-red-500/20 bg-[#0B0F17] p-4">
                  <div className="text-xs font-semibold text-red-400">
                    New / Regressed Issues ({diff.newIssues.length})
                  </div>
                  <ul className="mt-3 space-y-2 text-xs text-slate-300">
                    {diff.newIssues.length === 0 ? (
                      <li className="text-slate-500">No new regressions detected.</li>
                    ) : (
                      diff.newIssues.map((iss) => (
                        <li key={iss.id} className="border-b border-slate-800/70 pb-2 last:border-0">
                          <div className="font-medium text-slate-100">{iss.title}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {iss.severity} · {iss.filePath}
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4">
                  <div className="text-xs font-semibold text-slate-300">
                    Still Open ({diff.persistingIssues.length})
                  </div>
                  <ul className="mt-3 space-y-2 text-xs text-slate-300">
                    {diff.persistingIssues.length === 0 ? (
                      <li className="text-slate-500">Zero persisting issues.</li>
                    ) : (
                      diff.persistingIssues.map((iss) => (
                        <li key={iss.id} className="border-b border-slate-800/70 pb-2 last:border-0">
                          <div className="font-medium text-slate-200">{iss.title}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {iss.severity} · {iss.filePath}
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
