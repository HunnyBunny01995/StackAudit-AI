import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogIn, LogOut, Play } from 'lucide-react';
import { TopNav, type WorkspaceSection } from './components/TopNav';
import { CodeInputPanel } from './components/CodeInputPanel';
import { CriteriaConfigPanel } from './components/CriteriaConfigPanel';
import { PersonaBuilderPanel } from './components/PersonaBuilderPanel';
import { AuditProgressStepper } from './components/AuditProgressStepper';
import { ReportDashboard } from './components/ReportDashboard';
import { RulebookLibraryPanel } from './components/RulebookLibraryPanel';
import { HistoryDiffPanel } from './components/HistoryDiffPanel';
import {
  BUILT_IN_RULEBOOKS,
  DEFAULT_PRESET_CRITERIA,
  SAMPLE_AUDIT_REPORT,
  SAMPLE_BASELINE_REPORT,
  SAMPLE_COIN_VAULT_FILES,
  SAMPLE_PERSONAS,
} from './data/sampleProjects';
import { auth, signInWithGoogle, signOutAccount } from './lib/firebase';
import {
  deleteSavedAudit,
  deleteTeamRulebook,
  listSavedAudits,
  listTeamRulebooks,
  saveAuditReport,
  saveTeamRulebook,
} from './lib/firestoreService';
import type {
  AuditProgressStep,
  AuditReport,
  AuditedFile,
  CustomRule,
  InputMode,
  PresetCriterion,
  TeamRulebook,
  UrlInspectionMetadata,
  UserPersona,
} from './types/audit';
import { exportReportToMarkdown } from './utils/markdownExport';

const INITIAL_PROGRESS_STEPS: AuditProgressStep[] = [
  {
    id: 'prepare',
    label: 'Codebase Unpacking & Indexing',
    detail: 'Filtering excluded artifacts and prioritizing schemas, routes, and components.',
    status: 'pending',
  },
  {
    id: 'security_arch',
    label: 'Security Engineer, Principal Architect & Database Lead',
    detail: 'Scanning OWASP Top 10, auth boundaries, indexes, queries, and scalability.',
    status: 'pending',
  },
  {
    id: 'qa_criteria',
    label: 'QA & Compliance Criteria Grader',
    detail: 'Grading toggled presets and custom rules strictly as PASS, FAIL, or PARTIAL.',
    status: 'pending',
  },
  {
    id: 'personas',
    label: 'Peer & Domain User Persona Agents',
    detail: 'Evaluating domain accuracy, UX friction, and missing industry features.',
    status: 'pending',
  },
  {
    id: 'synthesis',
    label: 'Executive Report Synthesis',
    detail: 'Computing category scores and compiling remediation patches.',
    status: 'pending',
  },
];

