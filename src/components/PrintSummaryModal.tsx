import { useEffect, useRef } from 'react';
import { Printer, X } from 'lucide-react';
import { computeFindingCounts } from '../shared/counts';
import { RIGGATE_ENGINE_VERSION, RIGGATE_SCOPE_DISCLAIMER } from '../shared/export';
import { shortDigest } from '../shared/integrity';
import type { AuditReport } from '../shared/types';

interface PrintSummaryModalProps {
  open: boolean;
  report: AuditReport | null;
  onClose: () => void;
  onPrint?: () => void;
}

export function PrintSummaryModal({ open, report, onClose, onPrint }: PrintSummaryModalProps) {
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

  if (!open || !report) return null;

  const brief = report.explainer;
  const counts = computeFindingCounts(report.findings);
  const verdictClass =
    report.status === 'BLOCK'
      ? 'text-verdict-block'
      : report.status === 'WARN'
        ? 'text-verdict-warn'
        : 'text-verdict-pass';

  return (
    <div
      className="print-sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-sheet-title"
    >
      <div
        id="print-summary-sheet"
        className="bench-panel flex max-h-[90vh] w-full max-w-[780px] flex-col rounded-[4px] bg-[#0a0e14] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Action bar hidden on print */}
        <div className="no-print flex items-center justify-between gap-3 border-b border-bench-line bg-[#070a0f] px-5 py-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-secondary">
            Print-Friendly Summary Sheet
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onPrint?.();
                window.print();
              }}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[3px] bg-accent px-3 text-xs font-semibold text-[#031014] hover:bg-accent-hover whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print / Save PDF</span>
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close summary sheet"
              className="bench-field flex h-8 w-8 cursor-pointer items-center justify-center rounded-[4px] text-ink-secondary hover:border-bench-line-strong hover:text-ink-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Printable body */}
        <div className="overflow-y-auto px-6 py-5 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-bench-line pb-3">
            <div>
              <h2 id="print-sheet-title" className="text-lg font-semibold text-ink-primary">
                RigGate Pre-Flight Summary
              </h2>
              <p className="print-muted font-mono text-xs text-ink-muted tabular-nums">
                {report.robotName ?? 'unnamed_spec'} · {report.format.toUpperCase()}
                {report.controllerFormat ? ` + ${report.controllerFormat.toUpperCase()}` : ''} ·{' '}
                {report.timestamp} · Engine {RIGGATE_ENGINE_VERSION}
                {report.digests ? ` · sha256:${shortDigest(report.digests.compositeSha256, 8)}` : ''}
              </p>
            </div>
            <div className="text-right">
              <div className={`font-mono text-2xl font-semibold ${verdictClass}`}>
                {report.status}
              </div>
              {report.parseBlocked && (
                <div className="font-mono text-xs text-verdict-block">Parse Blocked</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-bench-line border border-bench-line font-mono tabular-nums">
            <div className="px-3 py-2">
              <div className="print-muted text-xs text-ink-muted">Block</div>
              <div className="text-base font-semibold text-verdict-block">
                {counts.block}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="print-muted text-xs text-ink-muted">Warn</div>
              <div className="text-base font-semibold text-verdict-warn">
                {counts.warn}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="print-muted text-xs text-ink-muted">Pass</div>
              <div className="text-base font-semibold text-verdict-pass">
                {report.parseBlocked && counts.pass === 0 ? '—' : counts.pass}
              </div>
            </div>
          </div>

          <div>
            <h3 className="mb-1 text-xs font-semibold text-ink-secondary">
              Engineer Brief (Engine: Hybrid + Fallback ·{' '}
              {brief.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback'})
            </h3>
            <p className="text-[12.5px] leading-relaxed text-ink-primary/95">
              {brief.plain_english_summary}
            </p>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold text-ink-secondary">
              Deterministic Findings ({counts.total})
            </h3>
            <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
              <thead>
                <tr className="border-b border-bench-line text-ink-muted">
                  <th className="py-1.5 pr-2 font-medium">Severity</th>
                  <th className="py-1.5 pr-2 font-medium">Rule</th>
                  <th className="py-1.5 pr-2 font-medium">Path</th>
                  <th className="py-1.5 pr-2 font-medium">Observed</th>
                  <th className="py-1.5 font-medium">Expected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bench-line/50">
                {report.findings.map((f) => (
                  <tr key={f.id}>
                    <td className="py-1.5 pr-2 font-semibold whitespace-nowrap">{f.severity}</td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{f.ruleId}</td>
                    <td className="py-1.5 pr-2 break-all">
                      {f.path}
                      {f.line ? `:L${f.line}` : ''}
                    </td>
                    <td className="py-1.5 pr-2">{f.observed ?? '—'}</td>
                    <td className="py-1.5">{f.expected ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-bench-line pt-4">
            <div>
              <h3 className="mb-1.5 text-xs font-semibold text-ink-secondary">
                Dry-Run Checklist
              </h3>
              <ul className="space-y-1 text-xs leading-snug text-ink-primary/90">
                {brief.dry_run_checklist.map((item, idx) => (
                  <li key={idx}>☐ {item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1.5 text-xs font-semibold text-ink-secondary">
                Human Verification Required
              </h3>
              <ul className="space-y-1 text-xs leading-snug text-ink-secondary">
                {brief.human_verification_required.map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </div>
          </div>

          {report.skippedCoverage && report.skippedCoverage.length > 0 && (
            <div className="border-t border-bench-line pt-4">
              <h3 className="mb-1.5 text-xs font-semibold text-ink-secondary">
                Skipped / Unchecked Coverage ({report.skippedCoverage.length} not in PASS)
              </h3>
              <ul className="space-y-1 text-xs leading-snug text-ink-secondary">
                {report.skippedCoverage.map((item) => (
                  <li key={item.id}>
                    <span className="font-mono uppercase">{item.status}</span> ·{' '}
                    <span className="font-medium text-ink-primary">{item.category}:</span>{' '}
                    {item.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="print-muted border-t border-bench-line pt-3 font-mono text-xs text-ink-muted">
            {RIGGATE_SCOPE_DISCLAIMER}
          </p>
        </div>
      </div>
    </div>
  );
}
