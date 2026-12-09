import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { LiveDomTelemetry } from '../types/audit';

interface LiveTelemetryCardProps {
  telemetry: LiveDomTelemetry;
}

export function LiveTelemetryCard({ telemetry }: LiveTelemetryCardProps) {
  const a11yFlags =
    telemetry.unlabeledInputCount +
    telemetry.missingAltCount +
    telemetry.emptyButtonOrLinkCount +
    (telemetry.hasMainLandmark ? 0 : 1);

  return (
    <div className="mt-4 rounded-xl border border-slate-800 bg-[#0B0F17] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <h3 className="text-xs font-semibold text-slate-200">
          Live URL DOM, Accessibility & Performance Telemetry
        </h3>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          {(telemetry.htmlBytes / 1024).toFixed(1)} KB HTML · {telemetry.externalScriptsCount} scripts ·{' '}
          {telemetry.stylesheetCount} stylesheets
        </span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="rounded-lg border border-slate-800/80 bg-[#111827] p-3">
          <div className="text-slate-400">Accessibility Checks</div>
          <div className="mt-1.5 flex items-center gap-1.5 font-mono font-semibold tabular-nums">
            {a11yFlags === 0 ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            )}
            <span className={a11yFlags === 0 ? 'text-emerald-400' : 'text-amber-300'}>
              {a11yFlags === 0 ? 'No baseline flags' : `${a11yFlags} baseline gaps`}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {telemetry.unlabeledInputCount} unlabeled inputs · {telemetry.missingAltCount} missing alt ·{' '}
            {telemetry.emptyButtonOrLinkCount} empty controls
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#111827] p-3">
          <div className="text-slate-400">Landmarks & Headings</div>
          <div className="mt-1.5 font-mono font-semibold text-slate-100 tabular-nums">
            {telemetry.h1Count} H1 · {telemetry.hasMainLandmark ? '<main> OK' : 'No <main>'}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {telemetry.hasNavLandmark ? '<nav> present' : 'Missing <nav>'} ·{' '}
            {telemetry.hasHeaderLandmark ? '<header> present' : 'Missing <header>'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#111827] p-3">
          <div className="text-slate-400">Mobile Viewport & Perf</div>
          <div className="mt-1.5 font-mono font-semibold text-slate-100 tabular-nums">
            {telemetry.hasViewportMeta ? 'Viewport OK' : 'Missing Viewport'} ·{' '}
            {telemetry.headBlockingScriptsCount} blocking
          </div>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {telemetry.blocksZoom ? 'Zoom disabled (a11y risk)' : 'Pinch-zoom enabled'} ·{' '}
            {telemetry.fixedLargeWidthHints} fixed-width styles
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#111827] p-3">
          <div className="text-slate-400">Security Headers</div>
          <div className="mt-1.5 flex items-center gap-1.5 font-mono font-semibold tabular-nums">
            {telemetry.missingSecurityHeaders.length === 0 ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            )}
            <span className="text-slate-100">
              {telemetry.securityHeadersPresent.length} /{' '}
              {telemetry.securityHeadersPresent.length + telemetry.missingSecurityHeaders.length} present
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 truncate">
            {telemetry.missingSecurityHeaders.length > 0
              ? `Missing: ${telemetry.missingSecurityHeaders.slice(0, 3).join(', ')}`
              : 'All standard headers detected'}
          </p>
        </div>
      </div>
    </div>
  );
}
