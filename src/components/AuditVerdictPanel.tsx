import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FileText,
  OctagonX,
  Printer,
  Terminal,
} from 'lucide-react';
import { computeFindingCounts, type FindingFilterMode } from '../shared/counts';
import {
  buildAuditArtifactJson,
  downloadTextFile,
  formatCiGateSnippet,
  formatGitHubPrMarkdown,
} from '../shared/export';
import { shortDigest } from '../shared/integrity';
import type {
  AuditReport,
  DiffLine,
  Finding,
  JointSpec,
  Severity,
  SuggestedFix,
} from '../shared/types';
import { BriefingPanel } from './BriefingPanel';
import { DiffDrawer } from './DiffDrawer';
import { FindingsTable } from './FindingsTable';
import { JointEnvelope } from './JointEnvelope';

interface AuditVerdictPanelProps {
  report: AuditReport | null;
  error: string | null;
  isAuditing: boolean;
  checkedItems: Record<number, boolean>;
  onToggleCheck: (index: number) => void;
  onJumpToFinding: (finding: Finding) => void;
  activeFindingId: string | null;
  onSelectJoint: (joint: JointSpec) => void;
  onRequestAiBrief: () => void;
  isBriefLoading: boolean;
  aiAvailable: boolean;
  staleSources: string[];
  lastValidTimestamp: string | null;
  fixesByFindingId: Record<string, SuggestedFix>;
  availableFixes: SuggestedFix[];
  primaryDiff: DiffLine[];
  controllerDiff: DiffLine[];
  hasController: boolean;
  onApplyFix: (fix: SuggestedFix) => void;
  onRevertBaseline: () => void;
  onCopyPatch: () => Promise<boolean>;
  onOpenPrintSummary: () => void;
  onNotify: (message: string, tone?: 'info' | 'ok' | 'warn') => void;
  viewTab?: 'findings' | 'diff';
  onViewTabChange?: (tab: 'findings' | 'diff') => void;
}

const VERDICT_CONFIG: Record<
  Severity,
  {
    label: string;
    detail: string;
    textClass: string;
    surfaceClass: string;
    Icon: typeof OctagonX;
  }
> = {
  BLOCK: {
    label: 'BLOCK',
    detail: 'Do not launch sim or energise hardware',
    textClass: 'text-verdict-block',
    surfaceClass: 'bg-verdict-block/[0.04]',
    Icon: OctagonX,
  },
  WARN: {
    label: 'WARN',
    detail: 'Review warnings before dry run',
    textClass: 'text-verdict-warn',
    surfaceClass: 'bg-verdict-warn/[0.04]',
    Icon: AlertTriangle,
  },
  PASS: {
    label: 'PASS',
    detail: 'Static rules clear for supervised dry run',
    textClass: 'text-verdict-pass',
    surfaceClass: 'bg-verdict-pass/[0.04]',
    Icon: Check,
  },
};

