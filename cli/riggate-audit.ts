#!/usr/bin/env -S tsx
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAuditArtifactJson,
  computeFindingCounts,
  formatGitHubPrMarkdown,
  formatReportMarkdown,
  getBlindSpotNote,
  PRESET_FIXTURES,
  RIGGATE_ENGINE_VERSION,
  RIGGATE_RULESET_ID,
  runDeterministicAudit,
  scanSensitiveContent,
  type ConfigFormat,
} from '../src/core/index.ts';

const MAX_TEXT_BYTES = 250_000;
const MAX_TASK_CHARS = 4_000;
const ALLOWED_FORMATS = new Set<ConfigFormat>(['auto', 'urdf', 'yaml', 'json']);

interface CliArgs {
  specPath?: string;
  controllerPath?: string;
  task?: string;
  taskFile?: string;
  format: ConfigFormat;
  controllerFormat: ConfigFormat;
  fixtureId?: string;
  jsonOut?: string;
  mdOut?: string;
  prMdOut?: string;
  failOnWarn: boolean;
  quiet: boolean;
  help: boolean;
}

function printHelp() {
  console.log(`RigGate Headless Pre-Flight Auditor (${RIGGATE_ENGINE_VERSION} · ${RIGGATE_RULESET_ID})

Usage:
  npm run audit -- <spec-file> [options]
  npm run audit -- --fixture <preset-id> [options]

Options:
  --controller <file>         Optional controller override YAML/JSON file
  --task <text>               Intended task / payload note
  --task-file <file>          Read task / payload note from file
  --format <fmt>              auto | urdf | yaml | json (default: auto)
  --controller-format <fmt>   auto | urdf | yaml | json (default: auto)
  --fixture <id>              Run a bundled fixture (${PRESET_FIXTURES.map((p) => p.id).join(', ')})
  --json-out <file>           Write JSON audit artifact (includes SHA-256 digests)
  --md-out <file>             Write full Markdown report
  --pr-md-out <file>          Write GitHub PR checklist Markdown report
  --fail-on-warn              Exit with code 1 on WARN as well as BLOCK
  --quiet                     Suppress detailed finding rows in stdout
  -h, --help                  Show this help message

Exit codes:
  0  PASS (or WARN without --fail-on-warn)
  1  BLOCK (or WARN with --fail-on-warn)
  2  Invalid usage, missing file, or oversized input`);
}

function parseFormat(raw: string | undefined, flag: string): ConfigFormat {
  if (!raw || !ALLOWED_FORMATS.has(raw as ConfigFormat)) {
    throw new Error(`Invalid ${flag} value "${raw ?? ''}". Expected auto, urdf, yaml, or json.`);
  }
  return raw as ConfigFormat;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    format: 'auto',
    controllerFormat: 'auto',
    failOnWarn: false,
    quiet: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      args.help = true;
    } else if (token === '--fail-on-warn') {
      args.failOnWarn = true;
    } else if (token === '--quiet') {
      args.quiet = true;
    } else if (token === '--controller') {
      args.controllerPath = argv[++i];
    } else if (token === '--task') {
      args.task = argv[++i];
    } else if (token === '--task-file') {
      args.taskFile = argv[++i];
    } else if (token === '--format') {
      args.format = parseFormat(argv[++i], '--format');
    } else if (token === '--controller-format') {
      args.controllerFormat = parseFormat(argv[++i], '--controller-format');
    } else if (token === '--fixture') {
      args.fixtureId = argv[++i];
    } else if (token === '--json-out') {
      args.jsonOut = argv[++i];
    } else if (token === '--md-out') {
      args.mdOut = argv[++i];
    } else if (token === '--pr-md-out') {
      args.prMdOut = argv[++i];
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    } else if (!args.specPath) {
      args.specPath = token;
    } else {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
  }

  return args;
}

function readUtf8WithLimit(filePath: string, maxBytes: number, label: string): string {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`${label} is not a regular file: ${resolved}`);
  }
  if (stat.size > maxBytes) {
    throw new Error(`${label} exceeds ${Math.round(maxBytes / 1000)} KB limit: ${resolved}`);
  }
  return fs.readFileSync(resolved, 'utf8');
}

function writeFileEnsuringDir(filePath: string, content: string): string {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
  return resolved;
}