export default function App() {
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('workspace');

  // Firebase Auth & Cloud Library State
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [savedAudits, setSavedAudits] = useState<AuditReport[]>([]);
  const [savedRulebooks, setSavedRulebooks] = useState<TeamRulebook[]>([]);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);

  // Input & Source State
  const [inputMode, setInputMode] = useState<InputMode>('zip');
  const [projectName, setProjectName] = useState('');
  const [files, setFiles] = useState<AuditedFile[]>([]);
  const [filteredOutCount, setFilteredOutCount] = useState(0);
  const [urlMetadata, setUrlMetadata] = useState<UrlInspectionMetadata | undefined>(undefined);

  // Criteria State
  const [presets, setPresets] = useState<PresetCriterion[]>(DEFAULT_PRESET_CRITERIA);
  const [customRules, setCustomRules] = useState<CustomRule[]>([
    {
      id: 'default-custom-1',
      text: 'Verify all user routes check database ownership',
      source: 'manual',
    },
  ]);

  // Personas State
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [detectedDomain, setDetectedDomain] = useState<string | null>(null);

  // Execution & Report State
  const [isAuditing, setIsAuditing] = useState(false);
  const [progressSteps, setProgressSteps] = useState<AuditProgressStep[]>(INITIAL_PROGRESS_STEPS);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [report, setReport] = useState<AuditReport | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      handleLoadSampleReport();
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setAuthReady(true);

      if (!user) {
        setSavedAudits([]);
        setSavedRulebooks([]);
        return;
      }

      setIsLoadingCloud(true);
      try {
        const [auditsList, rulebooksList] = await Promise.all([
          listSavedAudits(user.uid),
          listTeamRulebooks(user.uid),
        ]);
        setSavedAudits(auditsList);
        setSavedRulebooks(rulebooksList);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to load saved workspace data.');
      } finally {
        setIsLoadingCloud(false);
      }
    });

    return unsubscribe;
  }, []);

  async function handleSignIn() {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.');
    }
  }

  async function handleSignOut() {
    setAuthError(null);
    try {
      await signOutAccount();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign out.');
    }
  }

  function handleLoadSampleProject() {
    setInputMode('paste');
    setProjectName('numisvault-app');
    setFiles(SAMPLE_COIN_VAULT_FILES);
    setFilteredOutCount(0);
    setUrlMetadata(undefined);
    setPersonas(SAMPLE_PERSONAS);
    setDetectedDomain('Numismatics & Collectible Asset Inventory');
    setAuditError(null);
  }

  function handleLoadSampleReport() {
    setProjectName('numisvault-app');
    setFiles(SAMPLE_COIN_VAULT_FILES);
    setPersonas(SAMPLE_PERSONAS);
    setDetectedDomain('Numismatics & Collectible Asset Inventory');
    setReport(SAMPLE_AUDIT_REPORT);
    setAuditError(null);
    setActiveSection('report');
  }

  function handleLoadSampleComparison() {
    setSavedAudits((prev) => {
      const next = [...prev];
      if (!next.some((r) => r.id === SAMPLE_AUDIT_REPORT.id)) {
        next.unshift(SAMPLE_AUDIT_REPORT);
      }
      if (!next.some((r) => r.id === SAMPLE_BASELINE_REPORT.id)) {
        next.push(SAMPLE_BASELINE_REPORT);
      }
      return next;
    });
    setActiveSection('history');
  }

  function handleNavigate(section: WorkspaceSection) {
    if (section === 'report' && !report) return;
    setActiveSection(section);

    if (section === 'workspace' || section === 'criteria' || section === 'personas') {
      const targetId =
        section === 'workspace'
          ? 'code-input-heading'
          : section === 'criteria'
            ? 'criteria-heading'
            : 'personas-heading';
      requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function handleTogglePreset(id: string) {
    setPresets((prev) =>
      prev.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
    );
  }

  function handleAddCustomRules(rules: string[], source: 'manual' | 'file') {
    const additions: CustomRule[] = rules.map((text, idx) => ({
      id: `rule-${Date.now()}-${idx}`,
      text,
      source,
    }));
    setCustomRules((prev) => [...prev, ...additions]);
  }

  function handleRemoveCustomRule(id: string) {
    setCustomRules((prev) => prev.filter((r) => r.id !== id));
  }

  function handleApplyRulebook(rulebook: TeamRulebook) {
    const enabledSet = new Set(rulebook.enabledPresetIds);
    setPresets((prev) =>
      prev.map((p) => ({
        ...p,
        enabled: enabledSet.has(p.id),
      }))
    );
    setCustomRules(rulebook.customRules);
    if (rulebook.personas.length > 0) {
      setPersonas(rulebook.personas);
    }
  }

  async function handleSaveCurrentRulebook(name: string, description: string) {
    if (!currentUser) {
      throw new Error('Sign in with Google to save rulebooks.');
    }
    const enabledPresetIds = presets.filter((p) => p.enabled).map((p) => p.id);
    const saved = await saveTeamRulebook(currentUser.uid, {
      name,
      description,
      enabledPresetIds,
      customRules,
      personas,
    });
    setSavedRulebooks((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
  }

  async function handleDeleteRulebook(id: string) {
    await deleteTeamRulebook(id);
    setSavedRulebooks((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleDeleteSavedAudit(id: string) {
    await deleteSavedAudit(id);
    setSavedAudits((prev) => prev.filter((a) => a.id !== id));
  }

  function handleExportMarkdown() {
    if (!report) return;
    const md = exportReportToMarkdown(report);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = report.projectName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    link.href = url;
    link.download = `${safeName || 'stackaudit'}-report.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleRunAudit() {
    setAuditError(null);
    if (files.length === 0) {
      setAuditError(
        'Load a ZIP archive, inspect a URL/repo, paste files, or load the sample project before running an audit.'
      );
      return;
    }

    setIsAuditing(true);
    setProgressSteps(INITIAL_PROGRESS_STEPS.map((s) => ({ ...s, status: 'pending' })));
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const enabledPresets = presets
        .filter((p) => p.enabled)
        .map((p) => ({ id: p.id, label: p.label, description: p.description }));

      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: projectName.trim() || 'Submitted Application',
          sourceType: inputMode,
          files,
          filteredOutCount,
          presetCriteria: enabledPresets,
          customRules: customRules.map((r) => ({ id: r.id, text: r.text })),
          personas,
          urlMetadata,
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Audit request failed (${res.status}).`);
      }

      if (!res.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedReport: AuditReport | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const dataLine = rawEvent
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (!dataLine) continue;

          const parsed = JSON.parse(dataLine.slice(6)) as {
            type: 'progress' | 'report' | 'error';
            payload: unknown;
          };

          if (parsed.type === 'progress') {
            const p = parsed.payload as {
              stepId: string;
              status: 'active' | 'done';
              detail?: string;
            };
            setProgressSteps((prev) =>
              prev.map((step) =>
                step.id === p.stepId
                  ? {
                      ...step,
                      status: p.status,
                      detail: p.detail ?? step.detail,
                    }
                  : step
              )
            );
          } else if (parsed.type === 'error') {
            const errPayload = parsed.payload as { message?: string };
            throw new Error(errPayload.message || 'Audit execution error.');
          } else if (parsed.type === 'report') {
            receivedReport = parsed.payload as AuditReport;
          }
        }
      }

      if (!receivedReport) {
        throw new Error('Audit stream closed before producing a final report.');
      }

      let persistedReport = receivedReport;
      if (currentUser) {
        try {
          persistedReport = await saveAuditReport(currentUser.uid, receivedReport);
          setSavedAudits((prev) => [
            persistedReport,
            ...prev.filter((item) => item.id !== persistedReport.id),
          ]);
        } catch {
          // Surface report even if optional history persistence encounters a quota/auth warning
        }
      }

      setReport(persistedReport);
      setActiveSection('report');
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Audit failed.');
      setProgressSteps((prev) =>
        prev.map((s) => (s.status === 'active' ? { ...s, status: 'error' } : s))
      );
    } finally {
      setIsAuditing(false);
    }
  }

  const enabledPresetCount = presets.filter((p) => p.enabled).length;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100">
      <TopNav
        activeSection={activeSection}
        onNavigate={handleNavigate}
        hasReport={Boolean(report)}
        onExportMarkdown={handleExportMarkdown}
        onLoadSampleReport={handleLoadSampleReport}
      />

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {authError && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
          >
            {authError}
          </div>
        )}

        {isAuditing ? (
          <AuditProgressStepper
            steps={progressSteps}
            projectName={projectName.trim() || 'Submitted Application'}
          />
        ) : activeSection === 'history' ? (
          <HistoryDiffPanel
            userEmail={currentUser?.email ?? null}
            isAuthReady={authReady}
            onSignIn={() => void handleSignIn()}
            savedAudits={savedAudits}
            isLoading={isLoadingCloud}
            activeReport={report}
            onOpenReport={(chosen) => {
              setReport(chosen);
              setActiveSection('report');
            }}
            onDeleteAudit={handleDeleteSavedAudit}
            onLoadSampleComparison={handleLoadSampleComparison}
          />
        ) : activeSection === 'report' && report ? (
          <ReportDashboard
            report={report}
            files={files}
            onExportMarkdown={handleExportMarkdown}
            onCompareHistory={() => setActiveSection('history')}
            onBackToWorkspace={() => setActiveSection('workspace')}
          />
        ) : (
          <div className="space-y-6">
            {/* Workspace Intro & Primary Launch Bar */}
            <section className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-3xl">
                <h1 className="text-2xl font-semibold tracking-tight text-slate-50 sm:text-3xl">
                  Full-Stack Engineering, Security & Persona Audit Studio
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                  Run your codebase or live URL through an Application Security Engineer, Principal Architect, Database Lead, QA Criteria Grader, and domain-specific User Personas.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <div className="text-xs text-slate-400 tabular-nums">
                  <span>{files.length} files</span>
                  <span aria-hidden="true"> · </span>
                  <span>{enabledPresetCount + customRules.length} rules</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {personas.length > 0 ? `${personas.length} personas` : 'Auto-personas'}
                  </span>
                </div>

                {authReady && (
                  currentUser ? (
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign Out ({currentUser.email?.split('@')[0]})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSignIn()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign In</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={handleRunAudit}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-400"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Run Full Audit</span>
                </button>
              </div>
            </section>

            {auditError && (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>{auditError}</span>
                <button
                  type="button"
                  onClick={handleLoadSampleReport}
                  className="rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 font-semibold text-red-100 hover:bg-red-500/30 whitespace-nowrap shrink-0"
                >
                  Explore Sample Audit Report
                </button>
              </div>
            )}

            <CodeInputPanel
              inputMode={inputMode}
              onInputModeChange={setInputMode}
              projectName={projectName}
              onProjectNameChange={setProjectName}
              files={files}
              filteredOutCount={filteredOutCount}
              urlMetadata={urlMetadata}
              onFilesLoaded={({
                projectName: nextName,
                sourceType,
                files: nextFiles,
                filteredOutCount: nextExcluded,
                urlMetadata: nextMeta,
              }) => {
                setProjectName(nextName);
                setInputMode(sourceType);
                setFiles(nextFiles);
                setFilteredOutCount(nextExcluded);
                setUrlMetadata(nextMeta);
                setAuditError(null);
              }}
              onLoadSampleProject={handleLoadSampleProject}
            />

            <RulebookLibraryPanel
              userEmail={currentUser?.email ?? null}
              isAuthReady={authReady}
              onSignIn={() => void handleSignIn()}
              builtInRulebooks={BUILT_IN_RULEBOOKS}
              savedRulebooks={savedRulebooks}
              isLoading={isLoadingCloud}
              onApplyRulebook={handleApplyRulebook}
              onSaveCurrentRulebook={handleSaveCurrentRulebook}
              onDeleteRulebook={handleDeleteRulebook}
            />

            <CriteriaConfigPanel
              presets={presets}
              onTogglePreset={handleTogglePreset}
              customRules={customRules}
              onAddCustomRules={handleAddCustomRules}
              onRemoveCustomRule={handleRemoveCustomRule}
            />

            <PersonaBuilderPanel
              projectName={projectName}
              files={files}
              urlMetadata={urlMetadata}
              personas={personas}
              detectedDomain={detectedDomain}
              onSetPersonas={(nextPersonas, domain) => {
                setPersonas(nextPersonas);
                if (domain) setDetectedDomain(domain);
              }}
              onAddPersona={(persona) => setPersonas((prev) => [...prev, persona])}
              onRemovePersona={(id) =>
                setPersonas((prev) => prev.filter((p) => p.id !== id))
              }
            />

            {/* Bottom Launch Action */}
            <div className="flex items-center justify-end border-t border-slate-800/80 pt-5">
              <button
                type="button"
                onClick={handleRunAudit}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-400"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Run Multi-Agent Audit</span>
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
