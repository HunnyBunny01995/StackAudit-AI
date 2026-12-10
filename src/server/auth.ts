/**
 * API authentication + per-user identity for StackAudit AI.
 *
 * Every Gemini-costing endpoint (/api/audit, /api/personas/detect,
 * /api/audit/followup) and /api/fetch-url requires a verified Firebase
 * ID token in the `Authorization: Bearer <token>` header. The browser
 * client sends it automatically once the user signs in with Google
 * (see src/lib/apiClient.ts). Unauthenticated requests get 401; a token
 * whose email is not verified gets 403 — matching the Firestore rules,
 * which also require a verified email.
 *
 * Verification uses the Firebase Admin SDK. It needs to know the Firebase
 * project — supply ONE of these on the server (see FIREBASE_SETUP.md):
 * - FIREBASE_SERVICE_ACCOUNT_JSON — the service-account JSON as an env var
 *   (Render env var; same flow as GEMINI_API_KEY). Full Admin access.
 * - GOOGLE_APPLICATION_CREDENTIALS — path to a service-account JSON file.
 * - FIREBASE_PROJECT_ID alone — enough to VERIFY ID tokens (the SDK fetches
 *   Google's public keys); the server does not need write access to
 *   Firestore, so no service account is strictly required for auth.
 *
 * FAIL-CLOSED: in production (NODE_ENV=production) the server refuses to
 * start if it cannot initialise auth. It never serves the API open.
 * Local development without credentials is allowed ONLY with the explicit
 * flag AUTH_MODE=dev (and never in production): requests without a token
 * are treated as a local dev user, and a supplied token is still verified.
 * Set AUTH_MODE=dev on Render and the server will not boot.
 */

import type { NextFunction, Request, Response } from 'express';

export interface AuthUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  dev?: boolean;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export type AuthMode = 'firebase' | 'dev';

let mode: AuthMode | null = null;
let adminAuth: { verifyIdToken: (token: string) => Promise<unknown> } | null = null;
let projectId: string | undefined;

export function getAuthMode(): AuthMode | null {
  return mode;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * Initialise Firebase Admin for token verification. Throws in production
 * when auth cannot be initialised (fail-closed); throws in development
 * too unless AUTH_MODE=dev is explicitly set.
 */
export async function initAuth(): Promise<{ mode: AuthMode; projectId?: string }> {
  const authModeFlag = (process.env.AUTH_MODE ?? '').trim().toLowerCase();
  if (authModeFlag === 'dev' && isProduction()) {
    throw new Error('AUTH_MODE=dev is not allowed in production. Remove it or set up Firebase Auth.');
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  projectId = process.env.FIREBASE_PROJECT_ID?.trim() || undefined;

  // Dynamic import: firebase-admin is a server-only dependency.
  // firebase-admin v14 has NO `admin.auth()` / `admin.credential` on the
  // root package — the root namespace only exposes initializeApp etc.,
  // so calling admin.auth() throws "admin.auth is not a function"
  // (the crash seen on Render). Use the modular subpath APIs instead:
  // `firebase-admin/app` (initializeApp, cert, applicationDefault) and
  // `firebase-admin/auth` (getAuth). Verified under both node and tsx.
  const appMod = (await import('firebase-admin/app')) as unknown as {
    initializeApp: (options: Record<string, unknown>) => unknown;
    cert: (serviceAccount: Record<string, unknown>) => unknown;
    applicationDefault: () => unknown;
  };
  const authMod = (await import('firebase-admin/auth')) as unknown as {
    getAuth: (app: unknown) => { verifyIdToken: (token: string) => Promise<unknown> };
  };

  let app: unknown;
  try {
    if (serviceAccountJson) {
      const serviceAccount = JSON.parse(serviceAccountJson) as Record<string, unknown>;
      projectId = (serviceAccount.project_id as string | undefined) ?? projectId;
      app = appMod.initializeApp({ credential: appMod.cert(serviceAccount), projectId });
    } else if (credentialsPath) {
      app = appMod.initializeApp({ credential: appMod.applicationDefault(), projectId });
    } else if (projectId) {
      // Project ID alone is enough to verify ID tokens (public-key check).
      app = appMod.initializeApp({ projectId });
    } else if (authModeFlag === 'dev' && !isProduction()) {
      mode = 'dev';
      console.warn(
        '[auth] AUTH_MODE=dev: API requests without a token will be treated as a local dev user. Never use this in production.'
      );
      return { mode: 'dev' };
    } else {
      throw new Error(
        'Firebase Auth is not configured: set FIREBASE_PROJECT_ID (token verification only) or FIREBASE_SERVICE_ACCOUNT_JSON on the server, or set AUTH_MODE=dev for local development only.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Firebase Auth is not configured')) throw err;
    throw new Error(
      `Failed to initialise Firebase Admin: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  adminAuth = authMod.getAuth(app);
  mode = 'firebase';
  console.info(`[auth] Firebase token verification ready (project: ${projectId ?? 'unknown'}).`);
  return { mode: 'firebase', projectId };
}

async function verifyToken(token: string): Promise<AuthUser> {
  if (!adminAuth) {
    throw new Error('Auth is not initialised.');
  }
  const decoded = (await adminAuth.verifyIdToken(token)) as {
    uid: string;
    email?: string;
    email_verified?: boolean;
  };
  if (!decoded.email_verified) {
    const err = new Error('Email address is not verified.') as Error & { code?: string };
    err.code = 'EMAIL_NOT_VERIFIED';
    throw err;
  }
  return { uid: decoded.uid, email: decoded.email, emailVerified: true };
}

/** Express middleware: require a verified Firebase ID token (or dev bypass). */
export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';

  if (!token) {
    if (mode === 'dev') {
      req.user = { uid: 'dev-user', email: 'dev@localhost', emailVerified: true, dev: true };
      next();
      return;
    }
    res.status(401).json({
      error: 'Sign in with Google to use the audit API. Your browser sends your sign-in token automatically once you sign in.',
    });
    return;
  }

  try {
    req.user = await verifyToken(token);
    next();
  } catch (err) {
    if (err instanceof Error && (err as Error & { code?: string }).code === 'EMAIL_NOT_VERIFIED') {
      res.status(403).json({
        error: 'Your Google account email is not verified. Verify it, then sign in again.',
      });
      return;
    }
    res.status(401).json({ error: 'Your sign-in token is invalid or expired. Sign in again.' });
  }
}
