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
import {
  auth,
  getGoogleRedirectResult,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutAccount,
} from './lib/firebase';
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
import { resolveRulebookSaveTarget } from './utils/rulebookSave';
import { apiFetch, getVisitorLlmConfig, saveVisitorLlmConfig, withVisitorLlm } from './lib/apiClient';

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
  const [activeRulebookId, setActiveRulebookId] = useState<string | null>(null);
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

  // Bring-your-own-key State (visitor LLM key, session storage only)
  const [llmProvider, setLlmProvider] = useState(() => getVisitorLlmConfig()?.provider ?? 'groq');
  const [llmApiKey, setLlmApiKey] = useState(() => getVisitorLlmConfig()?.apiKey ?? '');
  const [llmModel, setLlmModel] = useState(() => getVisitorLlmConfig()?.model ?? '');

  function handleSaveLlmKey() {
    if (llmApiKey.trim().length < 8) {
      setAuditError('Enter a full API key (at least 8 characters) to use the AI panel with your own key.');
      return;
    }
    saveVisitorLlmConfig({
      provider: llmProvider,
      apiKey: llmApiKey.trim(),
      model: llmModel.trim() || undefined,
    });
    setAuditError(null);
  }

  function handleClearLlmKey() {
    saveVisitorLlmConfig(null);
    setLlmApiKey('');
    setLlmModel('');
  }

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

  // The redirect sign-in reloads the page, so stash the workspace
  // (imported files, criteria, personas) and restore it on return —
  // otherwise an imported APK/ZIP would vanish mid-sign-in.
  const WORKSPACE_STASH_KEY = 'stackaudit-workspace-before-signin';

  function stashWorkspace() {
    try {
      sessionStorage.setItem(
        WORKSPACE_STASH_KEY,
        JSON.stringify({
          inputMode,
          projectName,
          files,
          filteredOutCount,
          presets,
          customRules,
          personas,
          detectedDomain,
        })
      );
    } catch {
      // Too large to stash — sign-in still proceeds; files can be re-imported.
    }
  }

  useEffect(() => {
    // Restore workspace after a redirect sign-in, and surface any
    // redirect error in plain words.
    try {
      const raw = sessionStorage.getItem(WORKSPACE_STASH_KEY);
      if (raw) {
        sessionStorage.removeItem(WORKSPACE_STASH_KEY);
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.files) && saved.files.length > 0) {
          setInputMode(saved.inputMode ?? 'zip');
          setProjectName(saved.projectName ?? '');
          setFiles(saved.files);
          setFilteredOutCount(saved.filteredOutCount ?? 0);
          if (Array.isArray(saved.presets)) setPresets(saved.presets);
          if (Array.isArray(saved.customRules)) setCustomRules(saved.customRules);
          if (Array.isArray(saved.personas)) setPersonas(saved.personas);
          setDetectedDomain(saved.detectedDomain ?? null);
        }
      }
    } catch {
      // Corrupt stash — ignore and start clean.
    }
    getGoogleRedirectResult().catch(() => {
      setAuthError(
        'Sign-in hit a snag and did not finish. Tap Sign In to try again. If it keeps happening, the app needs a fix, not you.'
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSignIn() {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code.includes('popup-closed') ||
        code.includes('popup-blocked') ||
        code.includes('cancelled') ||
        code.includes('internal-error')
      ) {
        // Popup opened and closed itself (mobile browsers do this).
        // Fall back to full-page redirect sign-in, keeping the workspace.
        stashWorkspace();
        setAuthError('The sign-in window did not stick — switching to full-page sign-in…');
        await signInWithGoogleRedirect();
      } else if (code.includes('unauthorized-domain')) {
        setAuthError(
          'Sign-in is blocked because this site address is not on the Firebase authorized-domains list yet. The app needs a settings fix, not you.'
        );
      } else {
        setAuthError(
          'Sign-in hit a snag and did not finish. Wait a few seconds and tap Sign In again. If it keeps happening, the app needs a fix, not you.'
        );
      }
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
    setActiveRulebookId(rulebook.isBuiltIn ? null : rulebook.id);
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

  async function handleSaveCurrentRulebook(
    name: string,
    description: string
  ): Promise<'created' | 'updated'> {
    if (!currentUser) {
      throw new Error('Sign in with Google to save rulebooks.');
    }
    const enabledPresetIds = presets.filter((p) => p.enabled).map((p) => p.id);
    // Saving under an existing rulebook's name updates that rulebook
    // instead of minting a duplicate every time.
    const target = resolveRulebookSaveTarget(savedRulebooks, name, activeRulebookId);
    const saved = await saveTeamRulebook(currentUser.uid, {
      id: target.id,
      name,
      description,
      enabledPresetIds,
      customRules,
      personas,
    });
    setSavedRulebooks((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
    setActiveRulebookId(saved.id);
    return target.isUpdate ? 'updated' : 'created';
  }

  async function handleDeleteRulebook(id: string) {
    await deleteTeamRulebook(id);
    setSavedRulebooks((prev) => prev.filter((r) => r.id !== id));
    setActiveRulebookId((prev) => (prev === id ? null : prev));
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

      const res = await apiFetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          withVisitorLlm({
            projectName: projectName.trim() || 'Submitted Application',
            sourceType: inputMode,
            files,
            filteredOutCount,
            presetCriteria: enabledPresets,
            customRules: customRules.map((r) => ({ id: r.id, text: r.text })),
            personas,
            urlMetadata,
          })
        ),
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

            {/* AI Panel Key — optional. Without a key (yours or the server's),
                audits run with deterministic static rules and cost nothing. */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5">
              <h2 className="text-sm font-semibold text-slate-100">AI panel — use your own key (optional)</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                The full AI audit panel needs a language-model key. Bring your own — Groq (free tier, no card),
                OpenRouter free models (no card), or any OpenAI-compatible key. Your key is kept in this tab only,
                sent with each audit request, and never stored on the server. Without a key, audits still run with
                static rules and cost nothing. Details in PROVIDERS.md.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Provider
                  <select
                    value={llmProvider}
                    onChange={(e) => setLlmProvider(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-100"
                  >
                    <option value="groq">Groq (free tier)</option>
                    <option value="openrouter">OpenRouter (free models)</option>
                    <option value="openai-compatible">Other OpenAI-compatible</option>
                    <option value="gemini">Google Gemini</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300 sm:flex-1">
                  API key
                  <input
                    type="password"
                    value={llmApiKey}
                    onChange={(e) => setLlmApiKey(e.target.value)}
                    placeholder="Paste your key here — kept in this tab only"
                    autoComplete="off"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Model (optional)
                  <input
                    type="text"
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    placeholder="Default for provider"
                    autoComplete="off"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveLlmKey}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500"
                  >
                    Save key for this tab
                  </button>
                  <button
                    type="button"
                    onClick={handleClearLlmKey}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    Clear key
                  </button>
                </div>
              </div>
              {getVisitorLlmConfig() && (
                <p className="mt-2 text-xs text-emerald-300">
                  A key is saved for this tab (provider: {getVisitorLlmConfig()?.provider}). Audits will use it instead of the server key.
                </p>
              )}
            </section>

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
