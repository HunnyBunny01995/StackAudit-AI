import React, { useRef, useState } from 'react';
import { CheckSquare, FileUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { CustomRule, PresetCriterion } from '../types/audit';
import { parseRulesFromText } from '../utils/reportFilters';

interface CriteriaConfigPanelProps {
  presets: PresetCriterion[];
  onTogglePreset: (id: string) => void;
  customRules: CustomRule[];
  onAddCustomRules: (rules: string[], source: 'manual' | 'file') => void;
  onRemoveCustomRule: (id: string) => void;
}

export function CriteriaConfigPanel({
  presets,
  onTogglePreset,
  customRules,
  onAddCustomRules,
  onRemoveCustomRule,
}: CriteriaConfigPanelProps) {
  const [ruleDraft, setRuleDraft] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const checklistRef = useRef<HTMLInputElement | null>(null);

  const enabledPresetCount = presets.filter((p) => p.enabled).length;

  function handleAddManualRules(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseRulesFromText(ruleDraft);
    if (parsed.length === 0) {
      // Allow single-line entry >= 4 chars even if parseRulesFromText trimmed formatting
      const single = ruleDraft.trim();
      if (single.length >= 4) {
        onAddCustomRules([single], 'manual');
        setRuleDraft('');
      }
      return;
    }
    onAddCustomRules(parsed, 'manual');
    setRuleDraft('');
  }

  async function handleChecklistFile(e: React.ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.md') && !lower.endsWith('.txt')) {
      setUploadError('Please upload a .md or .txt checklist file.');
      return;
    }
    if (file.size > 500_000) {
      setUploadError('That file is too large (max 500KB). Try a smaller checklist.');
      return;
    }

    setIsUploading(true);
    try {
      const text = await file.text();
      const parsed = parseRulesFromText(text);
      if (parsed.length === 0) {
        setUploadError('No valid rules found in that checklist file.');
        return;
      }
      onAddCustomRules(parsed, 'file');
    } catch {
      setUploadError('Unable to read the uploaded checklist file.');
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <section
      aria-labelledby="criteria-heading"
      className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-2 border-b border-slate-800/90 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="criteria-heading" className="text-lg font-semibold text-slate-50">
            02. Review Criteria & Strict Pass/Fail Rules
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Every enabled profile and custom rule is explicitly graded PASS, FAIL, or PARTIAL with codebase evidence.
          </p>
        </div>
        <div className="text-xs text-slate-400 tabular-nums">
          <span className="text-slate-200 font-medium">{enabledPresetCount} presets</span>
          <span aria-hidden="true"> · </span>
          <span className="text-slate-200 font-medium">{customRules.length} custom rules</span>
        </div>
      </div>

      {/* Preset Audit Profiles */}
      <div className="mt-5">
        <h3 className="text-sm font-medium text-slate-200">Preset Audit Profiles</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {presets.map((preset) => (
            <label
              key={preset.id}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                preset.enabled
                  ? 'border-blue-500/50 bg-blue-500/10'
                  : 'border-slate-800 bg-[#0B0F17]/70 hover:border-slate-700'
              }`}
            >
              <input
                type="checkbox"
                checked={preset.enabled}
                onChange={() => onTogglePreset(preset.id)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100">{preset.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">{preset.category}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  {preset.description}
                </p>
              </div>
            </label>
          ))}
        </div>
      </div>

      {/* Custom Criteria / Ruleset Box */}
      <div className="mt-6 border-t border-slate-800/80 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label htmlFor="custom-rules-textarea" className="text-sm font-medium text-slate-200">
            Custom Criteria & Engineering Ruleset
          </label>
          <div>
            <input
              ref={checklistRef}
              type="file"
              accept=".md,.txt"
              onChange={handleChecklistFile}
              className="sr-only"
              aria-label="Upload markdown or text checklist"
            />
            <button
              type="button"
              onClick={() => checklistRef.current?.click()}
              disabled={isUploading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors disabled:opacity-60"
            >
              {isUploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Importing…</span>
                </>
              ) : (
                <>
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Import .md / .txt Checklist</span>
                </>
              )}
            </button>
          </div>
        </div>

        <form onSubmit={handleAddManualRules} className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-start">
          <textarea
            id="custom-rules-textarea"
            rows={3}
            value={ruleDraft}
            onChange={(e) => setRuleDraft(e.target.value)}
            placeholder="Paste one or more rules (one per line), e.g.:&#10;- Verify all user routes check database row-level security&#10;- Ensure every form validates on both client and server"
            className="flex-1 rounded-lg border border-slate-800 bg-[#0B0F17] p-3 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Rules</span>
          </button>
        </form>

        {uploadError && (
          <div role="alert" className="mt-2 flex items-start justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            <span>{uploadError} Pick a different file to try again.</span>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              aria-label="Dismiss upload error"
              className="rounded p-0.5 text-red-300 hover:bg-red-500/20"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {customRules.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
            {customRules.map((rule) => (
              <li
                key={rule.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckSquare className="mt-0.5 h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
                  <span className="text-slate-200">{rule.text}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[11px] text-slate-500">
                    {rule.source === 'file' ? 'Checklist file' : 'Manual'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Remove this rule?\n\n"${rule.text}"`)) {
                        onRemoveCustomRule(rule.id);
                      }
                    }}
                    aria-label={`Remove rule: ${rule.text}`}
                    className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
