import { CheckSquare, RefreshCw, ShieldAlert, Square } from 'lucide-react';
import type { EngineerBrief } from '../shared/types';

interface BriefingPanelProps {
  brief: EngineerBrief;
  checkedItems: Record<number, boolean>;
  onToggleCheck: (index: number) => void;
  onRequestAiBrief: () => void;
  isBriefLoading: boolean;
}

export function BriefingPanel({
  brief,
  checkedItems,
  onToggleCheck,
  onRequestAiBrief,
  isBriefLoading,
}: BriefingPanelProps) {
  const completedCount = brief.dry_run_checklist.filter((_, i) => Boolean(checkedItems[i])).length;
  const isFallback = brief.mode === 'fallback';

  return (
    <div id="engineer-brief-section" className="scroll-mt-16 border-b border-bench-line divide-y divide-bench-line">
      {/* Compact Engineer Brief Header & Plain-English Summary */}
      <div className="px-4 py-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
              Engineer Brief
            </h2>
            {isFallback ? (
              <span className="inline-flex items-center rounded-[2px] border border-verdict-warn/45 bg-verdict-warn/[0.08] px-2 py-0.5 font-mono text-[11px] font-medium text-verdict-warn whitespace-nowrap">
                Grounded Fallback
              </span>
            ) : (
              <span className="inline-flex items-center rounded-[2px] border border-verdict-pass/45 bg-verdict-pass/[0.08] px-2 py-0.5 font-mono text-[11px] font-medium text-verdict-pass whitespace-nowrap">
                Gemini Live
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isBriefLoading}
            onClick={onRequestAiBrief}
            className="flex cursor-pointer items-center gap-1.5 font-mono text-[11.5px] text-accent hover:text-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isBriefLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isBriefLoading ? 'Refreshing...' : 'Refresh Brief'}</span>
          </button>
        </div>

        <p className="text-[13.5px] leading-relaxed text-ink-primary">
          {brief.plain_english_summary}
        </p>
        {brief.notice && (
          <p className="mt-1.5 font-mono text-xs text-ink-muted">{brief.notice}</p>
        )}
      </div>

      {/* Compact 2-column Checklist + Human Verification Disclaimer */}
      <div className="grid grid-cols-1 divide-y divide-bench-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
              Dry-Run Checklist
            </span>
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              {completedCount}/{brief.dry_run_checklist.length}
            </span>
          </div>

          <ul className="space-y-1.5">
            {brief.dry_run_checklist.map((item, idx) => {
              const checked = Boolean(checkedItems[idx]);
              return (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => onToggleCheck(idx)}
                    className="flex w-full cursor-pointer items-start gap-2 rounded-[2px] py-0.5 text-left text-xs leading-snug transition-colors hover:text-ink-primary"
                  >
                    {checked ? (
                      <CheckSquare
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-verdict-pass"
                        aria-hidden="true"
                      />
                    ) : (
                      <Square
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                    )}
                    <span className={checked ? 'text-ink-muted line-through' : 'text-ink-secondary'}>
                      {item}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="px-4 py-3">
          <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
            <ShieldAlert className="h-3.5 w-3.5 text-verdict-warn" aria-hidden="true" />
            <span>Human Verification Required</span>
          </div>
          <ul className="space-y-1.5 text-xs leading-snug text-ink-secondary">
            {brief.human_verification_required.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span
                  className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-ink-muted"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
