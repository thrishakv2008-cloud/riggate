import { useRef } from 'react';
import { ChevronDown, FileUp, History, Play, RotateCcw } from 'lucide-react';
import type { PresetFixture } from '../shared/types';

interface HeroIntakeProps {
  presets: PresetFixture[];
  activePresetId: string;
  isAuditing: boolean;
  historyCount: number;
  onUploadFile: (file: File) => void;
  onSelectPreset: (presetId: string) => void;
  onRunAudit: () => void;
  onOpenHistory: () => void;
  onResetBench: () => void;
}

export function HeroIntake({
  presets,
  activePresetId,
  isAuditing,
  historyCount,
  onUploadFile,
  onSelectPreset,
  onRunAudit,
  onOpenHistory,
  onResetBench,
}: HeroIntakeProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activePresetName =
    presets.find((p) => p.id === activePresetId)?.name ?? 'Custom Input';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUploadFile(file);
    e.target.value = '';
  };

  return (
    <section
      aria-label="Specification Intake"
      className="no-print border-b border-bench-line pb-5 mb-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-[clamp(1.6rem,2.6vw,2.25rem)] font-bold tracking-[-0.025em] leading-[1.12] text-ink-primary [text-wrap:balance]">
            Pre-flight spec &amp; config audit before simulation
          </h1>
          <p className="mt-2 text-[14px] leading-snug text-ink-secondary">
            Deterministic URDF, YAML, and JSON verification with cross-file drift checks, draft
            patches, and offline-safe engineering briefs.
          </p>
        </div>

        {/* Prominent single-row intake strip */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".urdf,.xml,.yaml,.yml,.json,.txt"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="bench-field flex h-9 cursor-pointer items-center gap-1.5 rounded-[3px] px-3 text-xs font-medium text-ink-primary transition-colors hover:border-accent/60 hover:text-accent whitespace-nowrap shrink-0"
          >
            <FileUp className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Upload URDF/YAML/JSON</span>
          </button>

          <div className="relative" title={activePresetName}>
            <label htmlFor="hero-preset-select" className="sr-only">
              Load preset fixture
            </label>
            <select
              id="hero-preset-select"
              title={activePresetName}
              value={activePresetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              className="bench-field h-9 cursor-pointer appearance-none rounded-[3px] pl-3 pr-7 text-xs font-medium text-ink-primary transition-colors hover:border-bench-line-strong max-w-[205px] sm:max-w-[240px] truncate"
            >
              {activePresetId === 'custom' && (
                <option value="custom" className="bg-bench-panel-solid text-ink-primary">
                  Custom Input
                </option>
              )}
              {presets.map((preset) => (
                <option
                  key={preset.id}
                  value={preset.id}
                  className="bg-bench-panel-solid text-ink-primary"
                >
                  {preset.name}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
          </div>

          <button
            type="button"
            onClick={onRunAudit}
            disabled={isAuditing}
            className="flex h-9 cursor-pointer items-center gap-1.5 rounded-[3px] bg-accent px-4 text-xs font-semibold text-[#031014] transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{isAuditing ? 'Running...' : 'Run Audit'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenHistory}
            title="Open local Run History"
            className="bench-field flex h-9 cursor-pointer items-center gap-1.5 rounded-[3px] px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0 tabular-nums"
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>History</span>
            {historyCount > 0 && (
              <span className="font-mono text-xs text-accent">{historyCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={onResetBench}
            title="Reset bench to selected preset baseline"
            aria-label="Reset Bench"
            className="bench-field flex h-9 w-9 cursor-pointer items-center justify-center rounded-[3px] text-ink-muted transition-colors hover:border-bench-line-strong hover:text-ink-primary shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