export function AuditVerdictPanel({
  report,
  error,
  isAuditing,
  checkedItems,
  onToggleCheck,
  onJumpToFinding,
  activeFindingId,
  onSelectJoint,
  onRequestAiBrief,
  isBriefLoading,
  aiAvailable,
  staleSources,
  lastValidTimestamp,
  fixesByFindingId,
  availableFixes,
  primaryDiff,
  controllerDiff,
  hasController,
  onApplyFix,
  onRevertBaseline,
  onCopyPatch,
  onOpenPrintSummary,
  onNotify,
  viewTab: controlledViewTab,
  onViewTabChange,
}: AuditVerdictPanelProps) {
  const [internalViewTab, setInternalViewTab] = useState<'findings' | 'diff'>('findings');
  const viewTab = controlledViewTab ?? internalViewTab;
  const setViewTab = (next: 'findings' | 'diff') => {
    setInternalViewTab(next);
    onViewTabChange?.(next);
  };

  const [findingFilter, setFindingFilter] = useState<FindingFilterMode>('ALL');
  const [exportOpen, setExportOpen] = useState(false);
  const [prCopied, setPrCopied] = useState(false);
  const [ciCopied, setCiCopied] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExportOpen(false);
        exportBtnRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exportOpen]);

  if (error) {
    return (
      <section
        aria-label="Audit Results"
        className="bench-panel flex min-h-[420px] flex-col items-center justify-center rounded-[4px] p-8 text-center"
      >
        <OctagonX className="mb-3 h-6 w-6 text-verdict-block" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink-primary">Audit Request Failed</p>
        <p className="mt-1 max-w-md font-mono text-xs text-ink-secondary">{error}</p>
      </section>
    );
  }

  if (!report) {
    return (
      <section
        aria-label="Audit Results"
        className="bench-panel flex min-h-[420px] flex-col items-center justify-center rounded-[4px] p-8 text-center"
      >
        <p className="text-sm font-semibold text-ink-primary">
          {isAuditing ? 'Running deterministic audit...' : 'Awaiting specification audit'}
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Press ⌘/Ctrl + Enter or click Run Audit.
        </p>
      </section>
    );
  }

  const counts = computeFindingCounts(report.findings);
  const parseBlocked = Boolean(report.parseBlocked);
  const isStale = staleSources.length > 0;
  const verdict = VERDICT_CONFIG[report.status];
  const VerdictIcon = verdict.Icon;
  const slug = (report.robotName ?? 'robot-spec').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const timeDisplay = new Date(report.timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const lastValidDisplay = lastValidTimestamp
    ? new Date(lastValidTimestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : null;

  const changedLineCount =
    primaryDiff.filter((l) => l.type !== 'same').length +
    controllerDiff.filter((l) => l.type !== 'same').length;

  const handleSeverityCounterClick = (severity: Severity) => {
    setViewTab('findings');
    setFindingFilter((prev) => (prev === severity ? 'ALL' : severity));
  };

  const handleCopyPrChecklist = async () => {
    const filename = `riggate-${slug}-pr-checklist.md`;
    try {
      await navigator.clipboard.writeText(formatGitHubPrMarkdown(report));
      setPrCopied(true);
      onNotify('Copied GitHub PR checklist to clipboard', 'ok');
      setTimeout(() => {
        setPrCopied(false);
        setExportOpen(false);
      }, 700);
    } catch {
      downloadTextFile(filename, formatGitHubPrMarkdown(report), 'text/markdown');
      onNotify(`Clipboard blocked — downloaded ${filename}`, 'info');
      setExportOpen(false);
    }
  };

  const handleCopyCiSnippet = async () => {
    const filename = `riggate-${slug}-ci-gate.yml`;
    const snippet = formatCiGateSnippet(report);
    try {
      await navigator.clipboard.writeText(snippet);
      setCiCopied(true);
      onNotify('Copied GitHub Actions CI gate snippet', 'ok');
      setTimeout(() => {
        setCiCopied(false);
        setExportOpen(false);
      }, 700);
    } catch {
      downloadTextFile(filename, snippet, 'text/yaml');
      onNotify(`Clipboard blocked — downloaded ${filename}`, 'info');
      setExportOpen(false);
    }
  };

  const handleDownloadPrMd = () => {
    const filename = `riggate-${slug}-pr-checklist.md`;
    downloadTextFile(filename, formatGitHubPrMarkdown(report), 'text/markdown');
    onNotify(`Downloaded ${filename}`, 'ok');
    setExportOpen(false);
  };

  const handleDownloadJsonArtifact = () => {
    const filename = `riggate-${slug}-artifact.json`;
    downloadTextFile(filename, buildAuditArtifactJson(report), 'application/json');
    onNotify(`Downloaded ${filename}`, 'ok');
    setExportOpen(false);
  };

  const handleOpenPrint = () => {
    setExportOpen(false);
    onOpenPrintSummary();
  };

  return (
    <section
      aria-label="Audit Verdict and Findings"
      className="bench-panel flex min-w-0 flex-col rounded-[4px] overflow-hidden"
    >
      {/* Clean Summary Bar */}
      <div className={`border-b border-bench-line px-4 py-4 ${verdict.surfaceClass}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span
                className={`inline-flex items-center gap-2 font-mono text-2xl font-semibold tracking-tight ${verdict.textClass}`}
              >
                <VerdictIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{isStale && report.status === 'PASS' ? 'STALE · PASS' : verdict.label}</span>
              </span>

              {parseBlocked && (
                <span className="font-mono text-xs uppercase tracking-[0.06em] font-semibold text-verdict-block">
                  Parse Blocked
                </span>
              )}

              {isStale && (
                <span
                  role="status"
                  className="font-mono text-xs uppercase tracking-[0.06em] font-semibold text-verdict-warn"
                >
                  Stale Cross-Check
                </span>
              )}
            </div>

            <p className="mt-1 text-xs text-ink-secondary">
              {parseBlocked
                ? 'Syntax parse failed — structural counts suppressed until error is resolved.'
                : isStale
                  ? `Inputs changed since last audit (${staleSources.join(', ')}) — re-run before trusting verdict.`
                  : verdict.detail}
            </p>
          </div>

          {/* Export dropdown menu */}
          <div ref={exportMenuRef} className="relative shrink-0">
            <button
              ref={exportBtnRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              onClick={() => setExportOpen((o) => !o)}
              className="bench-field flex h-8 cursor-pointer items-center gap-1.5 rounded-[3px] px-3 text-xs font-medium text-ink-primary transition-colors hover:border-accent/60 hover:text-accent whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>Export</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-ink-muted transition-transform ${
                  exportOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {exportOpen && (
              <div
                role="menu"
                className="absolute right-0 z-40 mt-1.5 w-64 rounded-[3px] border border-bench-line-strong bg-[#0a0e14] p-1 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCopyPrChecklist}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-left text-xs text-ink-primary transition-colors hover:bg-white/[0.06]"
                >
                  {prCopied ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-verdict-pass" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  )}
                  <span className="flex-1">
                    {prCopied ? 'Copied PR Checklist' : 'Copy GitHub PR Checklist'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadPrMd}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-left text-xs text-ink-primary transition-colors hover:bg-white/[0.06]"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  <span className="flex-1">Download Markdown (.md)</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadJsonArtifact}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-left text-xs text-ink-primary transition-colors hover:bg-white/[0.06]"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  <span className="flex-1">Download JSON Artifact</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCopyCiSnippet}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-left text-xs text-ink-primary transition-colors hover:bg-white/[0.06]"
                >
                  {ciCopied ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-verdict-pass" aria-hidden="true" />
                  ) : (
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  )}
                  <span className="flex-1">
                    {ciCopied ? 'Copied CI Gate Snippet' : 'Copy CI Gate Snippet'}
                  </span>
                </button>

                <div className="my-1 h-px bg-bench-line" aria-hidden="true" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleOpenPrint}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] px-2.5 py-2 text-left text-xs text-ink-primary transition-colors hover:bg-white/[0.06]"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span className="flex-1">Print Summary Sheet</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Unboxed summary metadata line */}
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-bench-line pt-2.5 font-mono text-[11.5px] tabular-nums text-ink-secondary">
          <span className="truncate font-medium text-ink-primary max-w-[200px]">
            {report.robotName ?? 'unnamed_spec'}
          </span>
          <span aria-hidden="true" className="text-ink-muted">·</span>
          <span>
            {report.format.toUpperCase()}
            {report.controllerFormat ? ` + ${report.controllerFormat.toUpperCase()}` : ''}
          </span>
          <span aria-hidden="true" className="text-ink-muted">·</span>
          <span>{parseBlocked ? '— Links' : `${report.linkCount} Links`}</span>
          <span aria-hidden="true" className="text-ink-muted">·</span>
          <span>{parseBlocked ? '— Joints' : `${report.jointCount} Joints`}</span>
          <span aria-hidden="true" className="text-ink-muted">·</span>
          <span>{counts.total} Checks</span>
          {parseBlocked && lastValidDisplay && (
            <>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span className="text-verdict-warn">Last valid {lastValidDisplay}</span>
            </>
          )}
          {report.digests && (
            <>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span
                title={`Composite SHA-256: ${report.digests.compositeSha256}\nRuleset: ${report.digests.rulesetId}\nInput: ${report.digests.inputSpecSha256}`}
                className="text-ink-muted"
              >
                sha256:{shortDigest(report.digests.compositeSha256, 8)}
              </span>
            </>
          )}
        </div>

        {/* Clean severity summary counters + Engine provenance line */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-bench-line/70 pt-2.5 font-mono text-xs tabular-nums">
          <div className="flex items-center divide-x divide-bench-line">
            <button
              type="button"
              aria-pressed={viewTab === 'findings' && findingFilter === 'BLOCK'}
              onClick={() => handleSeverityCounterClick('BLOCK')}
              title="Filter findings to BLOCK severity"
              className={`cursor-pointer pr-3.5 py-0.5 text-left transition-colors hover:text-ink-primary whitespace-nowrap ${
                viewTab === 'findings' && findingFilter === 'BLOCK' ? 'underline decoration-verdict-block underline-offset-4' : ''
              }`}
            >
              <span className="uppercase tracking-[0.06em] text-[11px] text-ink-muted mr-1.5">
                Block
              </span>
              <span className={counts.block > 0 ? 'font-semibold text-verdict-block' : 'text-ink-secondary'}>
                {counts.block}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={viewTab === 'findings' && findingFilter === 'WARN'}
              onClick={() => handleSeverityCounterClick('WARN')}
              title="Filter findings to WARN severity"
              className={`cursor-pointer px-3.5 py-0.5 text-left transition-colors hover:text-ink-primary whitespace-nowrap ${
                viewTab === 'findings' && findingFilter === 'WARN' ? 'underline decoration-verdict-warn underline-offset-4' : ''
              }`}
            >
              <span className="uppercase tracking-[0.06em] text-[11px] text-ink-muted mr-1.5">
                Warn
              </span>
              <span className={counts.warn > 0 ? 'font-semibold text-verdict-warn' : 'text-ink-secondary'}>
                {counts.warn}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={viewTab === 'findings' && findingFilter === 'PASS'}
              onClick={() => handleSeverityCounterClick('PASS')}
              title="Filter findings to PASS severity"
              className={`cursor-pointer pl-3.5 py-0.5 text-left transition-colors hover:text-ink-primary whitespace-nowrap ${
                viewTab === 'findings' && findingFilter === 'PASS' ? 'underline decoration-verdict-pass underline-offset-4' : ''
              }`}
            >
              <span className="uppercase tracking-[0.06em] text-[11px] text-ink-muted mr-1.5">
                Pass
              </span>
              <span className={!parseBlocked && counts.pass > 0 ? 'font-semibold text-verdict-pass' : 'text-ink-secondary'}>
                {parseBlocked && counts.pass === 0 ? '—' : counts.pass}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-[11px] text-ink-muted whitespace-nowrap">
            <span
              title={
                aiAvailable
                  ? report.explainer.mode === 'ai'
                    ? 'Deterministic rules run first; Gemini Live Engineer Brief is active with instant offline fallback.'
                    : 'Deterministic rules run first; currently using grounded fallback until Gemini Live responds.'
                  : 'Deterministic rules run first; server Gemini key unavailable so offline template fallback is active.'
              }
              className={
                report.explainer.mode === 'ai' ? 'text-verdict-pass' : 'text-ink-secondary'
              }
            >
              Engine: Hybrid + Fallback
            </span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">{timeDisplay}</span>
          </div>
        </div>
      </div>

      {/* Findings vs Before / After Diff Tab Switcher */}
      <div className="flex items-center justify-between gap-2 border-b border-bench-line bg-[#070a0f] px-4 pt-2">
        <div className="flex items-center gap-5 -mb-px" role="tablist" aria-label="Audit views">
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'findings'}
            onClick={() => setViewTab('findings')}
            className={`cursor-pointer border-b-2 pb-2 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 ${
              viewTab === 'findings'
                ? 'border-accent text-ink-primary font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink-primary'
            }`}
          >
            Findings &amp; Briefing
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'diff'}
            onClick={() => setViewTab('diff')}
            className={`cursor-pointer border-b-2 pb-2 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              viewTab === 'diff'
                ? 'border-accent text-ink-primary font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink-primary'
            }`}
          >
            Before / After Diff{changedLineCount > 0 ? ` · ${changedLineCount}` : ''}
          </button>
        </div>

        {availableFixes.length > 0 && viewTab === 'findings' && (
          <button
            type="button"
            onClick={() => setViewTab('diff')}
            className="mb-2 cursor-pointer font-mono text-[11.5px] text-accent hover:underline whitespace-nowrap shrink-0 tabular-nums"
          >
            {availableFixes.length} draft fix{availableFixes.length === 1 ? '' : 'es'}
          </button>
        )}
      </div>

      {viewTab === 'diff' ? (
        <DiffDrawer
          primaryDiff={primaryDiff}
          controllerDiff={controllerDiff}
          hasController={hasController}
          availableFixes={availableFixes}
          onApplyFix={onApplyFix}
          onRevertBaseline={onRevertBaseline}
          onCopyPatch={onCopyPatch}
        />
      ) : (
        <>
          <FindingsTable
            findings={report.findings}
            filter={findingFilter}
            onFilterChange={setFindingFilter}
            activeFindingId={activeFindingId}
            fixesByFindingId={fixesByFindingId}
            onJumpToFinding={onJumpToFinding}
            onApplyFix={onApplyFix}
          />

          <BriefingPanel
            brief={report.explainer}
            checkedItems={checkedItems}
            onToggleCheck={onToggleCheck}
            onRequestAiBrief={onRequestAiBrief}
            isBriefLoading={isBriefLoading}
          />

          <JointEnvelope
            joints={report.joints}
            controllerJoints={report.controllerJoints}
            onSelectJoint={onSelectJoint}
          />

          {report.skippedCoverage && report.skippedCoverage.length > 0 && (
            <div className="border-t border-bench-line">
              <button
                type="button"
                aria-expanded={coverageOpen}
                onClick={() => setCoverageOpen((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-white/[0.03]"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
                    Skipped / Unchecked Coverage
                  </span>
                  <span className="font-mono text-[11.5px] text-ink-muted tabular-nums">
                    ({report.skippedCoverage.length} not in PASS)
                  </span>
                </div>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform ${
                    coverageOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {coverageOpen && (
                <div className="divide-y divide-bench-line/70 border-t border-bench-line/70 px-4 py-1">
                  {report.skippedCoverage.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:gap-3"
                    >
                      <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.05em] text-verdict-warn sm:w-20">
                        {item.status}
                      </span>
                      <div className="min-w-0 text-xs">
                        <span className="font-medium text-ink-primary">{item.category}:</span>{' '}
                        <span className="text-ink-secondary">{item.detail}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
