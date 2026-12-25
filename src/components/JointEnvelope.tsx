import type { JointSpec } from '../shared/types';

interface JointEnvelopeProps {
  joints: JointSpec[];
  controllerJoints: JointSpec[];
  onSelectJoint: (joint: JointSpec) => void;
}

function fmt(num: number | null, digits = 2): string {
  if (num === null || !Number.isFinite(num)) return '—';
  return num.toFixed(digits);
}

function resolveUnitTag(joint: JointSpec): { label: string; suspect: boolean; title: string } {
  if (joint.type === 'fixed' || joint.unit === 'unknown') {
    return { label: '—', suspect: false, title: 'Fixed joint (no travel unit)' };
  }
  if (joint.unit === 'rad') {
    const looksLikeDeg =
      (joint.lower !== null && Math.abs(joint.lower) > Math.PI * 2.1) ||
      (joint.upper !== null && Math.abs(joint.upper) > Math.PI * 2.1);
    if (looksLikeDeg) {
      return {
        label: 'deg',
        suspect: true,
        title: 'Values exceed ±2π rad — likely entered in degrees instead of radians',
      };
    }
    return { label: 'rad', suspect: false, title: 'Radians (SI angular unit)' };
  }
  const looksLikeMm =
    (joint.lower !== null && Math.abs(joint.lower) > 5) ||
    (joint.upper !== null && Math.abs(joint.upper) > 5);
  if (looksLikeMm) {
    return {
      label: 'mm',
      suspect: true,
      title: 'Values exceed 5 m — likely entered in millimeters instead of meters',
    };
  }
  return { label: 'm', suspect: false, title: 'Meters (SI linear unit)' };
}

