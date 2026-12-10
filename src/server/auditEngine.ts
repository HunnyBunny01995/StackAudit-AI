/**
 * Resolves which LLM provider runs an audit — or whether no LLM runs at all.
 *
 * Resolution order for every audit request:
 * 1. A key the VISITOR supplied with the request (bring-your-own-key).
 *    Used for that request only, never stored or logged. This is how a
 *    published copy runs the AI panel without spending the owner's tokens.
 * 2. A provider configured on the server via env vars (LLM_PROVIDER etc.).
 * 3. Nothing configured → deterministic rule-based audit (rulesAuditor.ts).
 *    It costs zero tokens and always works.
 *
 * Gemini is still supported (LLM_PROVIDER=gemini, GEMINI_API_KEY) for
 * the owner's own use — Hydrogen is free-tier — but it is never the default
 * for a published copy, because it would spend the key owner's Google cap.
 * See PROVIDERS.md for the per-provider research and limits.
 */

import {
  GeminiProvider,
  OPENAI_COMPATIBLE_PRESETS,
  OpenAiCompatibleProvider,
  type LlmProvider,
} from './llmProvider';

export type LlmProviderName = 'gemini' | 'groq' | 'openrouter' | 'openai-compatible' | 'rules' | 'auto';

export interface RequestLlmConfig {
  provider?: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface ResolvedProvider {
  /** Null means: run the rule-based audit instead of any LLM. */
  provider: LlmProvider | null;
  mode: 'llm' | 'rules';
  /** Safe to show in logs/health responses (never contains a key). */
  displayName: string;
  reason: string;
}

const PROVIDER_NAMES = new Set(['gemini', 'groq', 'openrouter', 'openai-compatible', 'rules', 'auto']);

function envProvider(): LlmProviderName {
  const raw = (process.env.LLM_PROVIDER ?? 'auto').trim().toLowerCase();
  return PROVIDER_NAMES.has(raw) ? (raw as LlmProviderName) : 'auto';
}

function reasoningEffort(): 'low' | 'medium' | 'high' | undefined {
  const raw = (process.env.LLM_REASONING_EFFORT ?? '').trim().toLowerCase();
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return undefined;
}

function buildOpenAiCompatible(
  name: 'groq' | 'openrouter' | 'openai-compatible',
  apiKey: string,
  model?: string,
  baseUrl?: string
): LlmProvider {
  const preset = OPENAI_COMPATIBLE_PRESETS[name];
  const resolvedBase = (baseUrl?.trim() || preset?.baseUrl || '').trim();
  if (!resolvedBase || !/^https:\/\//.test(resolvedBase)) {
    throw new Error(
      `LLM provider "${name}" needs a valid https base URL. Set LLM_BASE_URL or pick a preset provider (groq / openrouter).`
    );
  }
  const resolvedModel = model?.trim() || preset?.defaultModel || '';
  if (!resolvedModel) {
    throw new Error(`LLM provider "${name}" needs a model. Set LLM_MODEL.`);
  }
  return new OpenAiCompatibleProvider({
    baseUrl: resolvedBase,
    apiKey,
    model: resolvedModel,
    displayName: preset ? preset.displayName : `${name}/${resolvedModel}`,
    reasoningEffort: reasoningEffort(),
  });
}

function validateRequestConfig(raw: unknown): RequestLlmConfig | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The "llm" field must be an object { provider, apiKey, model?, baseUrl? }.');
  }
  const cfg = raw as Record<string, unknown>;
  const out: RequestLlmConfig = {};
  if (cfg.provider !== undefined) {
    if (typeof cfg.provider !== 'string') throw new Error('llm.provider must be a string.');
    out.provider = cfg.provider.trim().toLowerCase();
  }
  if (cfg.apiKey !== undefined) {
    if (typeof cfg.apiKey !== 'string' || cfg.apiKey.trim().length < 8) {
      throw new Error('llm.apiKey looks too short to be a real API key.');
    }
    out.apiKey = cfg.apiKey.trim();
  }
  if (cfg.model !== undefined) {
    if (typeof cfg.model !== 'string' || !cfg.model.trim() || cfg.model.length > 200) {
      throw new Error('llm.model must be a non-empty string (max 200 chars).');
    }
    out.model = cfg.model.trim();
  }
  if (cfg.baseUrl !== undefined) {
    if (typeof cfg.baseUrl !== 'string' || !/^https:\/\//.test(cfg.baseUrl.trim())) {
      throw new Error('llm.baseUrl must be an https URL.');
    }
    out.baseUrl = cfg.baseUrl.trim();
  }
  return out;
}

