import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Info, AlertTriangle } from 'lucide-react';
import { AuditVerdictPanel } from './components/AuditVerdictPanel';
import { BatchAuditModal } from './components/BatchAuditModal';
import { ConfigEditor, type ActiveEditorTab } from './components/ConfigEditor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HeroIntake } from './components/HeroIntake';
import { PrintSummaryModal } from './components/PrintSummaryModal';
import { RunHistoryDrawer } from './components/RunHistoryDrawer';
import { TopBar, type WorkspaceNavTarget } from './components/TopBar';
import { runDeterministicAudit } from './shared/auditor';
import { evaluateStaleness, type AuditSnapshot } from './shared/auditState';
import { RIGGATE_SCOPE_DISCLAIMER } from './shared/integrity';
import { downloadTextFile } from './shared/export';
import {
  createHistoryEntry,
  loadRunHistory,
  saveRunHistory,
  type HistoryEntry,
} from './shared/history';
import { computeLineDiff, formatUnifiedPatch, getSuggestedFix } from './shared/patcher';
import { DEFAULT_PRESET, PRESET_FIXTURES } from './shared/presets';
import type {
  AuditReport,
  ConfigFormat,
  EngineerBrief,
  Finding,
  JointSpec,
  Severity,
  SuggestedFix,
} from './shared/types';

function severityRank(s: Severity): number {
  return s === 'BLOCK' ? 2 : s === 'WARN' ? 1 : 0;
}

