import React, { useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2, UserCheck, Users } from 'lucide-react';
import type { AuditedFile, PersonaType, UrlInspectionMetadata, UserPersona } from '../types/audit';
import { apiFetch, withVisitorLlm } from '../lib/apiClient';

interface PersonaBuilderPanelProps {
  projectName: string;
  files: AuditedFile[];
  urlMetadata?: UrlInspectionMetadata;
  personas: UserPersona[];
  detectedDomain: string | null;
  onSetPersonas: (personas: UserPersona[], domain?: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onRemovePersona: (id: string) => void;
}

export function PersonaBuilderPanel({
  projectName,
  files,
  urlMetadata,
  personas,
  detectedDomain,
  onSetPersonas,
  onAddPersona,
  onRemovePersona,
}: PersonaBuilderPanelProps) {
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [personaType, setPersonaType] = useState<PersonaType>('custom');
  const [background, setBackground] = useState('');
  const [focusText, setFocusText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  async function handleAutoDetect() {
    setDetectError(null);
    if (files.length === 0) {
      setDetectError('Load codebase files or inspect a URL first so StackAudit AI can detect your domain.');
      return;
    }

    setIsDetecting(true);
    try {
      const res = await apiFetch('/api/personas/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          withVisitorLlm({
            projectName: projectName || 'Submitted App',
            files,
            urlMetadata,
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to detect domain personas.');
      }
      const detectedList = (data.personas ?? []) as UserPersona[];
      // Preserve any custom manual personas the user already added
      const manualExisting = personas.filter((p) => !p.autoDetected);
      onSetPersonas([...detectedList, ...manualExisting], data.detectedDomain);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : 'Unable to auto-detect personas.');
    } finally {
      setIsDetecting(false);
    }
  }

  function handleCreatePersona(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!name.trim() || !roleTitle.trim()) {
      setFormError('Enter both a persona name and role/perspective title.');
      return;
    }

    const focusList = focusText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const newPersona: UserPersona = {
      id: `custom-persona-${Date.now()}`,
      name: name.trim(),
      roleTitle: roleTitle.trim(),
      type: personaType,
      background:
        background.trim() ||
        `Evaluates the application strictly from the perspective of a ${roleTitle.trim()}.`,
      evaluationFocus:
        focusList.length > 0
          ? focusList
          : ['Domain accuracy & trust', 'End-to-end UX friction', 'Missing domain features'],
      autoDetected: false,
    };

    onAddPersona(newPersona);
    setName('');
    setRoleTitle('');
    setBackground('');
    setFocusText('');
  }

  return (
    <section
      aria-labelledby="personas-heading"
      className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-4 border-b border-slate-800/90 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="personas-heading" className="text-lg font-semibold text-slate-50">
            03. Peer & Domain User Persona Simulation
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Simulate real-world end users and industry specialists evaluating domain accuracy, UX friction, and missing features.
          </p>
          {detectedDomain && (
            <p className="mt-1.5 text-xs text-blue-300">
              Detected Domain: <span className="font-medium text-slate-100">{detectedDomain}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleAutoDetect}
          disabled={isDetecting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-400"
        >
          {isDetecting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{isDetecting ? 'Detecting Domain...' : 'Auto-Detect Domain Personas'}</span>
        </button>
      </div>

      {detectError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300"
        >
          {detectError}
        </div>
      )}

      {/* Active Persona Cards */}
      <div className="mt-5">
        {personas.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#0B0F17]/60 px-6 py-8 text-center">
            <Users className="mx-auto h-6 w-6 text-slate-500" aria-hidden="true" />
            <p className="mt-2.5 text-sm text-slate-300">
              No personas configured yet.
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Click Auto-Detect Domain Personas above (or add one manually below). If left empty, StackAudit AI will auto-generate 2–3 domain personas when the audit runs.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {personas.map((persona) => (
              <article
                key={persona.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0B0F17] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-100 truncate">
                        {persona.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-blue-400">{persona.roleTitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Remove the persona "${persona.name}"?`)) {
                          onRemovePersona(persona.id);
                        }
                      }}
                      aria-label={`Remove persona ${persona.name}`}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-red-400 transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
                    <UserCheck className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>
                      {persona.type === 'domain_expert'
                        ? 'Domain Specialist'
                        : persona.type === 'everyday_user'
                          ? 'Everyday User'
                          : 'Custom Reviewer'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{persona.autoDetected ? 'Auto-detected' : 'Custom'}</span>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-slate-300">
                    {persona.background}
                  </p>
                </div>

                {persona.evaluationFocus.length > 0 && (
                  <div className="mt-3 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400">
                    <span className="font-medium text-slate-300">Focus: </span>
                    {persona.evaluationFocus.join(' · ')}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Manual Persona Builder */}
      <form
        onSubmit={handleCreatePersona}
        className="mt-6 rounded-xl border border-slate-800 bg-[#0B0F17]/80 p-4"
      >
        <h3 className="text-sm font-medium text-slate-200">Manual Persona Builder</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="persona-name" className="block text-xs font-medium text-slate-400">
              Persona Name
            </label>
            <input
              id="persona-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Elena Vance"
              className="mt-1 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="persona-role" className="block text-xs font-medium text-slate-400">
              Role / Perspective
            </label>
            <input
              id="persona-role"
              type="text"
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              placeholder="e.g. Skeptical first-time buyer"
              className="mt-1 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="persona-type" className="block text-xs font-medium text-slate-400">
              Reviewer Type
            </label>
            <select
              id="persona-type"
              value={personaType}
              onChange={(e) => setPersonaType(e.target.value as PersonaType)}
              className="mt-1 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              <option value="domain_expert">Domain Specialist</option>
              <option value="everyday_user">Everyday End User</option>
              <option value="custom">Custom Perspective</option>
            </select>
          </div>

          <div>
            <label htmlFor="persona-focus" className="block text-xs font-medium text-slate-400">
              Focus Areas (comma-separated)
            </label>
            <input
              id="persona-focus"
              type="text"
              value={focusText}
              onChange={(e) => setFocusText(e.target.value)}
              placeholder="Trust signals, mobile flow, pricing"
              className="mt-1 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="persona-bg" className="block text-xs font-medium text-slate-400">
              Context & Domain Expectations
            </label>
            <input
              id="persona-bg"
              type="text"
              value={background}
              onChange={(e) => setBackground(e.target.value)}
              placeholder="e.g. Uses mobile Safari on commute, expects clear fee breakdowns and instant error recovery."
              className="mt-1 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Persona</span>
          </button>
        </div>

        {formError && (
          <p role="alert" className="mt-2 text-xs text-red-400">
            {formError}
          </p>
        )}
      </form>
    </section>
  );
}
