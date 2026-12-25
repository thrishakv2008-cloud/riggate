/**
 * RigGate Deterministic Core — Framework-agnostic, zero-DOM, zero-Vite module.
 * Shared verbatim by the web UI, Express API server, headless CLI, and test suite.
 */
export { buildFallbackExplainer, detectFormat, runDeterministicAudit } from '../shared/auditor.ts';
export { evaluateStaleness, type AuditSnapshot, type StalenessState } from '../shared/auditState.ts';
export {
  computeFindingCounts,
  isCrossCheckFinding,
  matchesFindingFilter,
  type DerivedFindingCounts,
  type FindingFilterMode,
} from '../shared/counts.ts';
export { buildSkippedCoverage } from '../shared/coverage.ts';
export {
  buildAuditArtifactJson,
  formatCiGateSnippet,
  formatGitHubPrMarkdown,
  formatReportMarkdown,
} from '../shared/export.ts';
export {
  computeAuditDigests,
  RIGGATE_ENGINE_VERSION,
  RIGGATE_RULESET_ID,
  RIGGATE_SCHEMA_VERSION,
  RIGGATE_SCOPE_DISCLAIMER,
  sha256Hex,
  shortDigest,
} from '../shared/integrity.ts';
export { computeLineDiff, formatUnifiedPatch, getSuggestedFix } from '../shared/patcher.ts';
export { DEFAULT_PRESET, PRESET_FIXTURES } from '../shared/presets.ts';
export {
  redactSensitiveText,
  scanSensitiveContent,
  type RedactionCategoryMatch,
  type RedactionScanResult,
} from '../shared/redaction.ts';
export { getBlindSpotNote, type BlindSpotNote } from './blindSpots.ts';
export type {
  AuditCounts,
  AuditDigests,
  AuditReport,
  AuditRequestPayload,
  ConfigFormat,
  ConfigSource,
  DetectedFormat,
  DiffLine,
  EngineerBrief,
  EvidenceKind,
  Finding,
  FixKind,
  JointSpec,
  PresetFixture,
  Severity,
  SkippedCoverageItem,
  SuggestedFix,
  TopRiskItem,
} from '../shared/types.ts';
