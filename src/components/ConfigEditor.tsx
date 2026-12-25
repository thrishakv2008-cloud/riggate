import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, FileUp, Play, Trash2 } from 'lucide-react';
import { detectFormat } from '../shared/auditor';
import { scanSensitiveContent } from '../shared/redaction';
import { renderHighlightedLine } from '../shared/syntax';
import type { ConfigFormat, Severity } from '../shared/types';

export type ActiveEditorTab = 'primary' | 'controller';

interface ConfigEditorProps {
  activeTab: ActiveEditorTab;
  onTabChange: (tab: ActiveEditorTab) => void;
  configText: string;
  onConfigChange: (value: string) => void;
  controllerText: string;
  onControllerChange: (value: string) => void;
  format: ConfigFormat;
  onFormatChange: (fmt: ConfigFormat) => void;
  controllerFormat: ConfigFormat;
  onControllerFormatChange: (fmt: ConfigFormat) => void;
  taskPrompt: string;
  onTaskPromptChange: (value: string) => void;
  highlightedLine: { tab: ActiveEditorTab; line: number } | null;
  onClearHighlight: () => void;
  faultLinesByTab: {
    primary: Record<number, Severity>;
    controller: Record<number, Severity>;
  };
  isAuditing: boolean;
  onRunAudit: () => void;
  onClearActive: () => void;
  onCopyPatch: () => Promise<boolean>;
  onAutoReparse: (detected: string) => void;
  onFileLoaded: (filename: string, detectedFormat: string, content: string, target: ActiveEditorTab) => void;
  onFileError: (message: string) => void;
  hasDiff: boolean;
  dirty: boolean;
  primaryDirty?: boolean;
  controllerDirty?: boolean;
}

function detectExtFormat(filename: string): ConfigFormat {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'urdf' || ext === 'xml') return 'urdf';
  if (ext === 'json') return 'json';
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  return 'auto';
}

