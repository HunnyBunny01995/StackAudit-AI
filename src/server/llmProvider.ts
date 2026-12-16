/**
 * LLM provider abstraction for StackAudit AI.
 *
 * The app used to be tied to Google's Gemini API only (gemini-4-hydrogen).
 * The app is designed to live OFF Google AI if possible, so a published
 * copy never spends the key owner's limit, tokens, or daily cap. This module is
 * the answer: the audit engine talks to a small `LlmProvider` interface,
 * and the concrete provider is chosen at runtime — by server env vars, or
 * by a key the VISITOR supplies for that one request (bring-your-own-key).
 *
 * Providers available (see PROVIDERS.md for the full research):
 * - `gemini` — Google Gemini API. Works, and Hydrogen is free-tier, but it
 *   spends the key owner's Google cap, so it is opt-in, never the default
 *   for a published copy. Default model: gemini-4-hydrogen.
 * - `groq` — OpenAI-compatible, gpt-oss-120b, free tier, no card. NOTE:
 *   Groq's free tier is 200K tokens/day AND 8K tokens/minute — a single
 *   large audit bundle blows the per-minute cap, so Groq only fits small
 *   audits unless the bundle is shrunk.
 * - `openrouter` — OpenAI-compatible `:free` models, 50 requests/day with
 *   no credits bought (1,000/day after a $10 purchase), no token cap, no
 *   card. The free roster rotates, so model quality varies week to week.
 * - `openai-compatible` — any other OpenAI-compatible endpoint (custom
 *   base URL + key + model), e.g. a self-hosted gateway.
 * - No provider at all → the deterministic rule-based audit runs instead
 *   (`rulesAuditor.ts`). It costs zero tokens and always works.
 *
 * A visitor-supplied key is used for that one request only. It is never
 * written to disk, never logged, and never stored server-side. It travels
 * through the server in memory for the duration of the request — the
 * same trade-off every bring-your-own-key app makes.
 *
 * No provider call is ever made without a key the caller supplied or the
 * server was configured with. There is no silent paid fallback.
 */

export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface LlmJsonRequest {
  systemPrompt: string;
  userPrompt: string;
  /** Google-style response schema (Type.OBJECT etc.) — converted to JSON Schema for OpenAI-compatible providers. */
  schema: Record<string, unknown>;
  thinking?: ThinkingLevel;
}

export interface LlmProvider {
  /** Human-readable name for logs and the health endpoint (never a key). */
  readonly displayName: string;
  /** Ask the model for a JSON document matching `schema`. Returns raw JSON text. */
  generateJson(req: LlmJsonRequest): Promise<string>;
}

const LLM_CALL_TIMEOUT_MS = 120_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s.`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Convert a Google GenAI-style response schema to plain JSON Schema. */
export function googleSchemaToJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const type = typeof schema.type === 'string' ? schema.type.toUpperCase() : '';
  const typeMap: Record<string, string> = {
    OBJECT: 'object',
    ARRAY: 'array',
    STRING: 'string',
    INTEGER: 'integer',
    NUMBER: 'number',
    BOOLEAN: 'boolean',
  };
  if (typeMap[type]) out.type = typeMap[type];
  if (typeof schema.description === 'string') out.description = schema.description;
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema.properties as Record<string, unknown>)) {
      if (value && typeof value === 'object') {
        props[key] = googleSchemaToJsonSchema(value as Record<string, unknown>);
      }
    }
    out.properties = props;
  }
  if (schema.items && typeof schema.items === 'object') {
    out.items = googleSchemaToJsonSchema(schema.items as Record<string, unknown>);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gemini provider (Google AI). Opt-in only — see the module header.
// ---------------------------------------------------------------------------

export interface GeminiProviderConfig {
  apiKey: string;
  model?: string;
}

export class GeminiProvider implements LlmProvider {
  readonly displayName: string;
  private readonly apiKey: string;
  private readonly model: string;

  constructor(config: GeminiProviderConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model?.trim() || 'gemini-4-hydrogen';
    this.displayName = `gemini/${this.model}`;
  }

  async generateJson(req: LlmJsonRequest): Promise<string> {
    const { GoogleGenAI, ThinkingLevel, Type } = await import('@google/genai');
    const thinkingMap = {
      low: ThinkingLevel.LOW,
      medium: ThinkingLevel.MEDIUM,
      high: ThinkingLevel.HIGH,
    } as const;
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { 'User-Agent': 'stackaudit-ai' } },
    });
    // The schema objects in the audit code are plain Google-schema literals;
    // pass them through unchanged (the SDK validates them itself).
    void Type;
    const response = await withTimeout(
      ai.models.generateContent({
        model: this.model,
        contents: req.userPrompt,
        config: {
          systemInstruction: req.systemPrompt,
          thinkingConfig: { thinkingLevel: thinkingMap[req.thinking ?? 'medium'] },
          responseMimeType: 'application/json',
          responseSchema: req.schema as never,
        },
      }),
      LLM_CALL_TIMEOUT_MS,
      'Gemini request'
    );
    const text = (response.text ?? '').trim();
    if (!text) throw new Error('Gemini returned an empty response.');
    return text;
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible provider (Groq, OpenRouter, any OpenAI-style endpoint).
// ---------------------------------------------------------------------------

export interface OpenAiCompatibleProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  displayName: string;
  /** Reasoning effort to request, if the model supports it (gpt-oss does). */
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly displayName: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly reasoningEffort?: 'low' | 'medium' | 'high';

  constructor(config: OpenAiCompatibleProviderConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.displayName = config.displayName;
    this.reasoningEffort = config.reasoningEffort;
  }

  async generateJson(req: LlmJsonRequest): Promise<string> {
    const jsonSchema = googleSchemaToJsonSchema(req.schema);
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'audit_result', strict: false, schema: jsonSchema },
      },
    };
    if (this.reasoningEffort) {
      body.reasoning_effort = this.reasoningEffort;
    }
    let res: Response;
    try {
      res = await withTimeout(
        fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(body),
        }),
        LLM_CALL_TIMEOUT_MS,
        'LLM request'
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes('timed out')) throw err;
      throw new Error(
        `Could not reach the LLM provider at ${this.baseUrl}. Check the provider and base URL.`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('The LLM provider rejected the API key (401/403). Check the key and try again.');
    }
    if (res.status === 429) {
      throw new Error(
        'The LLM provider rate limit was hit (429). The free daily allowance is used up — try again tomorrow or use a different provider/key.'
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `LLM provider request failed (${res.status}). ${detail.slice(0, 200)}`.trim()
      );
    }
    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }> | null;
          reasoning?: string | null;
        };
      }>;
    };
    // Free models vary: content may be a string, an array of parts, or
    // empty with the answer sitting in a reasoning field.
    const message = data.choices?.[0]?.message;
    let text = '';
    if (typeof message?.content === 'string') {
      text = message.content;
    } else if (Array.isArray(message?.content)) {
      text = message.content.map((part) => part?.text ?? '').join('');
    }
    if (!text.trim() && typeof message?.reasoning === 'string') {
      text = message.reasoning;
    }
    text = text.trim();
    if (!text) {
      throw new Error(
        'The LLM provider returned an empty response. Free models do this sometimes — run it again.'
      );
    }
    return text;
  }
}

/** Presets for the known OpenAI-compatible providers. */
export const OPENAI_COMPATIBLE_PRESETS: Record<
  string,
  { baseUrl: string; defaultModel: string; displayName: string }
> = {
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    displayName: 'groq/openai/gpt-oss-120b',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    displayName: 'openrouter/openrouter/free',
  },
};
