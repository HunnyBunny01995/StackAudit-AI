import React, { useState } from 'react';
import { BookmarkPlus, BookOpen, LogIn, Trash2 } from 'lucide-react';
import type { TeamRulebook } from '../types/audit';

interface RulebookLibraryPanelProps {
  userEmail: string | null;
  isAuthReady: boolean;
  onSignIn: () => void;
  builtInRulebooks: TeamRulebook[];
  savedRulebooks: TeamRulebook[];
  isLoading: boolean;
  onApplyRulebook: (rulebook: TeamRulebook) => void;
  onSaveCurrentRulebook: (name: string, description: string) => Promise<'created' | 'updated'>;
  onDeleteRulebook: (id: string) => Promise<void>;
}

export function RulebookLibraryPanel({
  userEmail,
  isAuthReady,
  onSignIn,
  builtInRulebooks,
  savedRulebooks,
  isLoading,
  onApplyRulebook,
  onSaveCurrentRulebook,
  onDeleteRulebook,
}: RulebookLibraryPanelProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (!name.trim()) {
      setErrorMessage('Enter a profile name before saving.');
      return;
    }

    setIsSaving(true);
    try {
      const outcome = await onSaveCurrentRulebook(name.trim(), description.trim());
      // Keep the name filled in: saving again updates this same rulebook
      // instead of creating a duplicate. Type a new name for a new one.
      setStatusMessage(
        outcome === 'updated'
          ? `Rulebook "${name.trim()}" updated in your cloud library.`
          : 'Rulebook saved to your cloud library.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save rulebook.');
    } finally {
      setIsSaving(false);
    }
  }

  const allRulebooks = [...savedRulebooks, ...builtInRulebooks];

  return (
    <section
      aria-labelledby="rulebooks-heading"
      className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-slate-800/90 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="rulebooks-heading" className="text-lg font-semibold text-slate-50">
            Custom Team Profiles & Saved Rulebooks
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Load starter packs or save your current preset toggles, custom rules, and persona panel for reuse across projects.
          </p>
        </div>

        {isAuthReady && !userEmail && (
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign in with Google to Save</span>
          </button>
        )}
      </div>

      {/* Save Current Setup Form */}
      {userEmail && (
        <form
          onSubmit={handleSave}
          className="mt-5 rounded-xl border border-slate-800 bg-[#0B0F17]/80 p-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="sm:w-64">
              <label htmlFor="rulebook-name" className="block text-xs font-medium text-slate-300">
                Save Current Setup as Rulebook
              </label>
              <input
                id="rulebook-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Healthcare HIPAA Pack"
                className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex-1">
              <label htmlFor="rulebook-desc" className="block text-xs font-medium text-slate-300">
                Description (optional)
              </label>
              <input
                id="rulebook-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Presets, custom rules, and reviewer personas for this stack"
                className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaving ? 'Saving...' : 'Save Rulebook'}</span>
            </button>
          </div>
          {errorMessage && (
            <p role="alert" className="mt-2 text-xs text-red-400">
              {errorMessage}
            </p>
          )}
          {statusMessage && (
            <p className="mt-2 text-xs text-emerald-400">{statusMessage}</p>
          )}
        </form>
      )}

      {/* Rulebooks Grid */}
      <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {isLoading ? (
          <div className="col-span-full py-6 text-center text-xs text-slate-400">
            Loading saved rulebooks...
          </div>
        ) : (
          allRulebooks.map((rb) => (
            <article
              key={rb.id}
              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0B0F17] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-100 truncate">{rb.name}</h3>
                    <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                      <span>{rb.isBuiltIn ? 'Starter Pack' : 'Saved Rulebook'}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{rb.enabledPresetIds.length} presets</span>
                      <span aria-hidden="true"> · </span>
                      <span>{rb.customRules.length} rules</span>
                      <span aria-hidden="true"> · </span>
                      <span>{rb.personas.length} personas</span>
                    </div>
                  </div>
                  {!rb.isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Delete the rulebook "${rb.name}"? This cannot be undone.`
                          )
                        ) {
                          void onDeleteRulebook(rb.id);
                        }
                      }}
                      aria-label={`Delete rulebook ${rb.name}`}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-red-400 transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {rb.description && (
                  <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
                    {rb.description}
                  </p>
                )}
              </div>

              <div className="mt-4 flex justify-end border-t border-slate-800/80 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    onApplyRulebook(rb);
                    if (!rb.isBuiltIn) {
                      // Prefill the save form so edits re-save into this
                      // same rulebook instead of a duplicate.
                      setName(rb.name);
                      setDescription(rb.description);
                      setStatusMessage(
                        `Applied "${rb.name}" to Criteria & Personas. Edit and Save to update it.`
                      );
                    } else {
                      setStatusMessage(`Applied "${rb.name}" to Criteria & Personas.`);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800 transition-colors"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Load Team Profile</span>
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
