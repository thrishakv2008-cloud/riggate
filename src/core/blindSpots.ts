import type { Finding } from '../shared/types.ts';

export interface BlindSpotNote {
  tag: 'Inertia' | 'E-stop timing' | 'Xacro macros' | 'Sensor calibration';
  note: string;
}

/**
 * Pure, DOM-free mapping from any deterministic finding to the real-world
 * physical or tooling blind spot that static configuration checks cannot prove.
 */
export function getBlindSpotNote(finding: Finding): BlindSpotNote {
  const id = finding.ruleId;

  if (
    id === 'LINK-INERTIAL-MISSING' ||
    id === 'LINK-MASS-INVALID' ||
    id === 'JOINT-EFFORT-CAP' ||
    id === 'JOINT-EFFORT-MISSING' ||
    id === 'TASK-PAYLOAD-EXCEEDS' ||
    id === 'TASK-PAYLOAD-NOCAP' ||
    id === 'TASK-EFFORT-LOW' ||
    id === 'TASK-MOMENT-ARM'
  ) {
    return {
      tag: 'Inertia',
      note: 'Cannot measure real inertia tensors, CG shift, backlash, or dynamic load sway.',
    };
  }

  if (
    id.startsWith('DRIFT-') ||
    id === 'TASK-HAZARD-REVIEW' ||
    id === 'TASK-SPEED-EXCEEDS' ||
    id === 'TASK-RPM-EXCEEDS' ||
    id === 'TASK-SPEED-CONFLICT' ||
    id === 'JOINT-VELOCITY-CAP' ||
    id === 'JOINT-VELOCITY-MISSING' ||
    id === 'UNIT-VELOCITY-HUGE' ||
    id === 'UNIT-ACCEL-HUGE'
  ) {
    return {
      tag: 'E-stop timing',
      note: 'Cannot prove live E-stop latency, brake lag, or coast-down stopping distance.',
    };
  }

  if (
    id.startsWith('URDF-') ||
    id.startsWith('YAML-') ||
    id.startsWith('JSON-') ||
    id.startsWith('LINK-') ||
    id === 'JOINT-PARENT-REF' ||
    id === 'JOINT-CHILD-REF' ||
    id === 'JOINT-SELF-LOOP' ||
    id === 'JOINT-DUPLICATE' ||
    id === 'JOINT-UNIQUE' ||
    id === 'PARSE-VALID'
  ) {
    return {
      tag: 'Xacro macros',
      note: 'Unexpanded Xacro macros and runtime overrides are invisible to static parsing.',
    };
  }

  return {
    tag: 'Sensor calibration',
    note: 'Encoder zero offsets, homing drift, and scale calibration can shift physical stops.',
  };
}
