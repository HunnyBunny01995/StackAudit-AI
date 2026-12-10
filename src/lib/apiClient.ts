import { auth } from './firebase';

/**
 * Authenticated API calls. The server requires a verified Firebase ID token
 * on every audit endpoint (see src/server/auth.ts), so this helper fetches
 * the signed-in user's token and sends it as a Bearer token. If nobody is
 * signed in it throws a plain-language error instead of making a call the
 * server would reject with 401.
 *
 * Bring-your-own-key: if the visitor entered their own LLM key in the
 * workspace settings, it is read from session storage and sent with the
 * request body as `llm`. The key lives in session storage only (cleared
 * when the tab closes), is never written to disk by the server, and is
 * never logged. See PROVIDERS.md.
 */

export interface VisitorLlmConfig {
  provider: string;
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

const LLM_STORAGE_KEY = 'stackaudit.llm';

export function getVisitorLlmConfig(): VisitorLlmConfig | null {
  try {
    const raw = sessionStorage.getItem(LLM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VisitorLlmConfig;
    if (!parsed || typeof parsed.apiKey !== 'string' || parsed.apiKey.length < 8) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveVisitorLlmConfig(config: VisitorLlmConfig | null): void {
  try {
    if (config === null) {
      sessionStorage.removeItem(LLM_STORAGE_KEY);
    } else {
      sessionStorage.setItem(LLM_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Session storage unavailable (private mode etc.) — key simply won't persist.
  }
}

/** Fetch with the Firebase ID token attached. Throws if nobody is signed in. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with Google first — the audit API needs your sign-in token.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

/** Attach a visitor-supplied LLM key to a JSON request body, if one is saved. */
export function withVisitorLlm(body: Record<string, unknown>): Record<string, unknown> {
  const llm = getVisitorLlmConfig();
  if (!llm) return body;
  return { ...body, llm };
}
