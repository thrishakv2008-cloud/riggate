import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  CornerDownLeft,
  OctagonX,
  Wrench,
} from 'lucide-react';
import { getBlindSpotNote } from '../core/blindSpots';
import {
  computeFindingCounts,
  matchesFindingFilter,
  type FindingFilterMode,
} from '../shared/counts';
import type { Finding, FixKind, Severity, SuggestedFix } from '../shared/types';

interface FindingsTableProps {
  findings: Finding[];
  filter: FindingFilterMode;
  onFilterChange: (filter: FindingFilterMode) => void;
  activeFindingId: string | null;
  fixesByFindingId: Record<string, SuggestedFix>;
  onJumpToFinding: (finding: Finding) => void;
  onApplyFix: (fix: SuggestedFix) => void;
}

const SEVERITY_META: Record<
  Severity,
  { label: string; colorClass: string; Icon: typeof OctagonX }
> = {
  BLOCK: { label: 'BLOCK', colorClass: 'text-verdict-block', Icon: OctagonX },
  WARN: { label: 'WARN', colorClass: 'text-verdict-warn', Icon: AlertTriangle },
  PASS: { label: 'PASS', colorClass: 'text-verdict-pass', Icon: Check },
};

const MINOR_WARNING_RULES = new Set([
  'VAL-NULL',
  'UNIT-NON-SI',
  'LINK-INERTIAL-MISSING',
  'URDF-ROBOT-NAME',
  'TASK-HAZARD-REVIEW',
]);

const FIX_KIND_LABELS: Record<FixKind, string> = {
  syntax: 'Closes Syntax',
  bounds: 'Swaps Bounds',
  numeric: 'Draft Numeric',
};

function isMinorWarning(finding: Finding): boolean {
  return finding.severity === 'WARN' && MINOR_WARNING_RULES.has(finding.ruleId);
}

