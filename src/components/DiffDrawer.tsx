import { useState } from 'react';
import { Check, Copy, RotateCcw, Wrench } from 'lucide-react';
import type { DiffLine, FixKind, SuggestedFix } from '../shared/types';

interface DiffDrawerProps {
  primaryDiff: DiffLine[];
  controllerDiff: DiffLine[];
  hasController: boolean;
  availableFixes: SuggestedFix[];
  onApplyFix: (fix: SuggestedFix) => void;
  onRevertBaseline: () => void;
  onCopyPatch: () => Promise<boolean>;
}

const FIX_KIND_LABELS: Record<FixKind, string> = {
  syntax: 'Closes Syntax',
  bounds: 'Swaps Bounds',
  numeric: 'Draft Numeric',
};

export function DiffDrawer({
  primaryDiff,
  controllerDiff,
  hasController,
  availableFixes,
  onApplyFix,
  onRevertBaseline,
  onCopyPatch,
}: DiffDrawerProps) {
  const [target, setTarget] = useState<'primary' | 'controller'>('primary');
  const [copied, setCopied] = useState(false);
  const [pendingFixId, setPendingFixId] = useState<string | null>(null);

  const primaryChanged = primaryDiff.filter((l) => l.type !== 'same').length;
  const ctrlChanged = controllerDiff.filter((l) => l.type !== 'same').length;

  const activeTarget = target === 'controller' && hasController ? 'controller' : 'primary';
  const activeDiff = activeTarget === 'controller' ? controllerDiff : primaryDiff;
  const added = activeDiff.filter((l) => l.type === 'add').length;
  const removed = activeDiff.filter((l) => l.type === 'del').length;
  const hasAnyEdits = primaryChanged > 0 || ctrlChanged > 0;

  const handleCopy = async () => {
    const ok = await onCopyPatch();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="divide-y divide-bench-line/80">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setTarget('primary')}
            className={`cursor-pointer border-b-2 pb-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTarget === 'primary'
                ? 'border-accent text-ink-primary'
                : 'border-transparent text-ink-muted hover:text-ink-secondary'
            }`}
          >
            Robot Spec{primaryChanged > 0 ? ` (${primaryChanged})` : ''}
          </button>
          {hasController && (
            <button
              type="button"
              onClick={() => setTarget('controller')}
              className={`cursor-pointer border-b-2 pb-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeTarget === 'controller'
                  ? 'border-accent text-ink-primary'
                  : 'border-transparent text-ink-muted hover:text-ink-secondary'
              }`}
            >
              Controller{ctrlChanged > 0 ? ` (${ctrlChanged})` : ''}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="bench-field flex h-7 cursor-pointer items-center gap-1 rounded-[4px] px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-verdict-pass" aria-hidden="true" />
                <span className="text-verdict-pass">Copied Patch</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Sanitized Patch</span>
              </>
            )}
          </button>

          {hasAnyEdits && (
            <button
              type="button"
              onClick={onRevertBaseline}
              className="bench-field flex h-7 cursor-pointer items-center gap-1 rounded-[4px] px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Revert</span>
            </button>
          )}
        </div>
      </div>

      {/* Draft disclaimer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs font-mono">
        <span className="text-ink-secondary">
          Draft edits only — not a certified safety proof. Verify every limit on hardware datasheets.
        </span>
        <span className="tabular-nums text-ink-muted">
          <span className="text-verdict-pass">+{added}</span> /{' '}
          <span className="text-verdict-block">-{removed}</span>
        </span>
      </div>

      {/* Available one-click draft fixes */}
      {availableFixes.length > 0 && (
        <div>
          <div className="px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-secondary border-b border-bench-line/70">
            Available Draft Fixes ({availableFixes.length})
          </div>
          <div className="divide-y divide-bench-line/70">
            {availableFixes.map((fix) => {
              const isConfirming = pendingFixId === fix.findingId;
              return (
                <div
                  key={fix.findingId}
                  className="px-4 py-2.5 hover:bg-white/[0.03]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-ink-primary">
                        <span>{fix.ruleId}</span>
                        <span aria-hidden="true" className="text-ink-muted">·</span>
                        <span className="text-accent tabular-nums">
                          {fix.source === 'controller' ? 'controller' : 'primary'} L{fix.line}
                        </span>
                        <span aria-hidden="true" className="text-ink-muted">·</span>
                        <span className="text-ink-secondary">{FIX_KIND_LABELS[fix.fixKind]}</span>
                      </div>
                      <div className="mt-0.5 truncate">
                        <span className="text-verdict-block">- {fix.beforeSnippet}</span>
                      </div>
                      <div className="truncate">
                        <span className="text-verdict-pass">+ {fix.afterSnippet}</span>
                      </div>
                      <div className="mt-1 text-xs text-ink-muted">{fix.disclaimer}</div>
                    </div>
                    {!isConfirming && (
                      <button
                        type="button"
                        onClick={() => setPendingFixId(fix.findingId)}
                        className="bench-field flex h-7 cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium text-accent transition-colors hover:border-accent/60 hover:text-accent-hover whitespace-nowrap shrink-0"
                      >
                        <Wrench className="h-3 w-3" aria-hidden="true" />
                        <span>{fix.label}</span>
                      </button>
                    )}
                  </div>

                  {isConfirming && (
                    <div className="mt-2 rounded-[4px] border border-accent/40 bg-accent/[0.07] px-2.5 py-2 font-mono text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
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
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified Before / After Diff View */}
      {added === 0 && removed === 0 ? (
        <div className="px-4 py-10 text-center">
          <p className="text-xs font-medium text-ink-secondary">
            No edits made to {activeTarget === 'controller' ? 'Controller Override' : 'Robot Spec'} yet.
          </p>
          <p className="mt-1 font-mono text-xs text-ink-muted">
            Click a draft fix above or edit code directly to preview Before / After changes live.
          </p>
        </div>
      ) : (
        <div className="max-h-[420px] overflow-auto bg-[#05070a] font-mono text-[12px] leading-[20px] tabular-nums">
          {activeDiff.map((row, idx) => {
            const bg =
              row.type === 'add'
                ? 'bg-verdict-pass/[0.11] text-ink-primary'
                : row.type === 'del'
                  ? 'bg-verdict-block/[0.11] text-ink-primary/80'
                  : 'text-ink-secondary';
            const prefix = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
            const prefixColor =
              row.type === 'add'
                ? 'text-verdict-pass'
                : row.type === 'del'
                  ? 'text-verdict-block'
                  : 'text-ink-muted';

            return (
              <div key={idx} className={`flex min-w-max ${bg}`}>
                <span className="w-10 shrink-0 select-none border-r border-bench-line/50 pr-2 text-right text-ink-muted">
                  {row.beforeLine ?? ''}
                </span>
                <span className="w-10 shrink-0 select-none border-r border-bench-line/50 pr-2 text-right text-ink-muted">
                  {row.afterLine ?? ''}
                </span>
                <span className={`w-5 shrink-0 select-none text-center font-semibold ${prefixColor}`}>
                  {prefix}
                </span>
                <span className="whitespace-pre pr-4">{row.text || ' '}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
