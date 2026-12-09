import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import type { AuditProgressStep } from '../types/audit';

interface AuditProgressStepperProps {
  steps: AuditProgressStep[];
  projectName: string;
}

export function AuditProgressStepper({ steps, projectName }: AuditProgressStepperProps) {
  return (
    <section
      aria-live="polite"
      aria-labelledby="audit-progress-title"
      className="mx-auto max-w-3xl rounded-xl border border-slate-800 bg-[#111827] p-6 sm:p-8"
    >
      <div className="border-b border-slate-800 pb-4">
        <h2 id="audit-progress-title" className="text-lg font-semibold text-slate-50">
          Multi-Disciplinary Audit in Progress
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Reviewing <span className="font-medium text-slate-200">{projectName}</span> across engineering, compliance, and peer user agents.
        </p>
      </div>

      <ol className="mt-6 space-y-4">
        {steps.map((step) => {
          return (
            <li
              key={step.id}
              className={`flex items-start gap-3.5 rounded-lg border p-4 transition-colors ${
                step.status === 'active'
                  ? 'border-blue-500/40 bg-blue-500/10'
                  : step.status === 'done'
                    ? 'border-emerald-500/25 bg-emerald-500/5'
                    : step.status === 'error'
                      ? 'border-red-500/40 bg-red-500/10'
                      : 'border-slate-800 bg-[#0B0F17]/70'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {step.status === 'active' && (
                  <Loader2 className="h-5 w-5 animate-spin text-blue-400" aria-hidden="true" />
                )}
                {step.status === 'done' && (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                )}
                {step.status === 'error' && (
                  <XCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
                )}
                {step.status === 'pending' && (
                  <Circle className="h-5 w-5 text-slate-600" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-100">{step.label}</span>
                  <span className="text-xs font-medium text-slate-400">
                    {step.status === 'active'
                      ? 'Running'
                      : step.status === 'done'
                        ? 'Complete'
                        : step.status === 'error'
                          ? 'Failed'
                          : 'Queued'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
