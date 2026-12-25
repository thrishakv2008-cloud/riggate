import type { DetectedFormat, Finding, SkippedCoverageItem } from './types';

export function buildSkippedCoverage(params: {
  configText: string;
  controllerText: string;
  format: DetectedFormat;
  parseBlocked: boolean;
  linkCount: number;
  findings: Finding[];
}): SkippedCoverageItem[] {
  const items: SkippedCoverageItem[] = [];
  const combined = `${params.configText}\n${params.controllerText}`;

  if (params.parseBlocked) {
    items.push({
      id: 'downstream-checks',
      category: 'Downstream Kinematic Checks',
      status: 'skipped',
      detail:
        'Link/joint uniqueness, TF graph integrity, joint bounds, and cross-file drift checks were skipped because primary parsing failed.',
    });
  }

  // 1. Missing inertia matrices
  const missingInertialCount = params.findings.filter(
    (f) => f.ruleId === 'LINK-INERTIAL-MISSING'
  ).length;
  const hasInertiaTag = /<inertia\b|"inertia"\s*:|\binertia\s*:/i.test(combined);
  if (missingInertialCount > 0) {
    items.push({
      id: 'inertia-matrices',
      category: 'Missing Inertia Matrices',
      status: 'unchecked',
      detail: `${missingInertialCount} link${missingInertialCount === 1 ? '' : 's'} lack <inertial> / inertia matrix definitions; dynamic torque and CG shifts cannot be verified.`,
    });
  } else if (!hasInertiaTag) {
    items.push({
      id: 'inertia-matrices',
      category: 'Inertia Matrices',
      status: 'unchecked',
      detail:
        params.linkCount > 0
          ? 'No explicit inertia tensor entries were detected; static checks cannot verify dynamic load balance.'
          : 'Inertia matrices and CG offsets are outside static config verification.',
    });
  } else {
    items.push({
      id: 'inertia-matrices',
      category: 'Inertia Matrix Accuracy',
      status: 'unchecked',
      detail:
        'Inertia entries exist syntactically, but tensor physical plausibility and CAD alignment were not verified.',
    });
  }

  // 2. Unresolved external meshes
  const meshMatches = combined.match(
    /(?:package:\/\/|file:\/\/)[^\s"'<>]+|[^\s"'<>]+\.(?:stl|dae|obj|glb|gltf)\b/gi
  );
  if (meshMatches && meshMatches.length > 0) {
    const uniqueCount = new Set(meshMatches.map((m) => m.trim())).size;
    items.push({
      id: 'external-meshes',
      category: 'Unresolved External Meshes',
      status: 'skipped',
      detail: `${uniqueCount} external mesh reference${uniqueCount === 1 ? '' : 's'} were not fetched or checked for collision geometry, normals, or scale.`,
    });
  } else {
    items.push({
      id: 'external-meshes',
      category: '3D Mesh & Collision Geometry',
      status: 'unchecked',
      detail:
        'No external mesh assets were fetched; self-collision and workspace clearance are not verified statically.',
    });
  }

  // 3. Xacro macros / templating
  const xacroHits = combined.match(/\bxacro:[A-Za-z0-9_.-]+|\$\(\s*(?:arg|find|eval)\b|\$\{[^}]+\}/g);
  if (xacroHits && xacroHits.length > 0) {
    items.push({
      id: 'xacro-macros',
      category: 'Xacro Macros & Substitutions',
      status: 'skipped',
      detail: `Detected ${xacroHits.length} unexpanded Xacro/template expression${xacroHits.length === 1 ? '' : 's'}; run xacro expansion before relying on static bounds.`,
    });
  } else if (params.format === 'urdf') {
    items.push({
      id: 'xacro-macros',
      category: 'Xacro Macros & Runtime Overrides',
      status: 'unchecked',
      detail:
        'Static XML audit cannot detect upstream Xacro templates or ROS launch-time parameter overrides.',
    });
  }

  // 4. Launch-file & runtime parameter overrides
  items.push({
    id: 'launch-overrides',
    category: 'Launch-File Overrides & Runtime Params',
    status: 'unchecked',
    detail:
      'ROS launch files, parameter remaps, and dynamic reconfigure overrides applied at startup are not parsed statically.',
  });

  // 5. Motor-driver registers
  items.push({
    id: 'motor-registers',
    category: 'Motor-Driver Registers & Firmware Limits',
    status: 'unchecked',
    detail:
      'CAN/EtherCAT drive registers, current/PWM caps, homing modes, and firmware watchdog settings are not visible in robot specs.',
  });

  // 6. Kinematics, dynamics, collisions, tip-over margins
  items.push({
    id: 'dynamics-collision-tipover',
    category: 'Kinematics, Dynamics, Collisions & Tip-Over',
    status: 'unchecked',
    detail:
      'Full inverse kinematics, multi-body dynamics, self/environment collisions, and static/dynamic tip-over margins require simulation or HIL testing.',
  });

  // 7. Thermal & E-stop timing limits
  items.push({
    id: 'thermal-estop',
    category: 'Thermal Derating & E-Stop Timing',
    status: 'unchecked',
    detail:
      'Motor thermal derating, gearbox friction, brake lag, live E-stop latency, and cable snagging cannot be verified from config files.',
  });

  return items;
}
