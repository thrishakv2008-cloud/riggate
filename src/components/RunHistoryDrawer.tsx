import { useEffect, useRef } from 'react';
import { AlertTriangle, Check, OctagonX, RotateCcw, Trash2, X } from 'lucide-react';
import type { HistoryEntry } from '../shared/history';
import type { Severity } from '../shared/types';

interface RunHistoryDrawerProps {
  open: boolean;
  entries: HistoryEntry[];
  onClose: () => void;
  onReloadEntry: (entry: HistoryEntry) => void;
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
}

const VERDICT_META: Record<Severity, { className: string; Icon: typeof OctagonX }> = {
  BLOCK: { className: 'text-verdict-block border-verdict-block/35 bg-verdict-block/[0.08]', Icon: OctagonX },
  WARN: { className: 'text-verdict-warn border-verdict-warn/35 bg-verdict-warn/[0.08]', Icon: AlertTriangle },
  PASS: { className: 'text-verdict-pass border-verdict-pass/35 bg-verdict-pass/[0.08]', Icon: Check },
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function RunHistoryDrawer({
  open,
  entries,
  onClose,
  onReloadEntry,
  onDeleteEntry,
  onClearAll,
}: RunHistoryDrawerProps) {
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

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-history-title"
    >
      <aside
        className="bench-panel flex h-full w-full max-w-[440px] flex-col border-l border-bench-line bg-[#0a0e14] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-bench-line bg-[#070a0f] px-4 py-3">
          <div className="min-w-0">
            <h2 id="run-history-title" className="text-sm font-semibold text-ink-primary">
              Run History
            </h2>
            <p className="font-mono text-xs text-ink-muted tabular-nums">
              {entries.length} saved run{entries.length === 1 ? '' : 's'} in browser storage
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {entries.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="bench-field flex h-7.5 cursor-pointer items-center gap-1 rounded-[4px] px-2.5 text-xs font-medium text-ink-secondary hover:border-bench-line-strong hover:text-verdict-block whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close Run History"
              className="bench-field flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-[4px] text-ink-secondary hover:border-bench-line-strong hover:text-ink-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-bench-line/70">
          {entries.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <p className="text-xs font-medium text-ink-secondary">No saved audit runs yet.</p>
              <p className="mt-1 font-mono text-xs text-ink-muted">
                Every audit executed on the bench is saved locally for quick reload.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const meta = VERDICT_META[entry.verdict] ?? VERDICT_META.WARN;
              const Icon = meta.Icon;
              return (
                <div key={entry.id} className="px-4 py-3 transition-colors hover:bg-white/[0.02]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-xs font-semibold ${meta.className}`}
                        >
                          <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{entry.verdict}</span>
                        </span>
                        <span className="truncate font-mono text-xs font-medium text-ink-primary">
                          {entry.configName}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-ink-muted tabular-nums">
                        <span>{formatTime(entry.timestamp)}</span>
                        <span aria-hidden="true">·</span>
                        <span className={entry.blockCount > 0 ? 'text-verdict-block' : ''}>
                          {entry.blockCount} blocker{entry.blockCount === 1 ? '' : 's'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.warnCount} warn</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {entry.report?.parseBlocked && entry.passCount === 0
                            ? '— pass'
                            : `${entry.passCount} pass`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onReloadEntry(entry)}
                        title="Reload this snapshot onto the bench"
                        className="bench-field flex h-7 cursor-pointer items-center gap-1 rounded-[3px] px-2 text-xs font-medium text-accent hover:border-accent/60 hover:text-accent-hover whitespace-nowrap"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Reload</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteEntry(entry.id)}
                        aria-label={`Delete run ${entry.configName}`}
                        className="bench-field flex h-7 w-7 cursor-pointer items-center justify-center rounded-[3px] text-ink-muted hover:border-bench-line-strong hover:text-verdict-block"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
