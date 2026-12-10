import React, { useState } from 'react';
import { Check, Copy, Loader2, MessageSquare, Send, X } from 'lucide-react';
import type { AuditedFile, FollowUpMessage } from '../types/audit';
import { apiFetch, withVisitorLlm } from '../lib/apiClient';

export interface FollowUpTarget {
  responderRole: string;
  subtitle: string;
  responderContext: string;
  suggestedPrompts: string[];
}

interface FollowUpDrawerProps {
  target: FollowUpTarget | null;
  projectName: string;
  detectedDomain: string;
  reportSummary: string;
  files: AuditedFile[];
  onClose: () => void;
}

export function FollowUpDrawer({
  target,
  projectName,
  detectedDomain,
  reportSummary,
  files,
  onClose,
}: FollowUpDrawerProps) {
  const [messages, setMessages] = useState<FollowUpMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!target) return null;

  async function askQuestion(questionText: string) {
    if (!target) return;
    const trimmed = questionText.trim();
    if (!trimmed || isSending) return;

    setError(null);
    const userMsg: FollowUpMessage = {
      id: `q-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setDraft('');
    setIsSending(true);

    try {
      const res = await apiFetch('/api/audit/followup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          withVisitorLlm({
            projectName,
            detectedDomain,
            reportSummary,
            responderRole: target.responderRole,
            responderContext: target.responderContext,
            question: trimmed,
            history: messages.map((m) => ({ sender: m.sender, text: m.text })),
            files,
          })
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to get follow-up response.');
      }

      const reply: FollowUpMessage = {
        id: `a-${Date.now()}`,
        sender: 'assistant',
        text: data.answer,
        codeSnippet: data.codeSnippet,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, reply]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send follow-up question.');
    } finally {
      setIsSending(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void askQuestion(draft);
  }

  async function handleCopy(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="followup-title"
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-[#0B0F17] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4 bg-[#111827]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-blue-400 font-medium">
              <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Interactive Follow-Up Q&A</span>
            </div>
            <h2 id="followup-title" className="mt-1 text-base font-semibold text-slate-50 truncate">
              {target.responderRole}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 truncate">{target.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close follow-up conversation"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Context & Suggested Prompts */}
        <div className="border-b border-slate-800/80 bg-[#111827]/60 px-5 py-3">
          <div className="text-[11px] font-medium text-slate-400">Quick Questions</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {target.suggestedPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isSending}
                onClick={() => void askQuestion(prompt)}
                className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-left text-[11px] text-slate-200 hover:border-blue-500/50 hover:bg-slate-800 transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* Conversation Thread */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
              Ask {target.responderRole} for implementation details, schema migrations, edge cases, or exact validation logic.
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl border p-4 text-xs leading-relaxed ${
                  msg.sender === 'user'
                    ? 'ml-8 border-blue-500/30 bg-blue-500/10 text-slate-100'
                    : 'mr-4 border-slate-800 bg-[#111827] text-slate-200'
                }`}
              >
                <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
                  {msg.sender === 'user' ? 'You' : target.responderRole}
                </div>
                <p className="whitespace-pre-wrap">{msg.text}</p>
                {msg.codeSnippet && (
                  <div className="mt-3 rounded-lg border border-slate-800 bg-[#0B0F17] overflow-hidden">
                    <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
                      <span className="text-[11px] text-emerald-400 font-medium">Suggested Snippet</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.codeSnippet!)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                            <span className="text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="overflow-x-auto p-3 font-mono text-[11px] text-slate-200">
                      <code>{msg.codeSnippet}</code>
                    </pre>
                  </div>
                )}
              </div>
            ))
          )}

          {isSending && (
            <div className="flex items-center gap-2 text-xs text-blue-300">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{target.responderRole} is reviewing your question...</span>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-slate-800 bg-[#111827] p-4 flex items-center gap-2.5"
        >
          <label htmlFor="followup-input" className="sr-only">
            Ask a follow-up question
          </label>
          <input
            id="followup-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Ask ${target.responderRole}...`}
            className="flex-1 rounded-lg border border-slate-800 bg-[#0B0F17] px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            aria-label="Send follow-up question"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
}
