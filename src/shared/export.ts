import { computeFindingCounts } from './counts';
import {
  RIGGATE_ENGINE_VERSION,
  RIGGATE_RULESET_ID,
  RIGGATE_SCHEMA_VERSION,
  RIGGATE_SCOPE_DISCLAIMER,
  shortDigest,
} from './integrity';
import type { AuditReport } from './types';

export {
  RIGGATE_SCHEMA_VERSION,
  RIGGATE_ENGINE_VERSION,
  RIGGATE_RULESET_ID,
  RIGGATE_SCOPE_DISCLAIMER,
};

function safeUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

const RULE_VERSIONS: Record<string, string> = {
  'URDF-SYNTAX': '1.0',
  'URDF-ROOT': '1.0',
  'YAML-SYNTAX': '1.0',
  'JSON-SYNTAX': '1.0',
  'LINK-DUPLICATE': '1.0',
  'LINK-INERTIAL-MISSING': '1.0',
  'LINK-MASS-INVALID': '1.0',
  'JOINT-DUPLICATE': '1.0',
  'JOINT-PARENT-REF': '1.0',
  'JOINT-CHILD-REF': '1.0',
  'JOINT-SELF-LOOP': '1.0',
  'JOINT-LIMIT-MISSING': '1.0',
  'JOINT-BOUND-NAN': '1.0',
  'JOINT-BOUND-MISSING': '1.0',
  'JOINT-BOUND-INVERTED': '1.1',
  'JOINT-EFFORT-CAP': '1.1',
  'JOINT-EFFORT-MISSING': '1.0',
  'JOINT-VELOCITY-CAP': '1.1',
  'JOINT-VELOCITY-MISSING': '1.0',
  'VAL-NONFINITE': '1.1',
  'VAL-NULL': '1.0',
  'UNIT-DEGREE-SUSPECT': '1.1',
  'UNIT-MILLIMETER-SUSPECT': '1.0',
  'UNIT-VELOCITY-HUGE': '1.0',
  'UNIT-ACCEL-HUGE': '1.0',
  'UNIT-NON-SI': '1.0',
  'DRIFT-UNKNOWN-JOINT': '1.0',
  'DRIFT-VELOCITY-EXCEEDS': '1.0',
  'DRIFT-EFFORT-EXCEEDS': '1.0',
  'DRIFT-LOWER-OUTSIDE': '1.0',
  'DRIFT-UPPER-OUTSIDE': '1.0',
  'TASK-PAYLOAD-EXCEEDS': '1.0',
  'TASK-PAYLOAD-NOCAP': '1.0',
  'TASK-EFFORT-LOW': '1.0',
  'TASK-MOMENT-ARM': '1.0',
  'TASK-SPEED-EXCEEDS': '1.0',
  'TASK-RPM-EXCEEDS': '1.0',
  'TASK-SPEED-CONFLICT': '1.0',
  'TASK-HAZARD-REVIEW': '1.0',
  'PARSE-VALID': '1.0',
  'JOINT-UNIQUE': '1.0',
  'DRIFT-ALIGNED': '1.0',
  'BOUNDS-ORDERED': '1.0',
};

export function formatReportMarkdown(report: AuditReport): string {
  const brief = report.explainer;
  const counts = computeFindingCounts(report.findings);
  const lines: string[] = [];
  lines.push(`# RigGate Pre-Flight Audit Report`);
  lines.push('');
  lines.push(`- **Verdict:** ${report.status}`);
  lines.push(`- **Robot:** ${singleLine(report.robotName ?? 'Unnamed')}`);
  lines.push(`- **Timestamp:** ${safeUtcTimestamp(report.timestamp)}`);
  lines.push(
    `- **Format:** ${report.format.toUpperCase()}${report.controllerFormat ? ` + Controller (${report.controllerFormat.toUpperCase()})` : ''}`
  );
  lines.push(
    `- **Counts:** ${counts.block} BLOCK · ${counts.warn} WARN · ${counts.pass} PASS (${counts.cross} cross-check)`
  );
  lines.push(
    `- **Engine / Provenance:** Engine: Hybrid + Fallback · Brief: ${brief.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback'}${brief.fallbackCode ? ` (${brief.fallbackCode})` : ''}`
  );
  if (report.digests) {
    lines.push(`- **Ruleset ID:** \`${report.digests.rulesetId}\` (\`${report.digests.engineVersion}\`)`);
    lines.push(`- **Composite SHA-256:** \`${report.digests.compositeSha256}\``);
    lines.push(`- **Input Spec SHA-256:** \`${report.digests.inputSpecSha256}\``);
    lines.push(`- **Controller-Set SHA-256:** \`${report.digests.controllerSetSha256}\``);
    lines.push(`- **Task-Note SHA-256:** \`${report.digests.taskNoteSha256}\``);
  }
  lines.push('');

  if (report.taskPrompt.trim()) {
    lines.push('## Intended Task / Payload Note');
    lines.push(report.taskPrompt.trim());
    lines.push('');
  }

  lines.push('## Engineer Brief');
  lines.push(brief.plain_english_summary);
  lines.push('');

  if (brief.top_risks.length > 0) {
    lines.push('### Top Risks');
    for (const r of brief.top_risks) {
      lines.push(`- **${r.rule_id}** (\`${r.path}\`): ${r.note}`);
    }
    lines.push('');
  }

  lines.push('## Deterministic Findings');
  lines.push('');
  lines.push('| Severity | Rule | Path | Observed | Expected | Fix Hint |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const f of report.findings) {
    const loc = f.line ? `${f.path} (L${f.line})` : f.path;
    const esc = (v?: string) => (v ?? '—').replace(/\|/g, '\\|');
    lines.push(
      `| ${f.severity} | ${f.ruleId} | \`${loc}\` | ${esc(f.observed)} | ${esc(f.expected)} | ${esc(f.fixHint ?? f.message)} |`
    );
  }
  lines.push('');

  if (report.skippedCoverage && report.skippedCoverage.length > 0) {
    lines.push('## Skipped / Unchecked Coverage');
    lines.push('');
    lines.push('> Not included in PASS counts — verify separately before energizing hardware.');
    lines.push('');
    for (const item of report.skippedCoverage) {
      lines.push(`- **${item.category}** (\`${item.status}\`): ${item.detail}`);
    }
    lines.push('');
  }

  lines.push('## Dry-Run Checklist');
  for (const item of brief.dry_run_checklist) {
    lines.push(`- [ ] ${item}`);
  }
  lines.push('');

  lines.push('## Human Verification Required');
  for (const item of brief.human_verification_required) {
    lines.push(`- ${item}`);
  }
  lines.push('');

  lines.push('## Scope & Limitations');
  lines.push(RIGGATE_SCOPE_DISCLAIMER);
  lines.push('');

  return lines.join('\n');
}

