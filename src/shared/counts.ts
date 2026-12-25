import type { AuditCounts, Finding, Severity } from './types';

export type FindingFilterMode = 'ALL' | Severity | 'CROSS';

export interface DerivedFindingCounts extends AuditCounts {
  cross: number;
}

/**
 * Single source of truth for classifying cross-file drift and task-mismatch findings.
 */
export function isCrossCheckFinding(finding: Finding): boolean {
  return (
    finding.evidence === 'Cross-File Drift' ||
    finding.evidence === 'Task Heuristic' ||
    finding.ruleId.startsWith('DRIFT-') ||
    finding.ruleId.startsWith('TASK-')
  );
}

/**
 * Compute every severity and cross-check count directly from the active findings array.
 */
export function computeFindingCounts(findings: Finding[]): DerivedFindingCounts {
  let block = 0;
  let warn = 0;
  let pass = 0;
  let cross = 0;

  for (const finding of findings) {
    if (finding.severity === 'BLOCK') block += 1;
    else if (finding.severity === 'WARN') warn += 1;
    else if (finding.severity === 'PASS') pass += 1;

    if (isCrossCheckFinding(finding)) cross += 1;
  }

  return {
    block,
    warn,
    pass,
    cross,
    total: findings.length,
  };
}

export function matchesFindingFilter(finding: Finding, filter: FindingFilterMode): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'CROSS') return isCrossCheckFinding(finding);
  return finding.severity === filter;
}