export function ConfigEditor({
  activeTab,
  onTabChange,
  configText,
  onConfigChange,
  controllerText,
  onControllerChange,
  format,
  onFormatChange,
  controllerFormat,
  onControllerFormatChange,
  taskPrompt,
  onTaskPromptChange,
  highlightedLine,
  onClearHighlight,
  faultLinesByTab,
  isAuditing,
  onRunAudit,
  onClearActive,
  onCopyPatch,
  onAutoReparse,
  onFileLoaded,
  onFileError,
  hasDiff,
  dirty,
  primaryDirty = false,
  controllerDirty = false,
}: ConfigEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [copied, setCopied] = useState(false);

  const currentText = activeTab === 'primary' ? configText : controllerText;
  const currentFormat = activeTab === 'primary' ? format : controllerFormat;
  const resolvedFormat = detectFormat(currentText, currentFormat);
  const lines = currentText.split('\n');
  const lineCount = Math.max(lines.length, 1);
  const usePlainMode = lineCount > 1500;
  const isOversized = currentText.length > 250_000;
  const activeHighlight =
    highlightedLine && highlightedLine.tab === activeTab ? highlightedLine.line : null;
  const faultLines = faultLinesByTab[activeTab];

  useEffect(() => {
    if (!activeHighlight || !textareaRef.current || !gutterRef.current || !highlightRef.current) {
      return;
    }
    const lineHeightPx = 20;
    const targetScroll = Math.max(0, (activeHighlight - 6) * lineHeightPx);
    textareaRef.current.scrollTop = targetScroll;
    gutterRef.current.scrollTop = targetScroll;
    highlightRef.current.scrollTop = targetScroll;
  }, [activeHighlight, activeTab]);

  const handleScrollSync = () => {
    if (!textareaRef.current) return;
    const { scrollTop, scrollLeft } = textareaRef.current;
    if (gutterRef.current) gutterRef.current.scrollTop = scrollTop;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = scrollTop;
      highlightRef.current.scrollLeft = scrollLeft;
    }
  };

  const ingestFile = (file: File) => {
    if (file.size > 250_000) {
      onFileError(`"${file.name}" exceeds the 250 KB limit.`);
      return;
    }
    const detected = detectExtFormat(file.name);
    const reader = new FileReader();
    reader.onerror = () => {
      onFileError(`Could not read "${file.name}".`);
    };
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const resolved = detectFormat(content, detected);
      if (activeTab === 'primary') {
        onConfigChange(content);
        onFormatChange('auto');
      } else {
        onControllerChange(content);
        onControllerFormatChange('auto');
      }
      onClearHighlight();
      onFileLoaded(file.name, resolved.toUpperCase(), content, activeTab);
    };
    reader.readAsText(file);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) ingestFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) ingestFile(file);
  };

  const handleCopyClick = async () => {
    const ok = await onCopyPatch();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const hasController = controllerText.trim().length > 0;

  return (
    <section
      aria-label="Specification Input"
      className="bench-panel flex min-w-0 flex-col rounded-[4px] overflow-hidden"
    >
      {/* Header row with source tabs and format selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-bench-line bg-[#070a0f] px-4 py-2.5">
        <div className="flex items-center gap-4 -mb-2.5">
          <button
            type="button"
            onClick={() => onTabChange('primary')}
            className={`cursor-pointer border-b-2 pb-2.5 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'primary'
                ? 'border-accent text-ink-primary font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink-primary'
            }`}
          >
            Robot Spec{primaryDirty ? ' · Edited' : ''}
          </button>
          <button
            type="button"
            onClick={() => onTabChange('controller')}
            className={`cursor-pointer border-b-2 pb-2.5 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'controller'
                ? 'border-accent text-ink-primary font-semibold'
                : 'border-transparent text-ink-muted hover:text-ink-primary'
            }`}
          >
            Controller{controllerDirty ? ' · Edited' : hasController ? ' · Set' : ''}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'primary') onFormatChange('auto');
              else onControllerFormatChange('auto');
              onAutoReparse(resolvedFormat.toUpperCase());
            }}
            title={`Auto-detected ${resolvedFormat.toUpperCase()} — click to re-parse`}
            className="bench-field flex h-7 cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-mono text-ink-primary transition-colors hover:border-accent/60 hover:text-accent whitespace-nowrap shrink-0"
          >
            <span className="text-ink-muted">Auto</span>
            <span aria-hidden="true" className="text-ink-muted">·</span>
            <span className="text-accent font-medium">{resolvedFormat.toUpperCase()}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".urdf,.xml,.yaml,.yml,.json,.txt"
            className="hidden"
            onChange={handleFileUpload}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Upload URDF, YAML, or JSON file"
            className="bench-field flex h-7 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Upload</span>
          </button>

          <button
            type="button"
            onClick={handleCopyClick}
            title={hasDiff ? 'Copy sanitized unified patch' : 'Copy sanitized config'}
            className="bench-field flex h-7 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-bench-line-strong hover:text-ink-primary whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-verdict-pass" aria-hidden="true" />
                <span className="text-verdict-pass">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Copy Sanitized Patch</span>
                <span className="sm:hidden">Patch</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClearActive}
            title="Clear current tab"
            className="bench-field flex h-7 w-7 cursor-pointer items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:border-bench-line-strong hover:text-verdict-block shrink-0"
            aria-label="Clear current editor tab"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Line metadata bar */}
      <div className="flex items-center justify-between gap-2 border-b border-bench-line bg-[#05070a] px-4 py-1.5 text-[11px] font-mono text-ink-muted">
        <div className="flex items-center gap-2 truncate">
          <span>{activeTab === 'primary' ? 'primary.config' : 'controller.override'}</span>
          <span aria-hidden="true">·</span>
          <span>{resolvedFormat.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{lineCount} lines</span>
          {usePlainMode ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-verdict-warn">Plain mode (&gt;1,500 lines)</span>
            </>
          ) : isOversized ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-verdict-block">Over 250 KB limit</span>
            </>
          ) : (
            <>
              <span aria-hidden="true">·</span>
              <span className="hidden sm:inline">Drop file to load</span>
            </>
          )}
        </div>
        {activeHighlight ? (
          <button
            type="button"
            onClick={onClearHighlight}
            className="cursor-pointer text-accent hover:underline whitespace-nowrap shrink-0 tabular-nums"
          >
            Line {activeHighlight} focused · Clear
          </button>
        ) : dirty ? (
          <span className="text-verdict-warn whitespace-nowrap shrink-0">Draft edited</span>
        ) : (
          <span className="whitespace-nowrap shrink-0">Baseline</span>
        )}
      </div>

      {/* Drag-and-drop syntax-highlighted editor */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragging) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDragging(false);
        }}
        onDrop={handleDrop}
        className="relative flex h-[430px] min-h-[300px] w-full bg-[#05070a] font-mono text-[12.5px] leading-[20px]"
      >
        {isDragging && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border border-dashed border-accent bg-bench-bg/92 backdrop-blur-sm">
            <div className="text-center font-mono text-xs text-accent">
              Drop .urdf, .xml, .yaml, or .json file into {activeTab === 'primary' ? 'Robot Spec' : 'Controller'}
            </div>
          </div>
        )}

        {/* Line numbers gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="select-none overflow-hidden border-r border-bench-line bg-[#070a0f] py-3 text-right text-ink-muted tabular-nums w-12 shrink-0"
        >
          {Array.from({ length: lineCount }, (_, idx) => {
            const lineNum = idx + 1;
            const isHighlighted = activeHighlight === lineNum;
            const fault = faultLines[lineNum];
            const gutterColor = isHighlighted
              ? 'bg-accent/25 text-ink-primary font-semibold'
              : fault === 'BLOCK'
                ? 'bg-verdict-block/15 text-verdict-block'
                : fault === 'WARN'
                  ? 'bg-verdict-warn/12 text-verdict-warn'
                  : '';
            return (
              <div key={lineNum} className={`h-[20px] pr-2.5 ${gutterColor}`}>
                {lineNum}
              </div>
            );
          })}
        </div>

        {/* Overlay container */}
        <div className="relative flex-1 min-w-0 overflow-hidden">
          {!usePlainMode && (
            <pre
              ref={highlightRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 m-0 overflow-hidden py-3 pl-3 pr-4 font-mono text-[12.5px] leading-[20px] whitespace-pre"
            >
              {lines.map((lineText, idx) => {
                const lineNum = idx + 1;
                const isHighlighted = activeHighlight === lineNum;
                const fault = faultLines[lineNum];
                const rowBg = isHighlighted
                  ? 'bg-accent/18'
                  : fault === 'BLOCK'
                    ? 'bg-verdict-block/[0.08]'
                    : fault === 'WARN'
                      ? 'bg-verdict-warn/[0.06]'
                      : '';
                return (
                  <div key={lineNum} className={`h-[20px] -ml-3 pl-3 pr-4 min-w-max ${rowBg}`}>
                    {renderHighlightedLine(lineText, resolvedFormat, lineNum)}
                  </div>
                );
              })}
            </pre>
          )}

          <textarea
            ref={textareaRef}
            value={currentText}
            onChange={(e) => {
              if (activeTab === 'primary') onConfigChange(e.target.value);
              else onControllerChange(e.target.value);
              if (activeHighlight) onClearHighlight();
            }}
            onScroll={handleScrollSync}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label={
              activeTab === 'primary' ? 'Robot specification editor' : 'Controller override editor'
            }
            placeholder={
              activeTab === 'primary'
                ? 'Paste or drop URDF/XML, YAML, or JSON robot specification...'
                : 'Optional: paste or drop controller YAML/JSON limits...'
            }
            className={`relative z-10 h-full w-full resize-none bg-transparent py-3 pl-3 pr-4 font-mono text-[12.5px] leading-[20px] caret-ink-primary placeholder:text-ink-muted/80 focus:outline-none whitespace-pre overflow-auto selection:bg-accent/30 ${
              usePlainMode ? 'text-ink-primary' : 'text-transparent'
            }`}
          />
        </div>
      </div>

      {/* Task Prompt Input */}
      <div className="border-t border-bench-line bg-[#070a0f] px-4 py-3">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <label
            htmlFor="task-prompt"
            className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-secondary"
          >
            Intended Task / Payload Note
          </label>
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            {taskPrompt.length}/4000
          </span>
        </div>
        <textarea
          id="task-prompt"
          rows={2}
          maxLength={4000}
          value={taskPrompt}
          onChange={(e) => onTaskPromptChange(e.target.value)}
          placeholder="Example: Pick a 2.0 kg glass beaker at 1.2 m/s near an operator."
          className="bench-field w-full resize-none rounded-[3px] px-3 py-2 font-mono text-xs leading-relaxed text-ink-primary placeholder:text-ink-muted/70"
        />
      </div>

      {/* Pre-send redaction warning */}
      <RedactionNotice
        configText={configText}
        controllerText={controllerText}
        taskPrompt={taskPrompt}
      />

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-bench-line bg-[#05070a] px-4 py-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-ink-muted">
          Deterministic rules run first
        </span>

        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[11px] text-ink-muted sm:inline whitespace-nowrap">
            ⌘/Ctrl + Enter
          </span>
          <button
            type="button"
            onClick={onRunAudit}
            disabled={isAuditing}
            className="flex h-8.5 cursor-pointer items-center gap-2 rounded-[3px] bg-accent px-4 text-xs font-semibold text-[#031014] transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bench-bg whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{isAuditing ? 'Running Audit...' : 'Run Audit'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

function RedactionNotice({
  configText,
  controllerText,
  taskPrompt,
}: {
  configText: string;
  controllerText: string;
  taskPrompt: string;
}) {
  const scan = useMemo(
    () =>
      scanSensitiveContent([
        { text: configText },
        { text: controllerText },
        { text: taskPrompt },
      ]),
    [configText, controllerText, taskPrompt]
  );

  if (!scan.hasSensitiveContent) return null;

  const summary = scan.categories
    .map((c) => `${c.label}${c.lines.length > 0 ? ` (L${c.lines.join(', ')})` : ''}`)
    .join(' · ');

  return (
    <div
      role="status"
      className="flex items-start gap-2 border-t border-verdict-warn/35 bg-verdict-warn/[0.08] px-4 py-2 text-xs text-verdict-warn"
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 leading-snug">
        <span className="font-medium">Pre-send redaction warning:</span> {summary}. Secrets and
        local paths are redacted before AI brief calls, but remove sensitive data before exporting
        or sharing.
      </p>
    </div>
  );
}