/**
 * GitHub PR / Issue-ready Markdown pre-flight checklist.
 */
export function formatGitHubPrMarkdown(report: AuditReport): string {
  const brief = report.explainer;
  const counts = computeFindingCounts(report.findings);
  const lines: string[] = [];
  lines.push(`### RigGate Pre-Flight Gate — \`${report.status}\``);
  lines.push('');
  lines.push(
    `**Spec:** \`${report.robotName ?? 'unnamed_spec'}\` · **Format:** \`${report.format.toUpperCase()}\` · **Counts:** \`${counts.block} BLOCK\` / \`${counts.warn} WARN\` / \`${counts.pass} PASS\``
  );
  lines.push('');
  lines.push(`> ${brief.plain_english_summary}`);
  lines.push('');
  lines.push('#### Pre-Flight Checklist');
  for (const item of brief.dry_run_checklist) {
    lines.push(`- [ ] ${item}`);
  }
  lines.push('');
  lines.push('#### Human Sign-Off Required');
  for (const item of brief.human_verification_required) {
    lines.push(`- [ ] ${item}`);
  }
  lines.push('');
  if (report.skippedCoverage && report.skippedCoverage.length > 0) {
    lines.push('#### Skipped / Unchecked Coverage');
    for (const item of report.skippedCoverage) {
      lines.push(`- **${item.category}** (\`${item.status}\`): ${item.detail}`);
    }
    lines.push('');
  }
  lines.push('<details>');
  lines.push(`<summary>Deterministic Findings (${counts.total})</summary>`);
  lines.push('');
  lines.push('| Severity | Rule | Path | Observed | Expected |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const f of report.findings) {
    const loc = f.line ? `${f.path}:L${f.line}` : f.path;
    const esc = (v?: string) => (v ?? '—').replace(/\|/g, '\\|');
    lines.push(`| ${f.severity} | \`${f.ruleId}\` | \`${loc}\` | ${esc(f.observed)} | ${esc(f.expected)} |`);
  }
  lines.push('');
  lines.push('</details>');
  lines.push('');
  if (report.digests) {
    lines.push('<details>');
    lines.push(
      `<summary>Provenance &amp; SHA-256 Digests (\`${shortDigest(report.digests.compositeSha256)}\`)</summary>`
    );
    lines.push('');
    lines.push(
      `- **Engine:** Engine: Hybrid + Fallback · **Brief:** ${brief.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback'}`
    );
    lines.push(`- **Audited (UTC):** \`${report.timestamp}\``);
    lines.push(`- **Ruleset ID:** \`${report.digests.rulesetId}\` (\`${report.digests.engineVersion}\`)`);
    lines.push(`- **Composite SHA-256:** \`${report.digests.compositeSha256}\``);
    lines.push(`- **Input Spec SHA-256:** \`${report.digests.inputSpecSha256}\``);
    lines.push(`- **Controller-Set SHA-256:** \`${report.digests.controllerSetSha256}\``);
    lines.push(`- **Task-Note SHA-256:** \`${report.digests.taskNoteSha256}\``);
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }
  lines.push(
    `_Generated by RigGate (${RIGGATE_ENGINE_VERSION}) · Engine: Hybrid + Fallback (${brief.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback'}) at ${report.timestamp}. ${RIGGATE_SCOPE_DISCLAIMER}_`
  );
  return lines.join('\n');
}