/**
 * Resolve the provider for one request. `requestLlm` is the raw `llm`
 * field from the request body (a visitor-supplied key). Throws a clear
 * Error when a provider was explicitly asked for but cannot be built.
 */
export function resolveLlmProvider(requestLlm: unknown): ResolvedProvider {
  const reqCfg = validateRequestConfig(requestLlm);

  // 1. Visitor-supplied key wins.
  if (reqCfg?.apiKey) {
    const name = reqCfg.provider ?? 'openai-compatible';
    if (name === 'gemini') {
      return {
        provider: new GeminiProvider({
          apiKey: reqCfg.apiKey,
          model: reqCfg.model ?? process.env.GEMINI_MODEL?.trim() ?? 'gemini-4-hydrogen',
        }),
        mode: 'llm',
        displayName: 'gemini (visitor key)',
        reason: 'Using the API key supplied with this request.',
      };
    }
    if (name === 'groq' || name === 'openrouter' || name === 'openai-compatible') {
      const provider = buildOpenAiCompatible(name, reqCfg.apiKey, reqCfg.model, reqCfg.baseUrl);
      return {
        provider,
        mode: 'llm',
        displayName: `${provider.displayName} (visitor key)`,
        reason: 'Using the API key supplied with this request.',
      };
    }
    if (name === 'rules') {
      return {
        provider: null,
        mode: 'rules',
        displayName: 'rules',
        reason: 'Rule-based audit requested.',
      };
    }
    throw new Error(
      `Unknown LLM provider "${name}". Use gemini, groq, openrouter, openai-compatible, or rules.`
    );
  }
  if (reqCfg?.provider === 'rules') {
    return { provider: null, mode: 'rules', displayName: 'rules', reason: 'Rule-based audit requested.' };
  }

  // 2. Server-configured provider.
  const configured = envProvider();
  if (configured === 'rules') {
    return {
      provider: null,
      mode: 'rules',
      displayName: 'rules',
      reason: 'Server is configured for rule-based audits only (LLM_PROVIDER=rules).',
    };
  }
  if (configured === 'gemini' || (configured === 'auto' && process.env.GEMINI_API_KEY?.trim())) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      throw new Error(
        'LLM provider "gemini" is configured but GEMINI_API_KEY is not set on the server.'
      );
    }
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
    return {
      provider: new GeminiProvider({ apiKey: key, model }),
      mode: 'llm',
      displayName: `gemini/${model}`,
      reason: 'Using the server-configured Gemini key.',
    };
  }
  if (configured === 'groq' || configured === 'openrouter' || configured === 'openai-compatible') {
    const key = process.env.LLM_API_KEY?.trim();
    if (!key) {
      throw new Error(
        `LLM provider "${configured}" is configured but LLM_API_KEY is not set on the server.`
      );
    }
    const provider = buildOpenAiCompatible(
      configured,
      key,
      process.env.LLM_MODEL?.trim() || undefined,
      process.env.LLM_BASE_URL?.trim() || undefined
    );
    return {
      provider,
      mode: 'llm',
      displayName: provider.displayName,
      reason: 'Using the server-configured LLM key.',
    };
  }
  if (configured === 'auto' && process.env.LLM_API_KEY?.trim()) {
    const provider = buildOpenAiCompatible(
      'openai-compatible',
      process.env.LLM_API_KEY.trim(),
      process.env.LLM_MODEL?.trim() || undefined,
      process.env.LLM_BASE_URL?.trim() || undefined
    );
    return {
      provider,
      mode: 'llm',
      displayName: provider.displayName,
      reason: 'Using the server-configured LLM key.',
    };
  }

  // 3. Nothing configured → rule-based audit. Zero tokens, always works.
  return {
    provider: null,
    mode: 'rules',
    displayName: 'rules',
    reason:
      'No LLM provider is configured on the server and no key was supplied with this request, so the audit ran with deterministic static rules instead of an AI panel.',
  };
}

/** Server-level LLM status for /api/health (no keys, ever). */
export function getLlmStatus(): { mode: string; provider: string; model: string | null } {
  try {
    const resolved = resolveLlmProvider(undefined);
    if (resolved.mode === 'rules') {
      return { mode: 'rules', provider: 'rules', model: null };
    }
    return {
      mode: 'llm',
      provider: resolved.displayName,
      model: process.env.LLM_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || null,
    };
  } catch {
    return { mode: 'misconfigured', provider: 'misconfigured', model: null };
  }
}
