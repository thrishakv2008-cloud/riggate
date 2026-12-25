export type Severity = 'BLOCK' | 'WARN' | 'PASS';

export type ConfigFormat = 'auto' | 'urdf' | 'yaml' | 'json';

export type DetectedFormat = 'urdf' | 'yaml' | 'json' | 'unknown';

export type ConfigSource = 'primary' | 'controller' | 'task';

export type EvidenceKind =
  | 'Rule Failure'
  | 'Parse Error'
  | 'Cross-File Drift'
  | 'Task Heuristic'
  | 'Verified';

export type FixKind = 'syntax' | 'bounds' | 'numeric';

export interface SuggestedFix {
  findingId: string;
  ruleId: string;
  source: 'primary' | 'controller';
  fixKind: FixKind;
  label: string;
  disclaimer: string;
  line: number;
  beforeSnippet: string;
  afterSnippet: string;
  nextText: string;
}

export interface DiffLine {
  type: 'same' | 'del' | 'add';
  beforeLine: number | null;
  afterLine: number | null;
  text: string;
}

export interface Finding {
  id: string;
  ruleId: string;
  severity: Severity;
  source: ConfigSource;
  path: string;
  line: number | null;
  message: string;
  observed?: string;
  expected?: string;
  fixHint?: string;
  evidence: EvidenceKind;
  detail?: string;
}

export interface JointSpec {
  name: string;
  type: string;
  source: 'primary' | 'controller';
  parent?: string;
  child?: string;
  lower: number | null;
  upper: number | null;
  effort: number | null;
  velocity: number | null;
  unit: 'rad' | 'm' | 'unknown';
  line: number | null;
  hasIssue: Severity | null;
}

export interface TopRiskItem {
  rule_id: string;
  path: string;
  note: string;
}

export interface EngineerBrief {
  mode: 'ai' | 'fallback';
  plain_english_summary: string;
  top_risks: TopRiskItem[];
  dry_run_checklist: string[];
  human_verification_required: string[];
  fallbackCode?: 'GROUNDED_ONLY' | 'MISSING_KEY' | 'RATE_LIMITED' | 'TIMEOUT' | 'UPSTREAM_ERROR';
  notice?: string;
}

export interface AuditCounts {
  block: number;
  warn: number;
  pass: number;
  total: number;
}

export interface AuditDigests {
  algorithm: 'sha256';
  rulesetId: string;
  engineVersion: string;
  inputSpecSha256: string;
  controllerSetSha256: string;
  taskNoteSha256: string;
  compositeSha256: string;
}

export interface SkippedCoverageItem {
  id: string;
  category: string;
  status: 'skipped' | 'unchecked';
  detail: string;
}

export interface AuditReport {
  status: Severity;
  timestamp: string;
  robotName: string | null;
  format: DetectedFormat;
  controllerFormat: DetectedFormat | null;
  counts: AuditCounts;
  linkCount: number;
  jointCount: number;
  controllerOverrideCount: number;
  parseBlocked?: boolean;
  controllerParseBlocked?: boolean;
  digests?: AuditDigests;
  skippedCoverage?: SkippedCoverageItem[];
  findings: Finding[];
  joints: JointSpec[];
  controllerJoints: JointSpec[];
  explainer: EngineerBrief;
  taskPrompt: string;
}

export interface PresetFixture {
  id: string;
  name: string;
  expectedVerdict: Severity;
  format: ConfigFormat;
  controllerFormat: ConfigFormat;
  description: string;
  configText: string;
  controllerText: string;
  taskPrompt: string;
}

export interface AuditRequestPayload {
  configText: string;
  format?: ConfigFormat;
  controllerText?: string;
  controllerFormat?: ConfigFormat;
  taskPrompt?: string;
}