export default function App() {
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_PRESET.id);
  const [activeTab, setActiveTab] = useState<ActiveEditorTab>('primary');
  const [baselineConfigText, setBaselineConfigText] = useState<string>(DEFAULT_PRESET.configText);
  const [baselineControllerText, setBaselineControllerText] = useState<string>(
    DEFAULT_PRESET.controllerText
  );
  const [configText, setConfigText] = useState<string>(DEFAULT_PRESET.configText);
  const [controllerText, setControllerText] = useState<string>(DEFAULT_PRESET.controllerText);
  const [format, setFormat] = useState<ConfigFormat>(DEFAULT_PRESET.format);
  const [controllerFormat, setControllerFormat] = useState<ConfigFormat>(
    DEFAULT_PRESET.controllerFormat
  );
  const [taskPrompt, setTaskPrompt] = useState<string>(DEFAULT_PRESET.taskPrompt);
  const [aiAvailable, setAiAvailable] = useState<boolean>(false);
  const [checksActive, setChecksActive] = useState<boolean>(true);
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [isBriefLoading, setIsBriefLoading] = useState<boolean>(false);
  const [dirty, setDirty] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [initialReport] = useState<AuditReport>(() =>
    runDeterministicAudit({
      configText: DEFAULT_PRESET.configText,
      format: DEFAULT_PRESET.format,
      controllerText: DEFAULT_PRESET.controllerText,
      controllerFormat: DEFAULT_PRESET.controllerFormat,
      taskPrompt: DEFAULT_PRESET.taskPrompt,
    })
  );
  const [report, setReport] = useState<AuditReport>(initialReport);
  const [lastAuditedSnapshot, setLastAuditedSnapshot] = useState<AuditSnapshot>({
    primary: DEFAULT_PRESET.configText,
    controller: DEFAULT_PRESET.controllerText,
    task: DEFAULT_PRESET.taskPrompt,
  });
  const [lastValidTimestamp, setLastValidTimestamp] = useState<string | null>(
    initialReport.parseBlocked ? null : initialReport.timestamp
  );
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [highlightedLine, setHighlightedLine] = useState<{
    tab: ActiveEditorTab;
    line: number;
  } | null>(null);
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);

  // Workflow drawers / modals
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadRunHistory());
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [batchOpen, setBatchOpen] = useState<boolean>(false);
  const [printOpen, setPrintOpen] = useState<boolean>(false);
  const [narrowPane, setNarrowPane] = useState<'editor' | 'verdict'>('verdict');
  const [verdictViewTab, setVerdictViewTab] = useState<'findings' | 'diff'>('findings');
  const [activeNav, setActiveNav] = useState<WorkspaceNavTarget>('validator');

  // Action feedback toast
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    tone: 'info' | 'ok' | 'warn';
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: 'info' | 'ok' | 'warn' = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = Date.now();
    setToast({ id, message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const requestSeqRef = useRef(0);
  const initialBriefTriggeredRef = useRef(false);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setChecksActive(Boolean(data.deterministicEngine));
        setAiAvailable(Boolean(data.aiExplainerConfigured));
      })
      .catch(() => {
        setChecksActive(true);
      });
  }, []);

  const recordRun = useCallback(
    (entryParams: {
      presetId?: string;
      presetName?: string;
      format: ConfigFormat;
      controllerFormat: ConfigFormat;
      configText: string;
      controllerText: string;
      taskPrompt: string;
      report: AuditReport;
    }) => {
      const entry = createHistoryEntry(entryParams);
      setHistory((prev) => {
        const next = [entry, ...prev].slice(0, 40);
        saveRunHistory(next);
        return next;
      });
    },
    []
  );

  const primaryDiff = useMemo(
    () => computeLineDiff(baselineConfigText, configText),
    [baselineConfigText, configText]
  );
  const controllerDiff = useMemo(
    () => computeLineDiff(baselineControllerText, controllerText),
    [baselineControllerText, controllerText]
  );
  const hasDiff = useMemo(
    () =>
      primaryDiff.some((l) => l.type !== 'same') || controllerDiff.some((l) => l.type !== 'same'),
    [primaryDiff, controllerDiff]
  );

  const { primaryDirty, controllerDirty, staleSources } = useMemo(
    () =>
      evaluateStaleness(
        { primary: configText, controller: controllerText, task: taskPrompt },
        lastAuditedSnapshot
      ),
    [configText, controllerText, taskPrompt, lastAuditedSnapshot]
  );

  const commitReportSnapshot = useCallback(
    (nextReport: AuditReport, snapshot: AuditSnapshot) => {
      setReport(nextReport);
      setLastAuditedSnapshot(snapshot);
      if (!nextReport.parseBlocked) {
        setLastValidTimestamp(nextReport.timestamp);
      }
    },
    []
  );

  const faultLinesByTab = useMemo(() => {
    const primary: Record<number, Severity> = {};
    const controller: Record<number, Severity> = {};
    for (const f of report.findings) {
      if (f.line === null || f.severity === 'PASS' || f.source === 'task') continue;
      const target = f.source === 'controller' ? controller : primary;
      const prev = target[f.line];
      if (!prev || severityRank(f.severity) > severityRank(prev)) {
        target[f.line] = f.severity;
      }
    }
    return { primary, controller };
  }, [report.findings]);

  const { fixesByFindingId, availableFixes } = useMemo(() => {
    const map: Record<string, SuggestedFix> = {};
    const list: SuggestedFix[] = [];
    for (const finding of report.findings) {
      const fix = getSuggestedFix(finding, configText, controllerText, report.joints);
      if (fix) {
        map[finding.id] = fix;
        list.push(fix);
      }
    }
    return { fixesByFindingId: map, availableFixes: list };
  }, [report.findings, report.joints, configText, controllerText]);

  const executeAudit = useCallback(
    async (
      params: {
        configText: string;
        format: ConfigFormat;
        controllerText: string;
        controllerFormat: ConfigFormat;
        taskPrompt: string;
      },
      options?: { saveToHistory?: boolean; presetId?: string; presetName?: string; announce?: boolean }
    ) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setIsAuditing(true);
      setError(null);

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch('/api/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...params, groundedOnly: false }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.error || `Server returned ${res.status}`);
        }

        const data = (await res.json()) as AuditReport;
        if (requestSeqRef.current !== seq) return;
        commitReportSnapshot(data, {
          primary: params.configText,
          controller: params.controllerText,
          task: params.taskPrompt,
        });
        setCheckedItems({});
        setDirty(false);
        setChecksActive(true);
        if (options?.saveToHistory !== false) {
          recordRun({
            presetId: options?.presetId,
            presetName: options?.presetName,
            format: params.format,
            controllerFormat: params.controllerFormat,
            configText: params.configText,
            controllerText: params.controllerText,
            taskPrompt: params.taskPrompt,
            report: data,
          });
        }
        if (options?.announce) {
          notify(
            `Audit complete: ${data.status} (${data.explainer.mode === 'ai' ? 'Gemini Live' : 'Grounded Fallback'})`,
            data.status === 'BLOCK' ? 'warn' : 'ok'
          );
        }
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        const timedOut = err instanceof DOMException && err.name === 'AbortError';
        try {
          const localReport = runDeterministicAudit(params);
          const fallbackReport: AuditReport = {
            ...localReport,
            explainer: {
              ...localReport.explainer,
              mode: 'fallback',
              fallbackCode: timedOut ? 'TIMEOUT' : 'UPSTREAM_ERROR',
              notice: timedOut
                ? 'Offline / Fallback Mode — server response timed out after 12s; ran deterministic checks locally.'
                : 'Offline / Fallback Mode — executed deterministic checks locally.',
            },
          };
          commitReportSnapshot(fallbackReport, {
            primary: params.configText,
            controller: params.controllerText,
            task: params.taskPrompt,
          });
          setCheckedItems({});
          setDirty(false);
          if (options?.saveToHistory !== false) {
            recordRun({
              presetId: options?.presetId,
              presetName: options?.presetName,
              format: params.format,
              controllerFormat: params.controllerFormat,
              configText: params.configText,
              controllerText: params.controllerText,
              taskPrompt: params.taskPrompt,
              report: fallbackReport,
            });
          }
          if (options?.announce) {
            notify(
              timedOut
                ? 'Audit timed out — completed locally in fallback mode'
                : `Audit complete locally: ${fallbackReport.status}`,
              'warn'
            );
          }
        } catch (localErr) {
          setError(localErr instanceof Error ? localErr.message : 'Unable to run audit.');
        }
      } finally {
        window.clearTimeout(timeout);
        if (requestSeqRef.current === seq) {
          setIsAuditing(false);
        }
      }
    },
    [commitReportSnapshot, recordRun, notify]
  );

  useEffect(() => {
    if (initialBriefTriggeredRef.current) return;
    initialBriefTriggeredRef.current = true;
    void executeAudit(
      {
        configText: DEFAULT_PRESET.configText,
        format: DEFAULT_PRESET.format,
        controllerText: DEFAULT_PRESET.controllerText,
        controllerFormat: DEFAULT_PRESET.controllerFormat,
        taskPrompt: DEFAULT_PRESET.taskPrompt,
      },
      { saveToHistory: false, presetName: DEFAULT_PRESET.name }
    );
  }, [executeAudit]);

  const handleRunAudit = useCallback(() => {
    if (isAuditing) return;
    if (configText.length > 250_000 || controllerText.length > 250_000) {
      notify('Input exceeds 250 KB limit — trim spec before running audit', 'warn');
      return;
    }
    const preset = PRESET_FIXTURES.find((p) => p.id === activePresetId);
    setNarrowPane('verdict');
    setError(null);
    if (!configText.trim()) {
      const instant = runDeterministicAudit({
        configText,
        format,
        controllerText,
        controllerFormat,
        taskPrompt,
      });
      commitReportSnapshot(instant, {
        primary: configText,
        controller: controllerText,
        task: taskPrompt,
      });
      setCheckedItems({});
      setDirty(false);
      notify('Robot Spec is empty — paste or load a configuration to audit', 'warn');
      return;
    }
    void executeAudit(
      {
        configText,
        format,
        controllerText,
        controllerFormat,
        taskPrompt,
      },
      { saveToHistory: true, presetId: preset?.id, presetName: preset?.name, announce: true }
    );
  }, [
    isAuditing,
    activePresetId,
    executeAudit,
    configText,
    format,
    controllerText,
    controllerFormat,
    taskPrompt,
    commitReportSnapshot,
    notify,
  ]);

  const handleRequestAiBrief = useCallback(async () => {
    setIsBriefLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch('/api/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report, groundedOnly: false }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { engineerBrief?: EngineerBrief };
      if (data.engineerBrief) {
        setReport((prev) => ({ ...prev, explainer: data.engineerBrief! }));
        setCheckedItems({});
        notify(
          data.engineerBrief.mode === 'ai'
            ? 'Engineer Brief updated (Gemini Live)'
            : 'Engineer Brief refreshed (Grounded Fallback)',
          data.engineerBrief.mode === 'ai' ? 'ok' : 'info'
        );
      }
    } catch (err) {
      const timedOut = err instanceof DOMException && err.name === 'AbortError';
      setReport((prev) => ({
        ...prev,
        explainer: {
          ...prev.explainer,
          mode: 'fallback',
          fallbackCode: timedOut ? 'TIMEOUT' : 'UPSTREAM_ERROR',
          notice: timedOut
            ? 'Offline / Fallback Mode — Engineer Brief timed out after 12s.'
            : 'Offline / Fallback Mode — unable to reach /api/brief.',
        },
      }));
      notify(
        timedOut ? 'Brief timed out — using Grounded Fallback' : 'Offline — using Grounded Fallback',
        'warn'
      );
    } finally {
      window.clearTimeout(timeout);
      setIsBriefLoading(false);
    }
  }, [report, notify]);

  const handleApplyFix = useCallback(
    (fix: SuggestedFix) => {
      const previousStatus = report.status;
      const nextPrimary = fix.source === 'primary' ? fix.nextText : configText;
      const nextController = fix.source === 'controller' ? fix.nextText : controllerText;

      setConfigText(nextPrimary);
      setControllerText(nextController);
      setActiveTab(fix.source);
      setHighlightedLine({ tab: fix.source, line: fix.line });
      setActiveFindingId(null);
      setDirty(true);

      const instant = runDeterministicAudit({
        configText: nextPrimary,
        format,
        controllerText: nextController,
        controllerFormat,
        taskPrompt,
      });
      commitReportSnapshot(instant, {
        primary: nextPrimary,
        controller: nextController,
        task: taskPrompt,
      });
      setCheckedItems({});
      notify(
        previousStatus !== instant.status
          ? `${fix.disclaimer}: ${fix.label} (${previousStatus} → ${instant.status})`
          : `${fix.disclaimer}: ${fix.label}`,
        'ok'
      );
    },
    [
      report.status,
      configText,
      controllerText,
      format,
      controllerFormat,
      taskPrompt,
      commitReportSnapshot,
      notify,
    ]
  );

  const handleRevertBaseline = useCallback(() => {
    setConfigText(baselineConfigText);
    setControllerText(baselineControllerText);
    setHighlightedLine(null);
    setActiveFindingId(null);
    setDirty(false);
    const reverted = runDeterministicAudit({
      configText: baselineConfigText,
      format,
      controllerText: baselineControllerText,
      controllerFormat,
      taskPrompt,
    });
    commitReportSnapshot(reverted, {
      primary: baselineConfigText,
      controller: baselineControllerText,
      task: taskPrompt,
    });
    setCheckedItems({});
    notify('Reverted draft edits to baseline', 'info');
  }, [
    baselineConfigText,
    baselineControllerText,
    format,
    controllerFormat,
    taskPrompt,
    commitReportSnapshot,
    notify,
  ]);

  const handleCopyPatch = useCallback(async (): Promise<boolean> => {
    const sections: string[] = [];
    const primaryChanged = primaryDiff.some((l) => l.type !== 'same');
    const ctrlChanged = controllerDiff.some((l) => l.type !== 'same');

    if (primaryChanged || ctrlChanged) {
      if (primaryChanged) sections.push(formatUnifiedPatch('primary.config', primaryDiff));
      if (ctrlChanged) sections.push(formatUnifiedPatch('controller.override', controllerDiff));
    } else {
      sections.push(activeTab === 'controller' ? controllerText : configText);
    }

    const payload = sections.join('\n\n');
    const isPatch = primaryChanged || ctrlChanged;
    try {
      await navigator.clipboard.writeText(payload);
      notify(
        isPatch ? 'Copied sanitized patch to clipboard' : 'Copied active config to clipboard',
        'ok'
      );
      return true;
    } catch {
      const fallbackFile = isPatch ? 'riggate-sanitized.patch' : 'riggate-active-config.txt';
      downloadTextFile(fallbackFile, payload, 'text/plain');
      notify(`Clipboard blocked — downloaded ${fallbackFile}`, 'info');
      return true;
    }
  }, [primaryDiff, controllerDiff, activeTab, configText, controllerText, notify]);

  const loadPreset = useCallback(
    (presetId: string, labelPrefix = 'Loaded preset') => {
      const preset = PRESET_FIXTURES.find((p) => p.id === presetId);
      if (!preset) return;
      setHistoryOpen(false);
      setBatchOpen(false);
      setPrintOpen(false);
      setError(null);
      setActivePresetId(preset.id);
      setActiveTab('primary');
      setBaselineConfigText(preset.configText);
      setBaselineControllerText(preset.controllerText);
      setConfigText(preset.configText);
      setControllerText(preset.controllerText);
      setFormat(preset.format);
      setControllerFormat(preset.controllerFormat);
      setTaskPrompt(preset.taskPrompt);
      setLastAuditedSnapshot({
        primary: preset.configText,
        controller: preset.controllerText,
        task: preset.taskPrompt,
      });
      setHighlightedLine(null);
      setActiveFindingId(null);
      setCheckedItems({});
      setDirty(false);
      notify(`${labelPrefix}: ${preset.name}`, 'info');
      void executeAudit(
        {
          configText: preset.configText,
          format: preset.format,
          controllerText: preset.controllerText,
          controllerFormat: preset.controllerFormat,
          taskPrompt: preset.taskPrompt,
        },
        { saveToHistory: true, presetId: preset.id, presetName: preset.name }
      );
    },
    [executeAudit, notify]
  );

  const handleReloadHistory = useCallback(
    (entry: HistoryEntry) => {
      const matchedPreset =
        (entry.presetId && PRESET_FIXTURES.find((p) => p.id === entry.presetId)) ||
        PRESET_FIXTURES.find(
          (p) =>
            p.configText === entry.configText &&
            p.controllerText === entry.controllerText &&
            p.taskPrompt === entry.taskPrompt
        );
      setHistoryOpen(false);
      setBatchOpen(false);
      setPrintOpen(false);
      setError(null);
      setActivePresetId(matchedPreset ? matchedPreset.id : 'custom');
      setActiveTab('primary');
      setBaselineConfigText(entry.configText);
      setBaselineControllerText(entry.controllerText);
      setConfigText(entry.configText);
      setControllerText(entry.controllerText);
      setFormat(entry.format);
      setControllerFormat(entry.controllerFormat);
      setTaskPrompt(entry.taskPrompt);
      commitReportSnapshot(entry.report, {
        primary: entry.configText,
        controller: entry.controllerText,
        task: entry.taskPrompt,
      });
      setHighlightedLine(null);
      setActiveFindingId(null);
      setCheckedItems({});
      setDirty(false);
      notify(`Reloaded run: ${entry.configName}`, 'ok');
    },
    [commitReportSnapshot, notify]
  );

  const handleDeleteHistory = useCallback(
    (id: string) => {
      setHistory((prev) => {
        const next = prev.filter((item) => item.id !== id);
        saveRunHistory(next);
        return next;
      });
      notify('Removed run from history', 'info');
    },
    [notify]
  );

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    saveRunHistory([]);
    notify('Cleared saved run history', 'info');
  }, [notify]);

  const handleResetBench = useCallback(() => {
    const targetId = activePresetId === 'custom' ? DEFAULT_PRESET.id : activePresetId;
    loadPreset(targetId, 'Bench reset to');
  }, [activePresetId, loadPreset]);

  const handleJumpToFinding = useCallback((finding: Finding) => {
    if (finding.line === null || finding.source === 'task') return;
    const targetTab: ActiveEditorTab = finding.source === 'controller' ? 'controller' : 'primary';
    setActiveTab(targetTab);
    setHighlightedLine({ tab: targetTab, line: finding.line });
    setActiveFindingId(finding.id);
    setNarrowPane('editor');
  }, []);

  const handleSelectJoint = useCallback((joint: JointSpec) => {
    if (joint.line === null) return;
    const targetTab: ActiveEditorTab = joint.source === 'controller' ? 'controller' : 'primary';
    setActiveTab(targetTab);
    setHighlightedLine({ tab: targetTab, line: joint.line });
    setActiveFindingId(null);
    setNarrowPane('editor');
  }, []);

  const handleClearActive = useCallback(() => {
    const nextPrimary = activeTab === 'primary' ? '' : configText;
    const nextController = activeTab === 'controller' ? '' : controllerText;
    if (activeTab === 'primary') setConfigText('');
    else setControllerText('');
    setActivePresetId('custom');
    setHighlightedLine(null);
    setActiveFindingId(null);
    setDirty(true);
    const instant = runDeterministicAudit({
      configText: nextPrimary,
      format,
      controllerText: nextController,
      controllerFormat,
      taskPrompt,
    });
    commitReportSnapshot(instant, {
      primary: nextPrimary,
      controller: nextController,
      task: taskPrompt,
    });
    setCheckedItems({});
    notify(activeTab === 'primary' ? 'Cleared Robot Spec' : 'Cleared Controller', 'info');
  }, [
    activeTab,
    configText,
    controllerText,
    format,
    controllerFormat,
    taskPrompt,
    commitReportSnapshot,
    notify,
  ]);

  const handleAutoReparse = useCallback(
    (detected: string) => {
      const instant = runDeterministicAudit({
        configText,
        format: 'auto',
        controllerText,
        controllerFormat: 'auto',
        taskPrompt,
      });
      commitReportSnapshot(instant, {
        primary: configText,
        controller: controllerText,
        task: taskPrompt,
      });
      setCheckedItems({});
      notify(`Re-parsed buffer as ${detected}`, 'ok');
    },
    [configText, controllerText, taskPrompt, commitReportSnapshot, notify]
  );

  const handleNavigate = useCallback((target: WorkspaceNavTarget) => {
    if (target === 'fixtures') {
      setBatchOpen(true);
      return;
    }
    setActiveNav(target);
    if (target === 'diff') {
      setVerdictViewTab('diff');
      setNarrowPane('verdict');
      document.getElementById('workspace-bench')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (target === 'brief') {
      setVerdictViewTab('findings');
      setNarrowPane('verdict');
      window.setTimeout(() => {
        document.getElementById('engineer-brief-section')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 40);
      return;
    }
    // validator
    setVerdictViewTab('findings');
    document.getElementById('workspace-bench')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleHeroFileUpload = useCallback(
    (file: File) => {
      if (file.size > 250_000) {
        notify(`"${file.name}" exceeds the 250 KB limit.`, 'warn');
        return;
      }
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const extFmt: ConfigFormat =
        ext === 'urdf' || ext === 'xml'
          ? 'urdf'
          : ext === 'json'
            ? 'json'
            : ext === 'yaml' || ext === 'yml'
              ? 'yaml'
              : 'auto';
      const reader = new FileReader();
      reader.onerror = () => notify(`Could not read "${file.name}".`, 'warn');
      reader.onload = () => {
        const content = typeof reader.result === 'string' ? reader.result : '';
        const nextPrimary = activeTab === 'primary' ? content : configText;
        const nextController = activeTab === 'controller' ? content : controllerText;
        if (activeTab === 'primary') {
          setConfigText(content);
          setFormat('auto');
        } else {
          setControllerText(content);
          setControllerFormat('auto');
        }
        setActivePresetId('custom');
        setHighlightedLine(null);
        setActiveFindingId(null);
        setDirty(true);
        const instant = runDeterministicAudit({
          configText: nextPrimary,
          format: 'auto',
          controllerText: nextController,
          controllerFormat: 'auto',
          taskPrompt,
        });
        commitReportSnapshot(instant, {
          primary: nextPrimary,
          controller: nextController,
          task: taskPrompt,
        });
        setCheckedItems({});
        setNarrowPane('verdict');
        const resolved = extFmt === 'auto' ? instant.format : extFmt;
        notify(
          `Loaded ${file.name} (${resolved.toUpperCase()}) · ${instant.status}`,
          instant.status === 'BLOCK' ? 'warn' : 'ok'
        );
      };
      reader.readAsText(file);
    },
    [activeTab, configText, controllerText, taskPrompt, commitReportSnapshot, notify]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleRunAudit();
      } else if (
        e.key === 'Escape' &&
        (highlightedLine || activeFindingId) &&
        !historyOpen &&
        !batchOpen &&
        !printOpen
      ) {
        setHighlightedLine(null);
        setActiveFindingId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRunAudit, highlightedLine, activeFindingId, historyOpen, batchOpen, printOpen]);

  return (
    <div id="top" className="flex min-h-screen flex-col text-ink-primary">
      <TopBar
        activeNav={batchOpen ? 'fixtures' : activeNav}
        isAuditing={isAuditing}
        checksActive={checksActive}
        onNavigate={handleNavigate}
      />

      <main className="no-print mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:py-7 overflow-x-clip">
        <HeroIntake
          presets={PRESET_FIXTURES}
          activePresetId={activePresetId}
          isAuditing={isAuditing}
          historyCount={history.length}
          onUploadFile={handleHeroFileUpload}
          onSelectPreset={loadPreset}
          onRunAudit={handleRunAudit}
          onOpenHistory={() => setHistoryOpen(true)}
          onResetBench={handleResetBench}
        />

        <div id="workspace-bench" className="scroll-mt-16" />
        {/* Compact narrow-pane toggle */}
        <div
          role="tablist"
          aria-label="Workspace pane"
          className="mb-3 flex items-center gap-5 border-b border-bench-line lg:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={narrowPane === 'verdict'}
            onClick={() => setNarrowPane('verdict')}
            className={`cursor-pointer border-b-2 pb-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              narrowPane === 'verdict'
                ? 'border-accent text-ink-primary'
                : 'border-transparent text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Verdict / Brief
            <span className="ml-1.5 font-mono text-ink-muted">{report.status}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={narrowPane === 'editor'}
            onClick={() => setNarrowPane('editor')}
            className={`cursor-pointer border-b-2 pb-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              narrowPane === 'editor'
                ? 'border-accent text-ink-primary'
                : 'border-transparent text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Config Editor
          </button>
        </div>

        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className={`min-w-0 w-full ${narrowPane === 'editor' ? 'block' : 'hidden'} lg:block`}>
            <ErrorBoundary scope="Config Editor">
              <ConfigEditor
                activeTab={activeTab}
                onTabChange={setActiveTab}
                configText={configText}
                onConfigChange={(val) => {
                  setConfigText(val);
                  setActivePresetId('custom');
                  setDirty(true);
                }}
                controllerText={controllerText}
                onControllerChange={(val) => {
                  setControllerText(val);
                  setActivePresetId('custom');
                  setDirty(true);
                }}
                format={format}
                onFormatChange={(fmt) => {
                  setFormat(fmt);
                  setDirty(true);
                }}
                controllerFormat={controllerFormat}
                onControllerFormatChange={(fmt) => {
                  setControllerFormat(fmt);
                  setDirty(true);
                }}
                taskPrompt={taskPrompt}
                onTaskPromptChange={(val) => {
                  setTaskPrompt(val);
                  setDirty(true);
                }}
                highlightedLine={highlightedLine}
                onClearHighlight={() => {
                  setHighlightedLine(null);
                  setActiveFindingId(null);
                }}
                faultLinesByTab={faultLinesByTab}
                isAuditing={isAuditing}
                onRunAudit={handleRunAudit}
                onClearActive={handleClearActive}
                onCopyPatch={handleCopyPatch}
                onAutoReparse={handleAutoReparse}
                onFileLoaded={(filename, detectedFormat, content, target) => {
                  const nextPrimary = target === 'primary' ? content : configText;
                  const nextController = target === 'controller' ? content : controllerText;
                  const instant = runDeterministicAudit({
                    configText: nextPrimary,
                    format: 'auto',
                    controllerText: nextController,
                    controllerFormat: 'auto',
                    taskPrompt,
                  });
                  commitReportSnapshot(instant, {
                    primary: nextPrimary,
                    controller: nextController,
                    task: taskPrompt,
                  });
                  setCheckedItems({});
                  notify(
                    `Loaded ${filename} (${detectedFormat}) · ${instant.status}`,
                    instant.status === 'BLOCK' ? 'warn' : 'ok'
                  );
                }}
                onFileError={(message) => notify(message, 'warn')}
                hasDiff={hasDiff}
                dirty={dirty}
                primaryDirty={primaryDirty}
                controllerDirty={controllerDirty}
              />
            </ErrorBoundary>
          </div>

          <div className={`min-w-0 w-full ${narrowPane === 'verdict' ? 'block' : 'hidden'} lg:block`}>
            <ErrorBoundary scope="Audit Verdict">
              <AuditVerdictPanel
                report={report}
                error={error}
                isAuditing={isAuditing}
                checkedItems={checkedItems}
                onToggleCheck={(idx) =>
                  setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))
                }
                onJumpToFinding={handleJumpToFinding}
                activeFindingId={activeFindingId}
                onSelectJoint={handleSelectJoint}
                onRequestAiBrief={handleRequestAiBrief}
                isBriefLoading={isBriefLoading}
                aiAvailable={aiAvailable}
                staleSources={staleSources}
                lastValidTimestamp={lastValidTimestamp}
                fixesByFindingId={fixesByFindingId}
                availableFixes={availableFixes}
                primaryDiff={primaryDiff}
                controllerDiff={controllerDiff}
                hasController={
                  controllerText.trim().length > 0 || baselineControllerText.trim().length > 0
                }
                onApplyFix={handleApplyFix}
                onRevertBaseline={handleRevertBaseline}
                onCopyPatch={handleCopyPatch}
                onOpenPrintSummary={() => setPrintOpen(true)}
                onNotify={notify}
                viewTab={verdictViewTab}
                onViewTabChange={(next) => {
                  setVerdictViewTab(next);
                  setActiveNav(next === 'diff' ? 'diff' : 'validator');
                }}
              />
            </ErrorBoundary>
          </div>
        </div>
      </main>

      <footer className="no-print border-t border-bench-line bg-bench-bg px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-baseline justify-between gap-2 text-xs text-ink-muted">
          <p className="max-w-5xl leading-relaxed">
            <span className="font-mono uppercase tracking-[0.06em] text-ink-secondary">
              Scope &amp; Limitations:
            </span>{' '}
            {RIGGATE_SCOPE_DISCLAIMER}
          </p>
          <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-ink-muted whitespace-nowrap">
            Static spec audit · local history
          </span>
        </div>
      </footer>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 right-4 z-50 max-w-sm"
        >
          <button
            type="button"
            onClick={() => setToast(null)}
            className={`bench-panel flex cursor-pointer items-center gap-2 rounded-[3px] border px-3 py-2 text-left text-xs font-mono shadow-xl transition-colors ${
              toast.tone === 'ok'
                ? 'border-verdict-pass/50 text-ink-primary'
                : toast.tone === 'warn'
                  ? 'border-verdict-warn/50 text-ink-primary'
                  : 'border-bench-line-strong text-ink-primary'
            }`}
          >
            {toast.tone === 'ok' ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-verdict-pass" aria-hidden="true" />
            ) : toast.tone === 'warn' ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-verdict-warn" aria-hidden="true" />
            ) : (
              <Info className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            )}
            <span>{toast.message}</span>
          </button>
        </div>
      )}

      <RunHistoryDrawer
        open={historyOpen}
        entries={history}
        onClose={() => setHistoryOpen(false)}
        onReloadEntry={handleReloadHistory}
        onDeleteEntry={handleDeleteHistory}
        onClearAll={handleClearHistory}
      />

      <BatchAuditModal
        open={batchOpen}
        presets={PRESET_FIXTURES}
        onClose={() => setBatchOpen(false)}
        onOpenFixture={(presetId) => loadPreset(presetId, 'Opened fixture')}
      />

      <PrintSummaryModal
        open={printOpen}
        report={report}
        onClose={() => setPrintOpen(false)}
        onPrint={() => notify('Opened print summary dialog', 'info')}
      />
    </div>
  );
}
