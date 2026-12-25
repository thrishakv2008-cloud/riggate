import { Loader2 } from 'lucide-react';

export type WorkspaceNavTarget = 'validator' | 'brief' | 'diff' | 'fixtures';

interface TopBarProps {
  activeNav: WorkspaceNavTarget;
  isAuditing: boolean;
  checksActive: boolean;
  onNavigate: (target: WorkspaceNavTarget) => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceNavTarget; label: string }> = [
  { id: 'validator', label: 'Validator' },
  { id: 'brief', label: 'Brief' },
  { id: 'diff', label: 'Diff' },
  { id: 'fixtures', label: 'Fixtures' },
];

export function TopBar({
  activeNav,
  isAuditing,
  checksActive,
  onNavigate,
}: TopBarProps) {
  return (
    <header className="bench-topbar no-print sticky top-0 z-30 w-full">
      <div className="mx-auto flex h-12 max-w-[1440px] items-center justify-between gap-6 px-4 sm:px-6">
        {/* Zone 1: RigGate geometric mark + wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('validator');
          }}
          className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-ink-primary whitespace-nowrap shrink-0"
        >
          <svg
            viewBox="0 0 20 20"
            className="h-4.5 w-4.5 shrink-0 text-accent"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            aria-hidden="true"
          >
            <path d="M6.5 3H3v14h3.5" />
            <path d="M13.5 3H17v14h-3.5" />
            <path d="M7.5 10h5" />
            <path d="M10 7.5v5" />
          </svg>
          <span>RigGate</span>
        </a>

        {/* Zone 2: Quick view / mode navigation links */}
        <nav
          aria-label="Workspace sections"
          className="flex h-full items-center gap-4 overflow-x-auto sm:gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
                className={`relative flex h-full cursor-pointer items-center border-b-2 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-accent text-ink-primary font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink-primary'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Subtle status indicator */}
        <div
          className="hidden items-center gap-2 font-mono text-[11px] uppercase tracking-[0.06em] text-ink-muted whitespace-nowrap shrink-0 md:flex"
          aria-live="polite"
        >
          {isAuditing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              <span className="text-accent">Auditing</span>
            </>
          ) : checksActive ? (
            <span className="text-ink-secondary">Checks Ready</span>
          ) : (
            <span>Checks Idle</span>
          )}
        </div>
      </div>
    </header>
  );
}
