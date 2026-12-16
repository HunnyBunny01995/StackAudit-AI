import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectUrlOrRepo } from './src/server/urlInspector';
import {
  askAuditFollowup,
  detectDomainPersonas,
  runMultiPerspectiveAudit,
} from './src/server/geminiAuditor';
import { runRulesAudit } from './src/server/rulesAuditor';
import { getAuthMode, initAuth, requireAuth, type AuthRequest } from './src/server/auth';
import {
  DailyQuota,
  DEFAULT_QUOTA_LIMITS,
  estimateAuditTokens,
  estimateDetectTokens,
  estimateFollowupTokens,
} from './src/server/quota';
import { getLlmStatus, resolveLlmProvider } from './src/server/auditEngine';
import {
  auditLimiter,
  fetchLimiter,
  globalLimiter,
  type SlidingWindowLimiter,
} from './src/server/rateLimit';
import { shouldExcludeFilePath } from './src/utils/fileFilter';
import type { AuditedFile, InputMode, UrlInspectionMetadata, UserPersona } from './src/types/audit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

const quota = new DailyQuota({
  tokensPerDay: envInt('QUOTA_TOKENS_PER_DAY', DEFAULT_QUOTA_LIMITS.tokensPerDay),
  auditsPerDay: envInt('QUOTA_AUDITS_PER_DAY', DEFAULT_QUOTA_LIMITS.auditsPerDay),
  fetchesPerDay: envInt('QUOTA_FETCHES_PER_DAY', DEFAULT_QUOTA_LIMITS.fetchesPerDay),
  outputReservePerCall: envInt(
    'QUOTA_OUTPUT_TOKENS_PER_CALL',
    DEFAULT_QUOTA_LIMITS.outputReservePerCall
  ),
  promptOverheadPerCall: DEFAULT_QUOTA_LIMITS.promptOverheadPerCall,
});

function sanitizeFiles(raw: unknown): AuditedFile[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).path === 'string' &&
        typeof (item as Record<string, unknown>).content === 'string'
    )
    // Defence in depth: never let secret/credential files reach the model,
    // even if the browser-side filter missed them (see fileFilter.ts).
    .filter((item) => !shouldExcludeFilePath(String(item.path)))
    .slice(0, 120)
    .map((item) => ({
      path: String(item.path).slice(0, 300),
      content: String(item.content).slice(0, 150_000),
      size: Number(item.size) || String(item.content).length,
      language: typeof item.language === 'string' ? item.language.slice(0, 32) : 'text',
    }));
}

