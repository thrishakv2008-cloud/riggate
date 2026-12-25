import { computeFindingCounts } from './counts';
import type { AuditReport, ConfigFormat, Severity } from './types';

export const HISTORY_STORAGE_KEY = 'riggate_run_history_v1';
const MAX_HISTORY_ENTRIES = 40;

export interface HistoryEntry {
  id: string;
  timestamp: string;
  configName: string;
  presetId?: string;
  verdict: Severity;
  blockCount: number;
  warnCount: number;
  passCount: number;
  format: ConfigFormat;
  controllerFormat: ConfigFormat;
  configText: string;
  controllerText: string;
  taskPrompt: string;
  report: AuditReport;
}

export function loadRunHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is HistoryEntry => {
      if (!item || typeof item !== 'object') return false;
      const e = item as HistoryEntry;
      return (
        typeof e.id === 'string' &&
        typeof e.configName === 'string' &&
        (e.verdict === 'BLOCK' || e.verdict === 'WARN' || e.verdict === 'PASS') &&
        typeof e.configText === 'string' &&
        typeof e.controllerText === 'string' &&
        typeof e.taskPrompt === 'string' &&
        Boolean(e.report) &&
        typeof e.report === 'object' &&
        Array.isArray(e.report.findings)
      );
    });
  } catch {
    return [];
  }
}

export function saveRunHistory(entries: HistoryEntry[]): void {
  try {
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_HISTORY_ENTRIES))
    );
  } catch {
    // Ignore storage quota or private-mode failures gracefully.
  }
}

export function createHistoryEntry(params: {
  presetId?: string;
  presetName?: string;
  format: ConfigFormat;
  controllerFormat: ConfigFormat;
  configText: string;
  controllerText: string;
  taskPrompt: string;
  report: AuditReport;
}): HistoryEntry {
  const { report } = params;
  const counts = computeFindingCounts(report.findings);
  const id = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    timestamp: report.timestamp,
    configName: report.robotName ?? params.presetName ?? 'unnamed_spec',
    presetId: params.presetId,
    verdict: report.status,
    blockCount: counts.block,
    warnCount: counts.warn,
    passCount: counts.pass,
    format: params.format,
    controllerFormat: params.controllerFormat,
    configText: params.configText,
    controllerText: params.controllerText,
    taskPrompt: params.taskPrompt,
    report,
  };
}
