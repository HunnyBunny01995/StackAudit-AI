import { Download, ShieldCheck } from 'lucide-react';

export type WorkspaceSection =
  | 'workspace'
  | 'criteria'
  | 'personas'
  | 'history'
  | 'report';

interface TopNavProps {
  activeSection: WorkspaceSection;
  onNavigate: (section: WorkspaceSection) => void;
  hasReport: boolean;
  onExportMarkdown: () => void;
  onLoadSampleReport: () => void;
}

export function TopNav({
  activeSection,
  onNavigate,
  hasReport,
  onExportMarkdown,
  onLoadSampleReport,
}: TopNavProps) {
  const navItems: Array<{ id: WorkspaceSection; label: string; disabled?: boolean }> = [
    { id: 'workspace', label: 'Codebase' },
    { id: 'criteria', label: 'Criteria' },
    { id: 'personas', label: 'Personas' },
    { id: 'history', label: 'History & Diff' },
    { id: 'report', label: 'Audit Report', disabled: !hasReport },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0B0F17]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:gap-8 lg:px-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('workspace')}
          className="flex items-center gap-2.5 text-left text-lg font-semibold tracking-tight text-slate-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 rounded-md"
        >
          <ShieldCheck className="h-5 w-5 text-blue-500 shrink-0" aria-hidden="true" />
          <span>StackAudit AI</span>
        </button>

        {/* Zone 2: Navigation Links */}
        <nav
          aria-label="Primary workspace navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => onNavigate(item.id)}
                className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 rounded-sm ${
                  item.disabled
                    ? 'cursor-not-allowed text-slate-600'
                    : isActive
                      ? 'text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-blue-500"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          {hasReport && activeSection === 'report' ? (
            <button
              type="button"
              onClick={onExportMarkdown}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Markdown</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLoadSampleReport}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              <span>View Sample Report</span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Secondary Navigation Row */}
      <nav
        aria-label="Mobile workspace navigation"
        className="flex md:hidden items-center justify-between gap-1 overflow-x-auto border-t border-slate-800/70 px-3 py-2"
      >
        {navItems.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => onNavigate(item.id)}
              className={`rounded-md px-2 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                item.disabled
                  ? 'text-slate-600'
                  : isActive
                    ? 'bg-slate-800 text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