/**
 * Downloadable JSON audit artifact with schema version, engine version, rule versions,
 * SHA-256 digests, provenance metadata, skipped/unchecked coverage, and timestamps.
 */
export function buildAuditArtifactJson(report: AuditReport): string {
  const executedRules = Array.from(new Set(report.findings.map((f) => f.ruleId))).sort();
  const ruleVersions: Record<string, string> = {};
  for (const id of executedRules) {
    ruleVersions[id] = RULE_VERSIONS[id] ?? '1.0';
  }

  const counts = computeFindingCounts(report.findings);
  const exportedAt = new Date().toISOString();
  const briefModeLabel = report.explainer.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback';

  const artifact = {
    schema_version: RIGGATE_SCHEMA_VERSION,
    engine_version: RIGGATE_ENGINE_VERSION,
    ruleset_id: report.digests?.rulesetId ?? RIGGATE_RULESET_ID,
    exported_at: exportedAt,
    audited_at: report.timestamp,
    scope_limitations: RIGGATE_SCOPE_DISCLAIMER,
    verdict: report.status,
    robot_name: report.robotName,
    format: report.format,
    controller_format: report.controllerFormat,
    provenance: {
      engine_mode: 'Engine: Hybrid + Fallback',
      brief_mode: briefModeLabel,
      fallback_code: report.explainer.fallbackCode ?? null,
      audited_at_utc: report.timestamp,
      exported_at_utc: exportedAt,
      ruleset_id: report.digests?.rulesetId ?? RIGGATE_RULESET_ID,
      engine_version: report.digests?.engineVersion ?? RIGGATE_ENGINE_VERSION,
    },
    digests: report.digests
      ? {
          algorithm: report.digests.algorithm,
          ruleset_id: report.digests.rulesetId,
          engine_version: report.digests.engineVersion,
          input_spec_sha256: report.digests.inputSpecSha256,
          controller_set_sha256: report.digests.controllerSetSha256,
          task_note_sha256: report.digests.taskNoteSha256,
          composite_sha256: report.digests.compositeSha256,
        }
      : null,
    counts: {
      block: counts.block,
      warn: counts.warn,
      pass: counts.pass,
      cross_check: counts.cross,
      total: counts.total,
    },
    rule_versions: ruleVersions,
    skipped_coverage: report.skippedCoverage ?? [],
    task_prompt: report.taskPrompt,
    findings: report.findings.map((f) => ({
      ...f,
      rule_version: ruleVersions[f.ruleId] ?? '1.0',
    })),
    joints: report.joints,
    controller_joints: report.controllerJoints,
    engineer_brief: report.explainer,
  };

  return JSON.stringify(artifact, null, 2);
}

/**
 * Starter GitHub Actions workflow snippet referencing RigGate's exported JSON and Markdown reports.
 */
export function formatCiGateSnippet(report: AuditReport): string {
  const slug = (report.robotName ?? 'robot-spec')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'robot-spec';
  const jsonPath = `riggate/riggate-${slug}-audit.json`;
  const mdPath = `riggate/riggate-${slug}-pr-checklist.md`;

  const safeRobot = singleLine(report.robotName ?? 'robot spec');
  return [
    `# Starter GitHub Actions pre-flight gate for ${safeRobot}`,
    `# Commit exported RigGate artifacts to ${jsonPath} and ${mdPath}.`,
    `# ${RIGGATE_SCOPE_DISCLAIMER}`,
    `name: RigGate Pre-Flight Gate`,
    ``,
    `on:`,
    `  pull_request:`,
    `    paths:`,
    `      - '**/*.urdf'`,
    `      - '**/*.yaml'`,
    `      - '**/*.yml'`,
    `      - '**/*.json'`,
    `      - 'riggate/**'`,
    ``,
    `jobs:`,
    `  verify-riggate-artifact:`,
    `    runs-on: ubuntu-latest`,
    `    steps:`,
    `      - uses: actions/checkout@v4`,
    ``,
    `      - name: Check RigGate JSON verdict`,
    `        run: |`,
    `          REPORT="${jsonPath}"`,
    `          if [ ! -f "$REPORT" ]; then`,
    `            echo "::error::Missing RigGate report at $REPORT (export from RigGate first)."`,
    `            exit 1`,
    `          fi`,
    `          VERDICT=$(jq -r '.verdict' "$REPORT")`,
    `          BLOCKS=$(jq -r '.counts.block' "$REPORT")`,
    `          WARNS=$(jq -r '.counts.warn' "$REPORT")`,
    `          echo "RigGate verdict=$VERDICT block=$BLOCKS warn=$WARNS"`,
    `          if [ "$VERDICT" = "BLOCK" ] || [ "$BLOCKS" -gt 0 ]; then`,
    `            echo "::error::RigGate pre-flight gate blocked ($BLOCKS blocker(s))."`,
    `            exit 1`,
    `          fi`,
    ``,
    `      - name: Attach Markdown checklist to job summary`,
    `        if: always()`,
    `        run: |`,
    `          if [ -f "${mdPath}" ]; then`,
    `            cat "${mdPath}" >> "$GITHUB_STEP_SUMMARY"`,
    `          fi`,
  ].join('\n');
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
