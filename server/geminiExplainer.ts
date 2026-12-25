import { GoogleGenAI } from '@google/genai';
import { buildFallbackExplainer } from '../src/shared/auditor.ts';
import { redactSensitiveText } from '../src/shared/redaction.ts';
import type { AuditReport, EngineerBrief, TopRiskItem } from '../src/shared/types.ts';

const BRIEF_TIMEOUT_MS = 8500;

const SYSTEM_INSTRUCTION = `You are generating the "Engineer Brief" for RigGate, a deterministic robotics pre-flight configuration auditor.
Your ONLY source of truth is the deterministic findings JSON provided by the user.

Strict grounding rules:
1. Never contradict the verdict (BLOCK, WARN, PASS) or invent new findings.
2. NEVER invent numeric safety margins, torque curves, currents, or hardware ratings absent from the findings.
3. plain_english_summary: maximum 3 concise engineering sentences. No hype, no greetings, no emojis.
4. top_risks: array of the highest-priority risks (0 to 5 items). Every item MUST cite an exact rule_id and path from the provided findings.
5. dry_run_checklist: 3 to 5 concrete bench verification steps tied directly to the findings.
6. human_verification_required: 3 to 4 explicit reminders of what static config checks CANNOT prove (real friction, cable snagging, live e-stop behavior, actuator thermal/torque derating, physical clearances).`;

interface RawBriefResponse {
  plain_english_summary?: unknown;
  top_risks?: unknown;
  dry_run_checklist?: unknown;
  human_verification_required?: unknown;
}

function clampSentences(text: string, max = 3): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const parts = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  return parts.slice(0, max).join(' ').trim();
}

function extractStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.code === 'number') return candidate.code;
  const msg = err instanceof Error ? err.message : String(err);
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate[- ]limit/i.test(msg)) return 429;
  if (/\b403\b|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/\b401\b|API_KEY_INVALID|UNAUTHENTICATED/i.test(msg)) return 401;
  return null;
}

