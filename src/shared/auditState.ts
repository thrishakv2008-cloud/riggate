export interface AuditSnapshot {
  primary: string;
  controller: string;
  task: string;
}

export interface StalenessState {
  primaryDirty: boolean;
  controllerDirty: boolean;
  taskDirty: boolean;
  staleSources: string[];
  isStale: boolean;
}

/**
 * Pure cross-file edit tracker comparing current buffer values against
 * the last audited snapshot. Any change marks the prior verdict stale.
 */
export function evaluateStaleness(
  current: AuditSnapshot,
  lastAudited: AuditSnapshot
): StalenessState {
  const primaryDirty = current.primary !== lastAudited.primary;
  const controllerDirty = current.controller !== lastAudited.controller;
  const taskDirty = current.task !== lastAudited.task;

  const staleSources: string[] = [];
  if (primaryDirty) staleSources.push('Robot Spec');
  if (controllerDirty) staleSources.push('Controller');
  if (taskDirty) staleSources.push('Task Note');

  return {
    primaryDirty,
    controllerDirty,
    taskDirty,
    staleSources,
    isStale: staleSources.length > 0,
  };
}