function main() {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[RigGate CLI] ${err instanceof Error ? err.message : 'Invalid arguments.'}`);
    process.exit(2);
  }

  if (args.help || (!args.specPath && !args.fixtureId)) {
    printHelp();
    process.exit(args.help ? 0 : 2);
  }

  let configText = '';
  let controllerText = '';
  let taskPrompt = '';
  let format: ConfigFormat = args.format;
  let controllerFormat: ConfigFormat = args.controllerFormat;
  let sourceLabel = '';

  try {
    if (args.fixtureId) {
      const preset = PRESET_FIXTURES.find((p) => p.id === args.fixtureId);
      if (!preset) {
        throw new Error(
          `Unknown fixture "${args.fixtureId}". Available: ${PRESET_FIXTURES.map((p) => p.id).join(', ')}`
        );
      }
      configText = preset.configText;
      controllerText = preset.controllerText;
      taskPrompt = args.task ?? preset.taskPrompt;
      format = args.format === 'auto' ? preset.format : args.format;
      controllerFormat =
        args.controllerFormat === 'auto' ? preset.controllerFormat : args.controllerFormat;
      sourceLabel = `fixture:${preset.id}`;
    } else {
      configText = readUtf8WithLimit(args.specPath!, MAX_TEXT_BYTES, 'Spec file');
      sourceLabel = args.specPath!;
      if (args.controllerPath) {
        controllerText = readUtf8WithLimit(
          args.controllerPath,
          MAX_TEXT_BYTES,
          'Controller file'
        );
      }
      if (args.taskFile) {
        taskPrompt = readUtf8WithLimit(args.taskFile, MAX_TASK_CHARS * 2, 'Task file').trim();
      } else if (args.task) {
        taskPrompt = args.task;
      }
    }

    if (taskPrompt.length > MAX_TASK_CHARS) {
      throw new Error(`Task prompt exceeds ${MAX_TASK_CHARS} character limit.`);
    }
  } catch (err) {
    console.error(`[RigGate CLI] ${err instanceof Error ? err.message : 'Unable to read input.'}`);
    process.exit(2);
  }

  const redaction = scanSensitiveContent([
    { text: configText },
    { text: controllerText },
    { text: taskPrompt },
  ]);
  if (redaction.hasSensitiveContent) {
    const summary = redaction.categories
      .map((c) => `${c.label} (L${c.lines.join(', ')})`)
      .join(' · ');
    console.error(`[RigGate CLI] Redaction warning: detected ${summary}.`);
  }

  const report = runDeterministicAudit({
    configText,
    format,
    controllerText,
    controllerFormat,
    taskPrompt,
  });
  const counts = computeFindingCounts(report.findings);

  console.log(`RigGate Pre-Flight Audit — ${report.status}`);
  console.log(`Source:     ${sourceLabel}`);
  console.log(`Ruleset:    ${report.digests?.rulesetId ?? RIGGATE_RULESET_ID} (${RIGGATE_ENGINE_VERSION})`);
  console.log(
    `Counts:     ${counts.block} BLOCK · ${counts.warn} WARN · ${counts.pass} PASS (${counts.cross} cross-check)`
  );
  if (report.parseBlocked) {
    console.log(`Parse:      BLOCKED (downstream link/joint counts suppressed)`);
  } else {
    console.log(`Topology:   ${report.linkCount} Links · ${report.jointCount} Joints`);
  }
  if (report.digests) {
    console.log(`SHA-256:    composite=${report.digests.compositeSha256}`);
    console.log(`            spec=${report.digests.inputSpecSha256}`);
    console.log(`            controller=${report.digests.controllerSetSha256}`);
    console.log(`            task=${report.digests.taskNoteSha256}`);
  }
  if (report.skippedCoverage && report.skippedCoverage.length > 0) {
    console.log(`Unchecked:  ${report.skippedCoverage.length} coverage item(s) not included in PASS`);
  }

  if (!args.quiet) {
    console.log('');
    for (const f of report.findings) {
      const loc = f.line ? `${f.path}:L${f.line}` : f.path;
      const blindSpot = getBlindSpotNote(f);
      console.log(`  [${f.severity}] ${f.ruleId} (${loc}) — ${f.message}`);
      if (f.severity !== 'PASS') {
        console.log(`         Blind spot (${blindSpot.tag}): ${blindSpot.note}`);
      }
    }
  }

  if (args.jsonOut) {
    const out = writeFileEnsuringDir(args.jsonOut, buildAuditArtifactJson(report));
    console.log(`Wrote JSON artifact: ${out}`);
  }
  if (args.mdOut) {
    const out = writeFileEnsuringDir(args.mdOut, formatReportMarkdown(report));
    console.log(`Wrote Markdown report: ${out}`);
  }
  if (args.prMdOut) {
    const out = writeFileEnsuringDir(args.prMdOut, formatGitHubPrMarkdown(report));
    console.log(`Wrote PR Markdown report: ${out}`);
  }

  if (report.status === 'BLOCK') {
    process.exit(1);
  }
  if (report.status === 'WARN' && args.failOnWarn) {
    process.exit(1);
  }
  process.exit(0);
}

main();