function validateTopRisks(raw: unknown, allowedRuleIds: Set<string>): TopRiskItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TopRiskItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const ruleId = typeof obj.rule_id === 'string' ? obj.rule_id.trim() : '';
    const path = typeof obj.path === 'string' ? obj.path.trim() : '';
    const note = typeof obj.note === 'string' ? obj.note.trim() : '';
    if (!ruleId || !note) continue;
    // Keep only risks that cite an actual rule ID from deterministic findings
    if (allowedRuleIds.size > 0 && !allowedRuleIds.has(ruleId)) continue;
    out.push({
      rule_id: ruleId,
      path: path || 'spec',
      note,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export async function generateEngineerBrief(
  report: AuditReport,
  groundedOnly: boolean
): Promise<EngineerBrief> {
  const hasController = report.controllerOverrideCount > 0 || Boolean(report.controllerFormat);

  if (groundedOnly) {
    return buildFallbackExplainer(
      report.status,
      report.findings,
      report.robotName,
      hasController,
      'Grounded-only mode enabled (no external AI call performed).',
      'GROUNDED_ONLY'
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return buildFallbackExplainer(
      report.status,
      report.findings,
      report.robotName,
      hasController,
      'Offline / Fallback Mode — no server Gemini API key configured.',
      'MISSING_KEY'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const safeStr = (val?: string) => (typeof val === 'string' ? redactSensitiveText(val) : undefined);

  const condensedFindings = report.findings.slice(0, 28).map((f) => ({
    severity: f.severity,
    rule_id: f.ruleId,
    source: f.source,
    path: safeStr(f.path),
    line: f.line,
    evidence: f.evidence,
    message: safeStr(f.message),
    observed: safeStr(f.observed),
    expected: safeStr(f.expected),
    fix_hint: safeStr(f.fixHint),
  }));

  const allowedRuleIds = new Set(report.findings.slice(0, 28).map((f) => f.ruleId));

  const payloadText = JSON.stringify(
    {
      verdict: report.status,
      robot_name: safeStr(report.robotName ?? undefined) ?? null,
      format: report.format,
      counts: report.counts,
      task_prompt: redactSensitiveText(report.taskPrompt.slice(0, 400)),
      findings: condensedFindings,
    },
    null,
    2
  );

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const callPromise = ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: SYSTEM_INSTRUCTION,
      input: `Produce a strictly grounded Engineer Brief JSON for this deterministic audit report:\n${payloadText}`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            plain_english_summary: {
              type: 'string',
              description: 'Concise engineering summary, maximum 3 sentences.',
            },
            top_risks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  rule_id: {
                    type: 'string',
                    description: 'Exact rule_id cited from findings.',
                  },
                  path: {
                    type: 'string',
                    description: 'Exact key path or XML tag path cited from findings.',
                  },
                  note: {
                    type: 'string',
                    description: 'One concise sentence explaining why this finding matters.',
                  },
                },
                required: ['rule_id', 'path', 'note'],
              },
              description: 'Up to 5 highest-priority risks grounded in the findings.',
            },
            dry_run_checklist: {
              type: 'array',
              items: { type: 'string' },
              description: '3 to 5 concrete bench dry-run verification steps.',
            },
            human_verification_required: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Explicit items static checks cannot prove (real friction, cable snagging, live e-stop behavior, torque margins).',
            },
          },
          required: [
            'plain_english_summary',
            'top_risks',
            'dry_run_checklist',
            'human_verification_required',
          ],
        },
      },
    });

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error('Engineer Brief request timed out.');
        (timeoutErr as { code?: string }).code = 'ETIMEDOUT';
        reject(timeoutErr);
      }, BRIEF_TIMEOUT_MS);
    });

    const interaction = await Promise.race([callPromise, timeoutPromise]);
    const rawText = interaction.output_text?.trim();

    if (!rawText) {
      return buildFallbackExplainer(
        report.status,
        report.findings,
        report.robotName,
        hasController,
        'Offline / Fallback Mode — AI returned an empty response.',
        'UPSTREAM_ERROR'
      );
    }

    const parsed = JSON.parse(rawText) as RawBriefResponse;
    const summaryRaw =
      typeof parsed.plain_english_summary === 'string' ? parsed.plain_english_summary.trim() : '';
    const summary = summaryRaw ? clampSentences(summaryRaw, 3) : '';

    const topRisks = validateTopRisks(parsed.top_risks, allowedRuleIds);
    const checklist = Array.isArray(parsed.dry_run_checklist)
      ? parsed.dry_run_checklist
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .slice(0, 5)
      : [];
    const humanVerification = Array.isArray(parsed.human_verification_required)
      ? parsed.human_verification_required
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .slice(0, 5)
      : [];

    if (!summary || checklist.length < 3) {
      return buildFallbackExplainer(
        report.status,
        report.findings,
        report.robotName,
        hasController,
        'Offline / Fallback Mode — AI response failed strict schema validation.',
        'UPSTREAM_ERROR'
      );
    }

    const fallbackTemplate = buildFallbackExplainer(
      report.status,
      report.findings,
      report.robotName,
      hasController
    );

    return {
      mode: 'ai',
      plain_english_summary: summary,
      top_risks: topRisks.length > 0 ? topRisks : fallbackTemplate.top_risks,
      dry_run_checklist: checklist,
      human_verification_required:
        humanVerification.length >= 2
          ? humanVerification
          : fallbackTemplate.human_verification_required,
    };
  } catch (err) {
    const code = extractStatusCode(err);
    const isTimeout =
      (err as { code?: string })?.code === 'ETIMEDOUT' ||
      (err instanceof Error && /timed out|abort/i.test(err.message));

    if (isTimeout) {
      return buildFallbackExplainer(
        report.status,
        report.findings,
        report.robotName,
        hasController,
        `Offline / Fallback Mode — AI request timed out after ${BRIEF_TIMEOUT_MS / 1000}s.`,
        'TIMEOUT'
      );
    }

    if (code === 429) {
      return buildFallbackExplainer(
        report.status,
        report.findings,
        report.robotName,
        hasController,
        'Offline / Fallback Mode — API quota/rate limit reached (HTTP 429).',
        'RATE_LIMITED'
      );
    }

    if (code === 401 || code === 403) {
      return buildFallbackExplainer(
        report.status,
        report.findings,
        report.robotName,
        hasController,
        'Offline / Fallback Mode — API key rejected or missing permission.',
        'MISSING_KEY'
      );
    }

    return buildFallbackExplainer(
      report.status,
      report.findings,
      report.robotName,
      hasController,
      'Offline / Fallback Mode — AI brief service unavailable.',
      'UPSTREAM_ERROR'
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