async function startServer() {
  // Fail-closed: in production the server will not boot without Firebase
  // Auth configured (see src/server/auth.ts). No open API, ever.
  await initAuth();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    // HSTS: production is HTTPS-only on Render; browsers ignore this on
    // plain http (local dev), so setting it unconditionally is safe.
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
    );
    // CSP: the app is same-origin React + Google Fonts + Firebase Auth.
    // No inline scripts exist in index.html. script-src must still allow
    // https://apis.google.com: Firebase Auth loads its popup machinery
    // (apis.google.com/js/api.js) from there, and without it every
    // sign-in tap dies with auth/internal-error. Do not remove it.
    // style-src keeps 'unsafe-inline': React style props and the motion
    // library set style attributes at runtime, which CSP would otherwise
    // block and break animations/progress bars. Scripts stay locked down.
    // connect-src enumerates only the Firebase endpoints this app uses
    // (Auth: identitytoolkit + securetoken; Firestore: firestore) plus
    // Google sign-in and this project's auth handler host. No wildcard
    // googleapis — self-audit flagged it 2026-12-15. If sign-in or
    // saved-workspace loading breaks, check here first.
    // Dev needs ws/wss for Vite HMR; production does not.
    const firebaseConnect =
      'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com ' +
      'https://firestore.googleapis.com https://accounts.google.com ' +
      'https://stackaudit-ai-662a9.firebaseapp.com';
    const connectSrc = isProduction
      ? `'self' ${firebaseConnect}`
      : `'self' ws: wss: ${firebaseConnect}`;
    const csp = [
      "default-src 'self'",
      "script-src 'self' https://apis.google.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      `connect-src ${connectSrc}`,
      "frame-src https://accounts.google.com https://stackaudit-ai-662a9.firebaseapp.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    res.setHeader('Content-Security-Policy', csp);
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  // Burst protection (per user per minute, in front of the daily quota).
  // Returns false and sends 429 when the key has burst past the limit.
  function checkRateLimit(
    limiter: SlidingWindowLimiter,
    key: string,
    res: express.Response
  ): boolean {
    const result = limiter.tryAcquire(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res
        .status(429)
        .json({ error: `Too many requests. Try again in ${result.retryAfterSeconds}s.` });
      return false;
    }
    return true;
  }

  // Audit-trail log for LLM use: provider + model + uid only — never a key.
  function logLlmUse(uid: string, resolved: { mode: string; displayName: string }) {
    console.info(`[llm] uid=${uid} provider=${resolved.displayName} mode=${resolved.mode}`);
  }

  app.get('/api/health', (_req, res) => {
    const llm = getLlmStatus();
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      authMode: getAuthMode(),
      llmMode: llm.mode,
      llmProvider: llm.provider,
      quota: {
        tokensPerDay: quota.getLimits().tokensPerDay,
        auditsPerDay: quota.getLimits().auditsPerDay,
      },
    });
  });

  app.post('/api/fetch-url', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid ?? 'unknown';
      if (!checkRateLimit(globalLimiter, uid, res)) return;
      if (!checkRateLimit(fetchLimiter, uid, res)) return;
      const reserved = quota.tryReserveFetch(uid);
      if (!reserved.allowed) {
        return res.status(429).json({ error: reserved.reason });
      }
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      if (!rawUrl.trim()) {
        return res.status(400).json({ error: 'Please provide a URL or public GitHub repository link.' });
      }
      const result = await inspectUrlOrRepo(rawUrl);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to inspect URL.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/personas/detect', requireAuth, async (req: AuthRequest, res) => {
    let refundTokens = 0;
    let refundUid = 'unknown';
    try {
      const projectName =
        typeof req.body?.projectName === 'string' && req.body.projectName.trim()
          ? req.body.projectName.trim().slice(0, 120)
          : 'Submitted Project';
      const files = sanitizeFiles(req.body?.files);
      const urlMetadata = req.body?.urlMetadata as UrlInspectionMetadata | undefined;

      if (files.length === 0) {
        return res.status(400).json({ error: 'Add or load codebase files before auto-detecting personas.' });
      }

      const resolved = resolveLlmProvider(req.body?.llm);
      if (resolved.mode === 'rules' || !resolved.provider) {
        return res.status(503).json({
          error:
            'Persona auto-detect needs an AI model. No LLM provider is configured and no key was supplied — run the rule-based audit instead, or add your own LLM key (see PROVIDERS.md).',
        });
      }
      const uid = req.user?.uid ?? 'unknown';
      if (!checkRateLimit(globalLimiter, uid, res)) return;
      if (!checkRateLimit(auditLimiter, uid, res)) return;
      logLlmUse(uid, resolved);
      const tokens = estimateDetectTokens(files);
      const reserved = quota.tryReserveAudit(uid, tokens);
      if (!reserved.allowed) {
        return res.status(429).json({ error: reserved.reason });
      }
      refundTokens = tokens;
      refundUid = uid;

      const detected = await detectDomainPersonas(resolved.provider, files, projectName, urlMetadata);
      res.json(detected);
    } catch (err) {
      if (refundTokens > 0) quota.refundAudit(refundUid, refundTokens);
      const message = err instanceof Error ? err.message : 'Failed to auto-detect personas.';
      const status = message.includes('GEMINI_API_KEY') || message.includes('LLM provider') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/audit', requireAuth, async (req: AuthRequest, res) => {
    const projectName =
      typeof req.body?.projectName === 'string' && req.body.projectName.trim()
        ? req.body.projectName.trim().slice(0, 120)
        : 'Submitted App';
    const sourceType: InputMode =
      req.body?.sourceType === 'zip' || req.body?.sourceType === 'url' ? req.body.sourceType : 'paste';
    const files = sanitizeFiles(req.body?.files);
    const filteredOutCount = Math.max(0, Number(req.body?.filteredOutCount) || 0);
    const presetCriteria = Array.isArray(req.body?.presetCriteria) ? req.body.presetCriteria.slice(0, 20) : [];
    const customRules = Array.isArray(req.body?.customRules) ? req.body.customRules.slice(0, 50) : [];
    const personas = Array.isArray(req.body?.personas) ? (req.body.personas as UserPersona[]).slice(0, 10) : [];
    const urlMetadata = req.body?.urlMetadata as UrlInspectionMetadata | undefined;

    if (files.length === 0) {
      return res.status(400).json({ error: 'Please upload a ZIP, inspect a URL, or paste code before running an audit.' });
    }

    const uid = req.user?.uid ?? 'unknown';
    let reservedAuditTokens = 0;

    // Resolve the LLM provider (visitor key > server key > rule-based).
    // This happens BEFORE any SSE headers, so errors stay plain JSON.
    let resolved;
    try {
      resolved = resolveLlmProvider(req.body?.llm);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'LLM provider is misconfigured.';
      return res.status(503).json({ error: message });
    }
    logLlmUse(uid, resolved);
    if (!checkRateLimit(globalLimiter, uid, res)) return;
    if (!checkRateLimit(auditLimiter, uid, res)) return;

    // Quota: token-based for LLM audits, count-only for rule-based audits.
    if (resolved.mode === 'rules' || !resolved.provider) {
      const reserved = quota.tryReserveRequest(uid);
      if (!reserved.allowed) {
        return res.status(429).json({ error: reserved.reason });
      }
    } else {
      const tokens = estimateAuditTokens(files, personas.length > 0);
      const reserved = quota.tryReserveAudit(uid, tokens);
      if (!reserved.allowed) {
        return res.status(429).json({ error: reserved.reason });
      }
      reservedAuditTokens = tokens;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (eventType: string, payload: unknown) => {
      res.write(`data: ${JSON.stringify({ type: eventType, payload })}\n\n`);
    };

    try {
      if (resolved.mode === 'rules' || !resolved.provider) {
        sendEvent('progress', { stepId: 'prepare', status: 'active', detail: 'Running rule-based audit (no AI model)…' });
        const report = runRulesAudit({
          projectName,
          sourceType,
          files,
          filteredOutCount,
          presetCriteria,
          customRules,
          urlMetadata,
        });
        sendEvent('progress', { stepId: 'prepare', status: 'done', detail: 'Rule-based audit complete.' });
        sendEvent('report', report);
        res.end();
        return;
      }

      const report = await runMultiPerspectiveAudit(
        resolved.provider,
        {
          projectName,
          sourceType,
          files,
          filteredOutCount,
          presetCriteria,
          customRules,
          personas,
          urlMetadata,
        },
        (stepId, status, detail) => {
          sendEvent('progress', { stepId, status, detail });
        }
      );

      sendEvent('report', report);
      res.end();
    } catch (err) {
      if (reservedAuditTokens > 0) quota.refundAudit(uid, reservedAuditTokens);
      const message = err instanceof Error ? err.message : 'Audit failed unexpectedly.';
      sendEvent('error', { message });
      res.end();
    }
  });

  app.post('/api/audit/followup', requireAuth, async (req: AuthRequest, res) => {
    let refundTokens = 0;
    let refundUid = 'unknown';
    try {
      const question =
        typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 2000) : '';
      const responderRole =
        typeof req.body?.responderRole === 'string'
          ? req.body.responderRole.trim().slice(0, 140)
          : 'Principal Full-Stack Architect';
      const responderContext =
        typeof req.body?.responderContext === 'string'
          ? req.body.responderContext.slice(0, 4000)
          : '';
      const projectName =
        typeof req.body?.projectName === 'string'
          ? req.body.projectName.trim().slice(0, 120)
          : 'Submitted App';
      const detectedDomain =
        typeof req.body?.detectedDomain === 'string'
          ? req.body.detectedDomain.trim().slice(0, 160)
          : 'Web Application';
      const reportSummary =
        typeof req.body?.reportSummary === 'string'
          ? req.body.reportSummary.slice(0, 2500)
          : '';
      const files = sanitizeFiles(req.body?.files);
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as Array<{ sender: 'user' | 'assistant'; text: string }>)
            .filter(
              (m) =>
                m &&
                (m.sender === 'user' || m.sender === 'assistant') &&
                typeof m.text === 'string'
            )
            .slice(-10)
            .map((m) => ({ sender: m.sender, text: m.text.slice(0, 2000) }))
        : [];

      if (!question) {
        return res.status(400).json({ error: 'Please enter a follow-up question.' });
      }

      const resolved = resolveLlmProvider(req.body?.llm);
      if (resolved.mode === 'rules' || !resolved.provider) {
        return res.status(503).json({
          error:
            'Follow-up questions need an AI model. No LLM provider is configured and no key was supplied — add your own LLM key (see PROVIDERS.md).',
        });
      }
      const uid = req.user?.uid ?? 'unknown';
      if (!checkRateLimit(globalLimiter, uid, res)) return;
      if (!checkRateLimit(auditLimiter, uid, res)) return;
      logLlmUse(uid, resolved);
      const historyChars = history.reduce((n, m) => n + m.text.length, 0);
      const tokens = estimateFollowupTokens(files, question.length, historyChars);
      const reserved = quota.tryReserveAudit(uid, tokens);
      if (!reserved.allowed) {
        return res.status(429).json({ error: reserved.reason });
      }
      refundTokens = tokens;
      refundUid = uid;

      const result = await askAuditFollowup(resolved.provider, {
        projectName,
        detectedDomain,
        reportSummary,
        responderRole,
        responderContext,
        question,
        history,
        files,
      });

      res.json(result);
    } catch (err) {
      if (refundTokens > 0) quota.refundAudit(refundUid, refundTokens);
      const message = err instanceof Error ? err.message : 'Failed to answer follow-up question.';
      const status = message.includes('GEMINI_API_KEY') || message.includes('LLM provider') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            // Vite content-hashes /assets filenames, so they can be
            // cached forever; a new build gets new filenames.
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            // og.png, favicon.svg and other public files.
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.info(`StackAudit AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