export function FindingsTable({
  findings,
  filter,
  onFilterChange,
  activeFindingId,
  fixesByFindingId,
  onJumpToFinding,
  onApplyFix,
}: FindingsTableProps) {
  const [minorOpen, setMinorOpen] = useState(false);
  const [pendingFixId, setPendingFixId] = useState<string | null>(null);

  const counts = useMemo(() => computeFindingCounts(findings), [findings]);

  const filtered = useMemo(
    () => findings.filter((f) => matchesFindingFilter(f, filter)),
    [findings, filter]
  );

  const { primaryRows, minorRows } = useMemo(() => {
    if (filter === 'WARN' || filter === 'CROSS') {
      return { primaryRows: filtered, minorRows: [] as Finding[] };
    }
    const primary: Finding[] = [];
    const minor: Finding[] = [];
    for (const f of filtered) {
      if (isMinorWarning(f)) minor.push(f);
      else primary.push(f);
    }
    return { primaryRows: primary, minorRows: minor };
  }, [filtered, filter]);

  const severityTabs: Array<{ key: FindingFilterMode; label: string; count: number }> = [
    { key: 'ALL', label: 'All', count: counts.total },
    { key: 'BLOCK', label: 'Block', count: counts.block },
    { key: 'WARN', label: 'Warn', count: counts.warn },
    { key: 'PASS', label: 'Pass', count: counts.pass },
  ];

  const renderFindingRow = (finding: Finding) => {
    const meta = SEVERITY_META[finding.severity];
    const Icon = meta.Icon;
    const clickable = finding.line !== null && finding.source !== 'task';
    const isActive = activeFindingId === finding.id;
    const fix = fixesByFindingId[finding.id];
    const isConfirming = Boolean(fix && pendingFixId === fix.findingId);
    const blindSpot = getBlindSpotNote(finding);
    const inlineDiffTitle = fix
      ? `- ${fix.beforeSnippet.trim()}  →  + ${fix.afterSnippet.trim()}`
      : undefined;

    return (
      <div
        key={finding.id}
        onClick={() => {
          if (clickable) onJumpToFinding(finding);
        }}
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        aria-current={isActive ? 'true' : undefined}
        onKeyDown={(e) => {
          if (clickable && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onJumpToFinding(finding);
          }
        }}
        className={`group grid grid-cols-1 gap-1.5 px-4 py-3 transition-colors sm:grid-cols-[72px_1fr] sm:gap-3 ${
          isActive
            ? 'bg-accent/[0.08] ring-1 ring-inset ring-accent/45'
            : clickable
              ? 'cursor-pointer hover:bg-white/[0.025]'
              : ''
        }`}
      >
        <div
          className={`flex items-start gap-1.5 pt-0.5 font-mono text-[11px] uppercase tracking-[0.06em] font-semibold ${meta.colorClass}`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{meta.label}</span>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono text-ink-muted">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="font-semibold text-ink-primary">{finding.ruleId}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate text-ink-secondary">{finding.path}</span>
              {finding.line !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-accent tabular-nums font-medium">L{finding.line}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] uppercase tracking-[0.05em] text-ink-muted">
                {finding.evidence}
              </span>
              {clickable && (
                <CornerDownLeft
                  className={`h-3.5 w-3.5 transition-opacity ${
                    isActive
                      ? 'text-accent opacity-100'
                      : 'text-ink-muted opacity-0 group-hover:opacity-100'
                  }`}
                  aria-hidden="true"
                />
              )}
            </div>
          </div>

          <p className="mt-1 text-[13px] leading-snug text-ink-primary">{finding.message}</p>

          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
            {finding.observed && (
              <div className="flex items-baseline gap-1.5 min-w-0">
                <dt className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                  Observed
                </dt>
                <dd className="truncate font-mono text-ink-primary tabular-nums">
                  {finding.observed}
                </dd>
              </div>
            )}
            {finding.expected && (
              <div className="flex items-baseline gap-1.5 min-w-0">
                <dt className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                  Expected
                </dt>
                <dd className="truncate font-mono text-ink-secondary tabular-nums">
                  {finding.expected}
                </dd>
              </div>
            )}
            {finding.fixHint && (
              <div className="flex items-baseline gap-1.5 sm:col-span-2">
                <dt className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                  Fix
                </dt>
                <dd className="text-ink-secondary leading-snug">{finding.fixHint}</dd>
              </div>
            )}
            {finding.detail && (
              <div className="flex items-baseline gap-1.5 sm:col-span-2">
                <dt className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                  Parser
                </dt>
                <dd className="truncate font-mono text-ink-muted">{finding.detail}</dd>
              </div>
            )}
            <div className="flex items-baseline gap-1.5 sm:col-span-2">
              <dt className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-muted">
                Blind spot
              </dt>
              <dd className="text-ink-muted leading-snug">
                <span className="font-mono text-ink-secondary">{blindSpot.tag}:</span>{' '}
                {blindSpot.note}
              </dd>
            </div>
          </dl>

          {fix && (
            <div
              className="mt-2.5 flex flex-col gap-1.5 border-t border-bench-line/70 pt-2"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                title={inlineDiffTitle}
                className="flex min-w-0 items-center gap-1.5 truncate font-mono text-xs tabular-nums"
              >
                <span className="truncate text-verdict-block">- {fix.beforeSnippet.trim()}</span>
                <span className="shrink-0 text-ink-muted" aria-hidden="true">
                  →
                </span>
                <span className="truncate text-verdict-pass">+ {fix.afterSnippet.trim()}</span>
              </div>

              {isConfirming ? (
                <div className="rounded-[3px] border border-accent/45 bg-bench-bg px-3 py-2 font-mono text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-ink-secondary">
                    <span className="font-medium text-ink-primary">
                      {FIX_KIND_LABELS[fix.fixKind]} · L{fix.line}
                    </span>
                    <span className="text-verdict-warn">{fix.disclaimer}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingFixId(null);
                        onApplyFix(fix);
                      }}
                      className="flex h-7 cursor-pointer items-center gap-1.5 rounded-[3px] bg-accent px-2.5 font-sans text-xs font-semibold text-[#031014] transition-colors hover:bg-accent-hover whitespace-nowrap shrink-0"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Confirm Apply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingFixId(null)}
                      className="bench-field flex h-7 cursor-pointer items-center rounded-[3px] px-2.5 font-sans text-xs font-medium text-ink-secondary hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPendingFixId(fix.findingId)}
                    className="bench-field flex h-7 cursor-pointer items-center gap-1.5 rounded-[3px] px-2.5 text-xs font-medium text-accent transition-colors hover:border-accent/60 hover:text-accent-hover whitespace-nowrap shrink-0"
                  >
                    <Wrench className="h-3 w-3" aria-hidden="true" />
                    <span>Apply Draft Fix: {fix.label}</span>
                  </button>
                  <span className="font-mono text-[11px] text-ink-muted">{fix.disclaimer}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="border-b border-bench-line">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 border-b border-bench-line">
        <span className="pb-2.5 font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
          Inline Findings
        </span>
        <div
          className="flex flex-wrap items-center gap-3.5 -mb-px"
          role="tablist"
          aria-label="Filter findings"
        >
          {severityTabs.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterChange(tab.key)}
                className={`cursor-pointer border-b-2 pb-2.5 font-mono text-[11px] uppercase tracking-[0.05em] transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  active
                    ? 'border-accent text-ink-primary font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {tab.label} <span className="text-ink-muted">{tab.count}</span>
              </button>
            );
          })}

          <span className="mb-2.5 h-3 w-px bg-bench-line-strong" aria-hidden="true" />

          <button
            type="button"
            role="tab"
            aria-selected={filter === 'CROSS'}
            title="Subset of findings covering cross-file drift and task mismatches"
            onClick={() => onFilterChange(filter === 'CROSS' ? 'ALL' : 'CROSS')}
            className={`cursor-pointer border-b-2 pb-2.5 font-mono text-[11px] uppercase tracking-[0.05em] transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              filter === 'CROSS'
                ? 'border-accent text-ink-primary font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink-secondary'
            }`}
          >
            Cross <span className="text-ink-muted">{counts.cross}</span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-ink-muted">
          No findings match the current filter.
        </div>
      ) : (
        <div className="max-h-[460px] overflow-y-auto divide-y divide-bench-line/80">
          {primaryRows.map(renderFindingRow)}

          {minorRows.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={minorOpen}
                onClick={() => setMinorOpen((o) => !o)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 bg-[#070a0f] px-4 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-white/[0.03] hover:text-ink-primary"
              >
                <span className="flex items-center gap-2 font-mono text-[11.5px] uppercase tracking-[0.05em] tabular-nums">
                  <AlertTriangle className="h-3.5 w-3.5 text-verdict-warn" aria-hidden="true" />
                  <span>Minor Warnings ({minorRows.length})</span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-ink-muted transition-transform ${
                    minorOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {minorOpen && (
                <div className="divide-y divide-bench-line/80 border-t border-bench-line/70">
                  {minorRows.map(renderFindingRow)}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
