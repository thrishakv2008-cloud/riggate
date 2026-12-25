import { useEffect, useMemo, useRef } from 'react';
import { AlertTriangle, ArrowUpRight, Check, OctagonX, X } from 'lucide-react';
import { runDeterministicAudit } from '../shared/auditor';
import { computeFindingCounts } from '../shared/counts';
import type { PresetFixture, Severity } from '../shared/types';

interface BatchAuditModalProps {
  open: boolean;
  presets: PresetFixture[];
  onClose: () => void;
  onOpenFixture: (presetId: string) => void;
}

const VERDICT_ICON: Record<Severity, { className: string; Icon: typeof OctagonX }> = {
  BLOCK: { className: 'text-verdict-block', Icon: OctagonX },
  WARN: { className: 'text-verdict-warn', Icon: AlertTriangle },
  PASS: { className: 'text-verdict-pass', Icon: Check },
};

export function BatchAuditModal({
  open,
  presets,
  onClose,
  onOpenFixture,
}: BatchAuditModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      openerRef.current?.focus?.();
    };
  }, [open, onClose]);

  const batchResults = useMemo(() => {
    if (!open) return null;
    const t0 = performance.now();
    const rows = presets.map((preset) => {
      const report = runDeterministicAudit({
        configText: preset.configText,
        format: preset.format,
        controllerText: preset.controllerText,
        controllerFormat: preset.controllerFormat,
        taskPrompt: preset.taskPrompt,
      });
      const counts = computeFindingCounts(report.findings);
      return {
        preset,
        report,
        counts,
        matchedExpected: report.status === preset.expectedVerdict,
      };
    });
    const elapsedMs = Math.max(0.1, performance.now() - t0);
    const totals = rows.reduce(
      (acc, r) => {
        acc[r.report.status] += 1;
        acc.blockFindings += r.counts.block;
        acc.warnFindings += r.counts.warn;
        acc.passFindings += r.counts.pass;
        return acc;
      },
      { BLOCK: 0, WARN: 0, PASS: 0, blockFindings: 0, warnFindings: 0, passFindings: 0 }
    );
    return { rows, totals, elapsedMs };
  }, [open, presets]);

  if (!open || !batchResults) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-audit-title"
    >
      <div
        className="bench-panel flex w-full max-w-[780px] flex-col rounded-[4px] bg-[#0a0e14] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-bench-line bg-[#070a0f] px-4 py-3">
          <div>
            <h2 id="batch-audit-title" className="text-sm font-semibold text-ink-primary">
              Batch Fixture Audit
            </h2>
            <p className="font-mono text-xs text-ink-muted tabular-nums">
              {batchResults.rows.length} fixtures evaluated deterministically in{' '}
              {batchResults.elapsedMs.toFixed(1)} ms
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close Batch Audit modal"
            className="bench-field flex h-8 w-8 cursor-pointer items-center justify-center rounded-[4px] text-ink-secondary hover:border-bench-line-strong hover:text-ink-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-3 divide-x divide-bench-line border-b border-bench-line bg-black/25 font-mono tabular-nums">
          <div className="px-4 py-2.5">
            <div className="text-xs text-ink-muted">Fixtures Blocked</div>
            <div className="mt-0.5 text-lg font-semibold text-verdict-block">
              {batchResults.totals.BLOCK}
              <span className="ml-2 text-xs font-normal text-ink-muted">
                ({batchResults.totals.blockFindings} findings)
              </span>
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-xs text-ink-muted">Fixtures Warned</div>
            <div className="mt-0.5 text-lg font-semibold text-verdict-warn">
              {batchResults.totals.WARN}
              <span className="ml-2 text-xs font-normal text-ink-muted">
                ({batchResults.totals.warnFindings} findings)
              </span>
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-xs text-ink-muted">Fixtures Passed</div>
            <div className="mt-0.5 text-lg font-semibold text-verdict-pass">
              {batchResults.totals.PASS}
              <span className="ml-2 text-xs font-normal text-ink-muted">
                ({batchResults.totals.passFindings} checks)
              </span>
            </div>
          </div>
        </div>

        {/* Compact table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left font-mono text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-bench-line bg-black/20 text-xs text-ink-muted">
                <th className="px-4 py-2 font-medium">Fixture</th>
                <th className="px-3 py-2 font-medium">Format</th>
                <th className="px-3 py-2 font-medium">Verdict</th>
                <th className="px-3 py-2 text-right font-medium">Block</th>
                <th className="px-3 py-2 text-right font-medium">Warn</th>
                <th className="px-3 py-2 text-right font-medium">Pass</th>
                <th className="px-4 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bench-line/60">
              {batchResults.rows.map(({ preset, report, counts, matchedExpected }) => {
                const v = VERDICT_ICON[report.status];
                const Icon = v.Icon;
                return (
                  <tr key={preset.id} className="transition-colors hover:bg-white/[0.03]">
                    <td className="px-4 py-2.5 font-sans text-xs text-ink-primary">
                      <div className="font-medium">{preset.name}</div>
                      <div className="mt-0.5 font-mono text-xs text-ink-muted">
                        Expected {preset.expectedVerdict} · {matchedExpected ? 'Match' : 'Mismatch'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-ink-secondary whitespace-nowrap">
                      {report.format.toUpperCase()}
                      {report.controllerFormat ? `+${report.controllerFormat.toUpperCase()}` : ''}
                    </td>
                    <td className={`px-3 py-2.5 whitespace-nowrap font-semibold ${v.className}`}>
                      <span className="inline-flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        {report.status}
                      </span>
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right ${
                        counts.block > 0 ? 'text-verdict-block font-semibold' : 'text-ink-muted'
                      }`}
                    >
                      {counts.block}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right ${
                        counts.warn > 0 ? 'text-verdict-warn font-semibold' : 'text-ink-muted'
                      }`}
                    >
                      {counts.warn}
                    </td>
                    <td className="px-3 py-2.5 text-right text-verdict-pass">
                      {report.parseBlocked && counts.pass === 0 ? '—' : counts.pass}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenFixture(preset.id);
                          onClose();
                        }}
                        className="bench-field inline-flex h-7 cursor-pointer items-center gap-1 rounded-[3px] px-2.5 font-sans text-xs font-medium text-accent hover:border-accent/60 hover:text-accent-hover"
                      >
                        <span>Open</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
