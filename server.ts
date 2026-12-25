import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runDeterministicAudit } from './src/shared/auditor.ts';
import { PRESET_FIXTURES } from './src/shared/presets.ts';
import { scanSensitiveContent } from './src/shared/redaction.ts';
import type {
  AuditReport,
  AuditRequestPayload,
  ConfigFormat,
  Severity,
} from './src/shared/types.ts';
import { generateEngineerBrief } from './server/geminiExplainer.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3000);
const MAX_TEXT_LENGTH = 250_000;
const MAX_TASK_LENGTH = 4_000;
const MAX_BRIEF_FINDINGS = 200;
const REQUEST_TIMEOUT_MS = 15_000;
const ALLOWED_FORMATS = new Set<ConfigFormat>(['auto', 'urdf', 'yaml', 'json']);
const ALLOWED_SEVERITIES = new Set<Severity>(['BLOCK', 'WARN', 'PASS']);

function normalizeFormat(raw: unknown): ConfigFormat {
  if (typeof raw === 'string' && ALLOWED_FORMATS.has(raw as ConfigFormat)) {
    return raw as ConfigFormat;
  }
  return 'auto';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeReportForBrief(raw: Record<string, unknown>): AuditReport | null {
  if (!ALLOWED_SEVERITIES.has(raw.status as Severity)) return null;
  if (!Array.isArray(raw.findings) || raw.findings.length > MAX_BRIEF_FINDINGS) return null;

  const validFindings = raw.findings.every(
    (item) =>
      isRecord(item) &&
      typeof item.ruleId === 'string' &&
      ALLOWED_SEVERITIES.has(item.severity as Severity) &&
      typeof item.path === 'string' &&
      typeof item.message === 'string'
  );
  if (!validFindings) return null;

  return raw as unknown as AuditReport;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.json({ limit: '600kb' }));

  // Safe JSON parse error handler — never leaks stack traces or raw bodies
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (isRecord(err) && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
        res.status(400).json({ error: 'Malformed JSON request body.' });
        return;
      }
      if (isRecord(err) && err.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload exceeds 600 KB limit.' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/health', (_req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const aiConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
    res.json({
      ok: true,
      deterministicEngine: true,
      aiExplainerConfigured: aiConfigured,
    });
  });

  app.get('/api/presets', (_req, res) => {
    res.json({ presets: PRESET_FIXTURES });
  });

  app.post('/api/audit', async (req, res) => {
    res.setTimeout(REQUEST_TIMEOUT_MS, () => {
      if (!res.headersSent) {
        res.status(504).json({ error: 'Audit request timed out. Run checks locally or retry.' });
      }
    });

    const body = req.body;
    if (!isRecord(body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    if (
      (body.configText !== undefined && typeof body.configText !== 'string') ||
      (body.controllerText !== undefined && typeof body.controllerText !== 'string') ||
      (body.taskPrompt !== undefined && typeof body.taskPrompt !== 'string')
    ) {
      res.status(400).json({ error: 'Config, controller, and task fields must be strings.' });
      return;
    }

    const configText = (body.configText as string | undefined) ?? '';
    const controllerText = (body.controllerText as string | undefined) ?? '';
    const taskPrompt = (body.taskPrompt as string | undefined) ?? '';

    // Support both groundedOnly (preferred) and legacy useAi boolean
    const groundedOnly =
      typeof body.groundedOnly === 'boolean'
        ? body.groundedOnly
        : typeof body.useAi === 'boolean'
          ? !body.useAi
          : true;

    if (configText.length > MAX_TEXT_LENGTH || controllerText.length > MAX_TEXT_LENGTH) {
      res.status(413).json({ error: 'Configuration text exceeds 250 KB limit.' });
      return;
    }

    if (taskPrompt.length > MAX_TASK_LENGTH) {
      res.status(413).json({ error: 'Task prompt exceeds 4,000 character limit.' });
      return;
    }

    const payload: AuditRequestPayload = {
      configText,
      format: normalizeFormat(body.format),
      controllerText,
      controllerFormat: normalizeFormat(body.controllerFormat),
      taskPrompt,
    };

    try {
      const deterministicReport = runDeterministicAudit(payload);
      const redaction = scanSensitiveContent([
        { text: configText },
        { text: controllerText },
        { text: taskPrompt },
      ]);
      const brief = await generateEngineerBrief(deterministicReport, groundedOnly);
      if (res.headersSent) return;
      res.json({
        ...deterministicReport,
        explainer: brief,
        redactionWarnings: redaction.hasSensitiveContent ? redaction.categories : undefined,
      });
    } catch {
      console.error('[RigGate] Audit request failed.');
      if (!res.headersSent) {
        res.status(500).json({ error: 'Audit engine encountered an unexpected error.' });
      }
    }
  });

  // Dedicated Engineer Brief endpoint grounded strictly in a verified deterministic report JSON
  app.post('/api/brief', async (req, res) => {
    res.setTimeout(REQUEST_TIMEOUT_MS, () => {
      if (!res.headersSent) {
        res.status(504).json({ error: 'Engineer Brief request timed out.' });
      }
    });

    const body = req.body;
    if (!isRecord(body) || !isRecord(body.report)) {
      res.status(400).json({ error: 'Request body must include a deterministic report object.' });
      return;
    }

    const report = sanitizeReportForBrief(body.report);
    if (!report) {
      res.status(400).json({
        error: 'Report must contain a valid status (BLOCK/WARN/PASS) and up to 200 structured findings.',
      });
      return;
    }

    const groundedOnly = body.groundedOnly === true;

    try {
      const brief = await generateEngineerBrief(report, groundedOnly);
      if (res.headersSent) return;
      res.json({ engineerBrief: brief });
    } catch {
      console.error('[RigGate] Engineer Brief request failed.');
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to generate Engineer Brief.' });
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[RigGate] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[RigGate] Fatal startup error:', err);
  process.exit(1);
});
