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
import type { AuditedFile, InputMode, UrlInspectionMetadata, UserPersona } from './src/types/audit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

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
    .slice(0, 120)
    .map((item) => ({
      path: String(item.path).slice(0, 300),
      content: String(item.content).slice(0, 150_000),
      size: Number(item.size) || String(item.content).length,
      language: typeof item.language === 'string' ? item.language.slice(0, 32) : 'text',
    }));
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/fetch-url', async (req, res) => {
    try {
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

  app.post('/api/personas/detect', async (req, res) => {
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

      const detected = await detectDomainPersonas(files, projectName, urlMetadata);
      res.json(detected);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to auto-detect personas.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/audit', async (req, res) => {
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

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (eventType: string, payload: unknown) => {
      res.write(`data: ${JSON.stringify({ type: eventType, payload })}\n\n`);
    };

    try {
      const report = await runMultiPerspectiveAudit(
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
      const message = err instanceof Error ? err.message : 'Audit failed unexpectedly.';
      sendEvent('error', { message });
      res.end();
    }
  });

  app.post('/api/audit/followup', async (req, res) => {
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

      const result = await askAuditFollowup({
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
      const message = err instanceof Error ? err.message : 'Failed to answer follow-up question.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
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
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StackAudit AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