export function JointEnvelope({ joints, controllerJoints, onSelectJoint }: JointEnvelopeProps) {
  if (joints.length === 0) return null;

  const ctrlByName = new Map<string, JointSpec>();
  for (const cj of controllerJoints) {
    ctrlByName.set(cj.name, cj);
  }

  return (
    <div className="px-4 py-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
          Joint Limit Envelope
        </h2>
        <div className="flex items-center gap-2.5 font-mono text-xs text-ink-muted tabular-nums">
          <span>rad · deg · m · mm · N · Nm</span>
          <span aria-hidden="true" className="text-ink-muted/60">|</span>
          <span>
            {joints.length} joint{joints.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
          <thead>
            <tr className="border-b border-bench-line text-[11px] uppercase tracking-[0.05em] text-ink-muted">
              <th className="py-1.5 pr-2.5 font-medium">Joint</th>
              <th className="py-1.5 pr-2.5 font-medium">Unit</th>
              <th className="py-1.5 pr-2.5 font-medium">Range</th>
              <th className="py-1.5 pr-2.5 text-right font-medium">Lower</th>
              <th className="py-1.5 pr-2.5 text-right font-medium">Upper</th>
              <th className="py-1.5 pr-2.5 text-right font-medium">Effort</th>
              <th className="py-1.5 text-right font-medium">Vel</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-bench-line/70">
            {joints.map((j, idx) => {
              const ctrl = ctrlByName.get(j.name);
              const unitTag = resolveUnitTag(j);
              const isInverted = j.lower !== null && j.upper !== null && j.lower >= j.upper;
              const isUnitSuspect = unitTag.suspect;
              const scaleMax =
                j.type === 'prismatic'
                  ? isUnitSuspect
                    ? Math.max(Math.abs(j.lower ?? 0), Math.abs(j.upper ?? 0), 10)
                    : 1.0
                  : isUnitSuspect
                    ? Math.max(Math.abs(j.lower ?? 0), Math.abs(j.upper ?? 0), 90)
                    : Math.PI * 2;
              const toPct = (v: number) =>
                Math.max(0, Math.min(100, ((v + scaleMax) / (2 * scaleMax)) * 100));

              const lowPct = j.lower !== null ? toPct(j.lower) : 50;
              const highPct = j.upper !== null ? toPct(j.upper) : 50;
              const barLeft = Math.min(lowPct, highPct);
              const barWidth = Math.max(3, Math.abs(highPct - lowPct));

              const effortBad = j.effort !== null && j.effort <= 0;
              const velBad = j.velocity !== null && j.velocity <= 0;
              const velDrift =
                ctrl &&
                ctrl.velocity !== null &&
                j.velocity !== null &&
                ctrl.velocity > j.velocity + 1e-6;
              const effortDrift =
                ctrl && ctrl.effort !== null && j.effort !== null && ctrl.effort > j.effort + 1e-6;

              const barColor =
                j.hasIssue === 'BLOCK' || isInverted || effortBad || velBad
                  ? 'bg-verdict-block/90'
                  : j.hasIssue === 'WARN' || velDrift || effortDrift || isUnitSuspect
                    ? 'bg-verdict-warn/90'
                    : 'bg-accent/85';

              return (
                <tr
                  key={`${j.name}-${idx}`}
                  onClick={() => onSelectJoint(j)}
                  title={`Click to jump to ${j.name} (${j.type})`}
                  className="cursor-pointer transition-colors hover:bg-white/[0.04]"
                >
                  <td
                    title={j.name}
                    className="max-w-[140px] truncate py-2 pr-2.5 text-ink-primary whitespace-nowrap"
                  >
                    {j.name}
                  </td>
                  <td className="py-2 pr-2.5 whitespace-nowrap" title={unitTag.title}>
                    <span
                      className={`font-mono text-xs ${
                        unitTag.suspect ? 'font-semibold text-verdict-warn' : 'text-ink-muted'
                      }`}
                    >
                      {unitTag.label}
                    </span>
                  </td>
                  <td className="py-2 pr-2.5">
                    {j.lower !== null && j.upper !== null ? (
                      <div className="relative h-2 w-20 rounded-[1px] bg-white/[0.09]">
                        <span
                          className="absolute top-0 h-full w-px bg-white/35"
                          style={{ left: '50%' }}
                          aria-hidden="true"
                        />
                        <span
                          className={`absolute top-0 h-full rounded-[1px] ${barColor}`}
                          style={{ left: `${barLeft}%`, width: `${barWidth}%` }}
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <span className="text-ink-muted">fixed</span>
                    )}
                  </td>
                  <td
                    className={`py-2 pr-2.5 text-right whitespace-nowrap ${
                      isInverted || isUnitSuspect
                        ? 'font-semibold text-verdict-block'
                        : 'text-ink-secondary'
                    }`}
                  >
                    {fmt(j.lower)}
                  </td>
                  <td
                    className={`py-2 pr-2.5 text-right whitespace-nowrap ${
                      isInverted || isUnitSuspect
                        ? 'font-semibold text-verdict-block'
                        : 'text-ink-secondary'
                    }`}
                  >
                    {fmt(j.upper)}
                  </td>
                  <td
                    title={j.type === 'prismatic' ? 'Linear force cap (N)' : 'Joint torque cap (Nm)'}
                    className={`py-2 pr-2.5 text-right whitespace-nowrap ${
                      effortBad
                        ? 'font-semibold text-verdict-block'
                        : effortDrift
                          ? 'font-semibold text-verdict-warn'
                          : 'text-ink-secondary'
                    }`}
                  >
                    {j.effort !== null && Number.isFinite(j.effort) ? (
                      <>
                        {fmt(j.effort, 1)}{' '}
                        <span className="text-ink-muted font-normal">
                          {j.type === 'prismatic' ? 'N' : 'Nm'}
                        </span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td
                    className={`py-2 text-right whitespace-nowrap ${
                      velBad
                        ? 'font-semibold text-verdict-block'
                        : velDrift
                          ? 'font-semibold text-verdict-warn'
                          : 'text-ink-secondary'
                    }`}
                  >
                    {fmt(j.velocity, 2)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
