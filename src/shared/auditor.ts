import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { load as parseYaml } from 'js-yaml';
import { computeFindingCounts } from './counts.ts';
import { buildSkippedCoverage } from './coverage.ts';
import { computeAuditDigests } from './integrity.ts';
import type {
  AuditReport,
  AuditRequestPayload,
  ConfigFormat,
  ConfigSource,
  DetectedFormat,
  EngineerBrief,
  Finding,
  JointSpec,
  Severity,
  TopRiskItem,
} from './types';

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseStrictNumber(raw: unknown): {
  value: number | null;
  invalid: boolean;
  isNonFinite: boolean;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { value: null, invalid: false, isNonFinite: false };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: null, invalid: true, isNonFinite: true };
    return { value: raw, invalid: false, isNonFinite: false };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { value: null, invalid: false, isNonFinite: false };
    if (/^(\.?nan|\+?-?inf(inity)?)$/i.test(trimmed)) {
      return { value: null, invalid: true, isNonFinite: true };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return { value: null, invalid: true, isNonFinite: false };
    }
    return { value: parsed, invalid: false, isNonFinite: false };
  }
  return { value: null, invalid: true, isNonFinite: false };
}

function degToRad(deg: number): string {
  return ((deg * Math.PI) / 180).toFixed(3);
}

export function detectFormat(text: string, hint: ConfigFormat = 'auto'): DetectedFormat {
  if (hint && hint !== 'auto') return hint;
  const trimmed = text.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.startsWith('<')) return 'urdf';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  return 'yaml';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findLine(text: string, needles: string[]): number | null {
  const lines = text.split(/\r?\n/);
  for (const needle of needles) {
    if (!needle) continue;
    const idx = lines.findIndex((line) => line.includes(needle));
    if (idx !== -1) return idx + 1;
  }
  return null;
}

function findJointLine(text: string, jointName: string, occurrence = 0): number | null {
  const lines = text.split(/\r?\n/);
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (
      line.includes(`name="${jointName}"`) ||
      line.includes(`name='${jointName}'`) ||
      new RegExp(`^\\s*${escapeRegExp(jointName)}\\s*:`).test(line) ||
      line.includes(`"${jointName}"`) ||
      line.includes(`name: ${jointName}`)
    ) {
      if (count === occurrence) return i + 1;
      count += 1;
    }
  }
  return findLine(text, [jointName]);
}

function findLimitLineAfter(text: string, startLine: number): number | null {
  const lines = text.split(/\r?\n/);
  for (let i = Math.max(0, startLine - 1); i < Math.min(lines.length, startLine + 8); i += 1) {
    if (lines[i].includes('<limit')) return i + 1;
    if (i > startLine - 1 && lines[i].includes('</joint>')) break;
  }
  return null;
}

function worstSeverity(a: Severity | null, b: Severity): Severity {
  const rank: Record<Severity, number> = { PASS: 0, WARN: 1, BLOCK: 2 };
  if (!a) return b;
  return rank[b] > rank[a] ? b : a;
}

interface ParsedConfigResult {
  robotName: string | null;
  links: Set<string>;
  joints: JointSpec[];
  declaredPayloadKg: number | null;
  maxSpeedMps: number | null;
  findings: Finding[];
}

function createFindingCounter() {
  let idx = 0;
  return (partial: Omit<Finding, 'id'>): Finding => {
    idx += 1;
    return { id: `F-${String(idx).padStart(3, '0')}`, ...partial };
  };
}

interface UnclosedOpeningTag {
  openLine: number;
  closeLine: number;
  tagName: string;
  openSnippet: string;
  nextTagSnippet: string;
  nextLine: number;
}

/**
 * Scan XML text for an opening tag `<tag ...` that never closed with `>` before
 * encountering another `<` (e.g. `<parent ...>` on the next line) or EOF.
 * Skips comments, processing instructions, CDATA sections, and quoted attributes
 * so valid multi-line opening tags are never flagged.
 */
function findUnclosedOpeningTag(text: string): UnclosedOpeningTag | null {
  const lines = text.split(/\r?\n/);
  const n = text.length;
  let i = 0;
  let line = 1;

  const findLastNonEmptyLine = (fromLine: number, toLine: number): number => {
    for (let l = toLine; l >= fromLine; l -= 1) {
      if ((lines[l - 1] ?? '').trim().length > 0) return l;
    }
    return fromLine;
  };

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }

    if (ch !== '<') {
      i += 1;
      continue;
    }

    // Skip XML comments <!-- ... -->
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end === -1) return null;
      for (let k = i; k < end + 3; k += 1) {
        if (text[k] === '\n') line += 1;
      }
      i = end + 3;
      continue;
    }

    // Skip CDATA sections <![CDATA[ ... ]]>
    if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      if (end === -1) return null;
      for (let k = i; k < end + 3; k += 1) {
        if (text[k] === '\n') line += 1;
      }
      i = end + 3;
      continue;
    }

    // Skip processing instructions <? ... ?>
    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end === -1) return null;
      for (let k = i; k < end + 2; k += 1) {
        if (text[k] === '\n') line += 1;
      }
      i = end + 2;
      continue;
    }

    // Skip closing tags </...> and DOCTYPE <!...>
    const next = text[i + 1];
    if (!next || !/[A-Za-z_:]/.test(next)) {
      i += 1;
      continue;
    }

    // Parse opening tag name
    const openLine = line;
    let nameEnd = i + 1;
    while (nameEnd < n && /[A-Za-z0-9_.:-]/.test(text[nameEnd])) {
      nameEnd += 1;
    }
    const tagName = text.slice(i + 1, nameEnd);
    let j = nameEnd;
    let scanLine = line;
    let inQuote: '"' | "'" | null = null;

    while (j < n) {
      const c = text[j];
      if (c === '\n') {
        scanLine += 1;
        j += 1;
        continue;
      }
      if (inQuote) {
        if (c === inQuote) inQuote = null;
        j += 1;
        continue;
      }
      if (c === '"' || c === "'") {
        inQuote = c;
        j += 1;
        continue;
      }
      if (c === '>') {
        // Properly closed opening or self-closing tag
        line = scanLine;
        i = j + 1;
        break;
      }
      if (c === '<') {
        // Hit a nested `<` before this opening tag closed with `>`
        const nextTagMatch = text.slice(j).match(/^<\/?[A-Za-z_:][A-Za-z0-9_.:-]*/);
        const nextTagSnippet = nextTagMatch ? nextTagMatch[0] : '<';
        const closeLine =
          scanLine > openLine ? findLastNonEmptyLine(openLine, scanLine - 1) : openLine;
        const openSnippet = (lines[closeLine - 1] ?? '').trim();
        return {
          openLine,
          closeLine,
          tagName,
          openSnippet,
          nextTagSnippet,
          nextLine: scanLine,
        };
      }
      j += 1;
    }

    if (j >= n && !inQuote) {
      const closeLine = findLastNonEmptyLine(openLine, scanLine);
      return {
        openLine,
        closeLine,
        tagName,
        openSnippet: (lines[closeLine - 1] ?? '').trim(),
        nextTagSnippet: 'end of file',
        nextLine: scanLine,
      };
    }

    if (j >= n) {
      // Unclosed attribute quote reached EOF — let standard parser error handle it
      return null;
    }
  }

  return null;
}

function auditUrdf(
  text: string,
  source: ConfigSource,
  nextFinding: (partial: Omit<Finding, 'id'>) => Finding
): ParsedConfigResult {
  const findings: Finding[] = [];
  const links = new Set<string>();
  const joints: JointSpec[] = [];

  const validation = XMLValidator.validate(text, { allowBooleanAttributes: true });
  if (validation !== true) {
    const err = validation.err;
    const unclosed = findUnclosedOpeningTag(text);
    if (unclosed) {
      const parserLineRef = err.line ? `xml:line:${err.line}` : 'xml:unknown';
      const hitDesc =
        unclosed.nextTagSnippet === 'end of file'
          ? 'end of file'
          : `\`${unclosed.nextTagSnippet}\` on line ${unclosed.nextLine}`;
      const openedNote =
        unclosed.openLine !== unclosed.closeLine
          ? ` (opened on line ${unclosed.openLine})`
          : '';
      findings.push(
        nextFinding({
          ruleId: 'URDF-SYNTAX',
          severity: 'BLOCK',
          source,
          path: `xml:line:${unclosed.closeLine}`,
          line: unclosed.closeLine,
          message: `Unclosed <${unclosed.tagName}> opening tag on line ${unclosed.closeLine}${openedNote}; parser hit ${hitDesc}.`,
          observed: `Missing \`>\` on line ${unclosed.closeLine} (shifted from ${parserLineRef})`,
          expected: `Closing \`>\` on <${unclosed.tagName}> opening tag`,
          fixHint: `Close \`<${unclosed.tagName} ...>\` with \`>\` on line ${unclosed.closeLine}; parser hit ${hitDesc}.`,
          detail: `${parserLineRef} — ${err.msg} · primary line shifted to opening tag L${unclosed.closeLine}`,
          evidence: 'Parse Error',
        })
      );
    } else {
      findings.push(
        nextFinding({
          ruleId: 'URDF-SYNTAX',
          severity: 'BLOCK',
          source,
          path: `xml:line:${err.line}`,
          line: err.line ?? null,
          message: `Malformed XML: ${err.msg}`,
          observed: err.msg,
          expected: 'Well-formed URDF XML document',
          fixHint: 'Check unclosed tags, mismatched quotes, or stray characters at the flagged line.',
          evidence: 'Parse Error',
        })
      );
    }
    return { robotName: null, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    allowBooleanAttributes: true,
  });

  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(text) as Record<string, unknown>;
  } catch (err) {
    findings.push(
      nextFinding({
        ruleId: 'URDF-SYNTAX',
        severity: 'BLOCK',
        source,
        path: 'xml:root',
        line: 1,
        message: err instanceof Error ? err.message : 'Unable to parse URDF XML.',
        observed: 'Parser threw error',
        expected: 'Well-formed URDF XML document',
        fixHint: 'Validate XML tag nesting and attribute quoting.',
        evidence: 'Parse Error',
      })
    );
    return { robotName: null, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
  }

  const robot = doc.robot as Record<string, unknown> | undefined;
  if (!robot || !isPlainObject(robot)) {
    findings.push(
      nextFinding({
        ruleId: 'URDF-ROOT',
        severity: 'BLOCK',
        source,
        path: 'xml:root',
        line: 1,
        message: 'Missing top-level <robot> element.',
        observed: Object.keys(doc)[0] ? `<${Object.keys(doc)[0]}>` : 'none',
        expected: '<robot name="..."> root element',
        fixHint: 'Wrap link and joint definitions inside a <robot name="your_robot"> tag.',
        evidence: 'Rule Failure',
      })
    );
    return { robotName: null, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
  }

  const robotName =
    typeof robot['@_name'] === 'string' && robot['@_name'].trim() ? robot['@_name'].trim() : null;
  if (!robotName) {
    findings.push(
      nextFinding({
        ruleId: 'URDF-ROBOT-NAME',
        severity: 'WARN',
        source,
        path: 'robot.@name',
        line: findLine(text, ['<robot']),
        message: 'Root <robot> element has no name attribute.',
        observed: 'empty',
        expected: 'Non-empty string identifier',
        fixHint: 'Add name="my_robot" to the <robot> tag.',
        evidence: 'Rule Failure',
      })
    );
  }

  const linkNodes = asArray(robot.link as Record<string, unknown> | Record<string, unknown>[]);
  const seenLinks = new Map<string, number>();

  for (const node of linkNodes) {
    if (!isPlainObject(node)) continue;
    const name = typeof node['@_name'] === 'string' ? node['@_name'].trim() : '';
    const line = name
      ? findLine(text, [`<link name="${name}"`, `<link name='${name}'`, name])
      : findLine(text, ['<link']);

    if (!name) {
      findings.push(
        nextFinding({
          ruleId: 'LINK-NAME-MISSING',
          severity: 'BLOCK',
          source,
          path: 'robot.link.@name',
          line,
          message: 'Encountered a <link> without a name attribute.',
          observed: 'missing',
          expected: 'Unique non-empty link name',
          fixHint: 'Assign a unique name="..." attribute to every <link> element.',
          evidence: 'Rule Failure',
        })
      );
      continue;
    }

    const prevCount = seenLinks.get(name) ?? 0;
    seenLinks.set(name, prevCount + 1);
    if (prevCount >= 1) {
      findings.push(
        nextFinding({
          ruleId: 'LINK-DUPLICATE',
          severity: 'BLOCK',
          source,
          path: `robot.link[${name}]`,
          line,
          message: `Duplicate link name "${name}" creates an ambiguous TF frame.`,
          observed: `occurrence #${prevCount + 1}`,
          expected: 'Unique link names',
          fixHint: `Rename duplicate "${name}" link or merge its inertial/geometry tags.`,
          evidence: 'Rule Failure',
        })
      );
    } else {
      links.add(name);
    }

    const inertial = node.inertial as Record<string, unknown> | undefined;
    if (!inertial) {
      findings.push(
        nextFinding({
          ruleId: 'LINK-INERTIAL-MISSING',
          severity: 'WARN',
          source,
          path: `robot.link[${name}].inertial`,
          line,
          message: `Link "${name}" is missing <inertial> properties; physics solvers may default to unstable mass.`,
          observed: 'missing <inertial>',
          expected: '<inertial><mass value="..."/></inertial>',
          fixHint: `Add <inertial><mass value="..."/></inertial> measured or estimated for "${name}".`,
          evidence: 'Rule Failure',
        })
      );
    } else if (isPlainObject(inertial)) {
      const massNode = inertial.mass as Record<string, unknown> | undefined;
      if (massNode && isPlainObject(massNode)) {
        const massCheck = parseStrictNumber(massNode['@_value']);
        if (massCheck.invalid || massCheck.value === null || massCheck.value <= 0) {
          findings.push(
            nextFinding({
              ruleId: 'LINK-MASS-INVALID',
              severity: 'BLOCK',
              source,
              path: `robot.link[${name}].inertial.mass.@value`,
              line: findLine(text, [`<link name="${name}"`, 'mass']),
              message: `Link "${name}" has non-positive or invalid mass.`,
              observed: String(massNode['@_value'] ?? 'missing'),
              expected: 'Finite mass > 0 kg',
              fixHint: `Set mass value on "${name}" to a positive value in kilograms.`,
              evidence: 'Rule Failure',
            })
          );
        }
      }
    }
  }

  const jointNodes = asArray(robot.joint as Record<string, unknown> | Record<string, unknown>[]);
  const seenJoints = new Map<string, number>();
  const childLinks = new Set<string>();
  const parentLinks = new Set<string>();

  for (const node of jointNodes) {
    if (!isPlainObject(node)) continue;
    const name = typeof node['@_name'] === 'string' ? node['@_name'].trim() : '';
    const jointType =
      typeof node['@_type'] === 'string' ? node['@_type'].trim().toLowerCase() : 'unknown';
    const occ = name ? (seenJoints.get(name) ?? 0) : 0;
    const line = name ? findJointLine(text, name, occ) : findLine(text, ['<joint']);

    if (!name) {
      findings.push(
        nextFinding({
          ruleId: 'JOINT-NAME-MISSING',
          severity: 'BLOCK',
          source,
          path: 'robot.joint.@name',
          line,
          message: 'Encountered a <joint> without a name attribute.',
          observed: 'missing',
          expected: 'Unique non-empty joint name',
          fixHint: 'Assign a unique name="..." attribute to every <joint> element.',
          evidence: 'Rule Failure',
        })
      );
      continue;
    }

    seenJoints.set(name, occ + 1);
    let jointIssue: Severity | null = null;
    const recordJointIssue = (sev: Severity) => {
      jointIssue = worstSeverity(jointIssue, sev);
    };

    if (occ >= 1) {
      recordJointIssue('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-DUPLICATE',
          severity: 'BLOCK',
          source,
          path: `robot.joint[${name}]`,
          line,
          message: `Duplicate joint name "${name}" will overwrite controller bindings.`,
          observed: `occurrence #${occ + 1}`,
          expected: 'Unique joint names',
          fixHint: `Rename the duplicate "${name}" joint to a distinct identifier.`,
          evidence: 'Rule Failure',
        })
      );
    }

    const parentNode = node.parent as Record<string, unknown> | undefined;
    const childNode = node.child as Record<string, unknown> | undefined;
    const parentLink =
      isPlainObject(parentNode) && typeof parentNode['@_link'] === 'string'
        ? parentNode['@_link'].trim()
        : '';
    const childLink =
      isPlainObject(childNode) && typeof childNode['@_link'] === 'string'
        ? childNode['@_link'].trim()
        : '';

    if (!parentLink) {
      recordJointIssue('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-PARENT-MISSING',
          severity: 'BLOCK',
          source,
          path: `robot.joint[${name}].parent.@link`,
          line,
          message: `Joint "${name}" is missing a <parent link="..."> reference.`,
          observed: 'missing',
          expected: 'Existing <link> name',
          fixHint: `Add <parent link="base_link" /> inside joint "${name}".`,
          evidence: 'Rule Failure',
        })
      );
    } else {
      parentLinks.add(parentLink);
      if (!links.has(parentLink)) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-PARENT-REF',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].parent.@link`,
            line: findLine(text, [`link="${parentLink}"`, `link='${parentLink}'`]) ?? line,
            message: `Joint "${name}" references unknown parent link "${parentLink}".`,
            observed: parentLink,
            expected: 'Declared <link name="...">',
            fixHint: `Define <link name="${parentLink}"> or fix typo to an existing link.`,
            evidence: 'Rule Failure',
          })
        );
      }
    }

    if (!childLink) {
      recordJointIssue('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-CHILD-MISSING',
          severity: 'BLOCK',
          source,
          path: `robot.joint[${name}].child.@link`,
          line,
          message: `Joint "${name}" is missing a <child link="..."> reference.`,
          observed: 'missing',
          expected: 'Existing <link> name',
          fixHint: `Add <child link="..." /> inside joint "${name}".`,
          evidence: 'Rule Failure',
        })
      );
    } else {
      childLinks.add(childLink);
      if (!links.has(childLink)) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-CHILD-REF',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].child.@link`,
            line: findLine(text, [`link="${childLink}"`, `link='${childLink}'`]) ?? line,
            message: `Joint "${name}" references unknown child link "${childLink}".`,
            observed: childLink,
            expected: 'Declared <link name="...">',
            fixHint: `Define <link name="${childLink}"> or fix typo to an existing link.`,
            evidence: 'Rule Failure',
          })
        );
      }
    }

    if (parentLink && childLink && parentLink === childLink) {
      recordJointIssue('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-SELF-LOOP',
          severity: 'BLOCK',
          source,
          path: `robot.joint[${name}]`,
          line,
          message: `Joint "${name}" forms a kinematic self-loop.`,
          observed: `${parentLink} -> ${childLink}`,
          expected: 'parent link !== child link',
          fixHint: 'Connect distinct parent and child links.',
          evidence: 'Rule Failure',
        })
      );
    }

    const limitNode = node.limit as Record<string, unknown> | undefined;
    const isBounded = jointType === 'revolute' || jointType === 'prismatic';
    const unit: 'rad' | 'm' | 'unknown' =
      jointType === 'revolute' || jointType === 'continuous'
        ? 'rad'
        : jointType === 'prismatic'
          ? 'm'
          : 'unknown';

    let lowerVal: number | null = null;
    let upperVal: number | null = null;
    let effortVal: number | null = null;
    let velocityVal: number | null = null;

    if (isBounded && (!limitNode || !isPlainObject(limitNode))) {
      recordJointIssue('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-LIMIT-MISSING',
          severity: 'BLOCK',
          source,
          path: `robot.joint[${name}].limit`,
          line,
          message: `${jointType} joint "${name}" is missing a <limit> tag.`,
          observed: 'missing <limit>',
          expected: 'lower, upper, effort > 0, velocity > 0',
          fixHint: `Add <limit lower="..." upper="..." effort="..." velocity="..." /> to "${name}".`,
          evidence: 'Rule Failure',
        })
      );
    } else if (limitNode && isPlainObject(limitNode)) {
      if (jointType === 'fixed') {
        recordJointIssue('WARN');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-FIXED-LIMIT',
            severity: 'WARN',
            source,
            path: `robot.joint[${name}].limit`,
            line,
            message: `Fixed joint "${name}" declares a <limit> element; verify it was not meant to be movable.`,
            observed: 'limit on fixed joint',
            expected: 'No <limit> for fixed joints',
            fixHint: `Remove <limit> from "${name}" or change type to revolute/prismatic.`,
            evidence: 'Rule Failure',
          })
        );
      }

      const lParsed = parseStrictNumber(limitNode['@_lower']);
      const uParsed = parseStrictNumber(limitNode['@_upper']);
      const eParsed = parseStrictNumber(limitNode['@_effort']);
      const vParsed = parseStrictNumber(limitNode['@_velocity']);
      const aParsed = parseStrictNumber(limitNode['@_acceleration']);

      lowerVal = lParsed.value;
      upperVal = uParsed.value;
      effortVal = eParsed.value;
      velocityVal = vParsed.value;

      const limitLine = findLimitLineAfter(text, line ?? 1) ?? line;

      if (lParsed.invalid || uParsed.invalid) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-BOUND-NAN',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].limit`,
            line: limitLine,
            message: `Joint "${name}" has non-numeric or NaN/Infinity bounds.`,
            observed: `lower=${String(limitNode['@_lower'])}, upper=${String(limitNode['@_upper'])}`,
            expected: 'Finite real numbers with lower < upper',
            fixHint: 'Replace invalid tokens with numeric bounds in radians (revolute) or meters (prismatic).',
            evidence: 'Rule Failure',
          })
        );
      } else if (isBounded && (lowerVal === null || upperVal === null)) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-BOUND-MISSING',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].limit`,
            line: limitLine,
            message: `${jointType} joint "${name}" must specify both lower and upper bounds.`,
            observed: `lower=${String(lowerVal ?? 'missing')}, upper=${String(upperVal ?? 'missing')}`,
            expected: 'Both lower and upper numeric bounds',
            fixHint: `Provide explicit lower and upper ${unit} values on "${name}".`,
            evidence: 'Rule Failure',
          })
        );
      } else if (isBounded && lowerVal !== null && upperVal !== null && lowerVal >= upperVal) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-BOUND-INVERTED',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].limit`,
            line: limitLine,
            message: `Inverted or equal joint bounds on "${name}".`,
            observed: `lower=${lowerVal} ${unit}, upper=${upperVal} ${unit}`,
            expected: 'lower < upper',
            fixHint:
              lowerVal > upperVal
                ? `Swap bounds to lower="${upperVal}" upper="${lowerVal}".`
                : `Widen the interval so upper exceeds lower (${lowerVal} ${unit}).`,
            evidence: 'Rule Failure',
          })
        );
      }

      if (
        jointType === 'revolute' &&
        ((lowerVal !== null && Math.abs(lowerVal) > Math.PI * 2.1) ||
          (upperVal !== null && Math.abs(upperVal) > Math.PI * 2.1))
      ) {
        recordJointIssue('WARN');
        const suggestedLow = lowerVal !== null ? degToRad(lowerVal) : '?';
        const suggestedHigh = upperVal !== null ? degToRad(upperVal) : '?';
        findings.push(
          nextFinding({
            ruleId: 'UNIT-DEGREE-SUSPECT',
            severity: 'WARN',
            source,
            path: `robot.joint[${name}].limit`,
            line: limitLine,
            message: `Revolute joint "${name}" bounds exceed ±2π rad — possible degrees entered in radian fields.`,
            observed: `[${lowerVal}, ${upperVal}]`,
            expected: 'Within ±6.283 rad (±360°)',
            fixHint: `If entered in degrees, convert to radians (≈ [${suggestedLow}, ${suggestedHigh}] rad).`,
            evidence: 'Rule Failure',
          })
        );
      }

      if (
        jointType === 'prismatic' &&
        ((lowerVal !== null && Math.abs(lowerVal) > 5) ||
          (upperVal !== null && Math.abs(upperVal) > 5))
      ) {
        recordJointIssue('WARN');
        findings.push(
          nextFinding({
            ruleId: 'UNIT-MILLIMETER-SUSPECT',
            severity: 'WARN',
            source,
            path: `robot.joint[${name}].limit`,
            line: limitLine,
            message: `Prismatic joint "${name}" travel exceeds 5 m — verify meters vs millimeters.`,
            observed: `[${lowerVal}, ${upperVal}]`,
            expected: 'Meters (typically ≤ 5 m on bench rigs)',
            fixHint: 'Convert millimeter values to meters by dividing by 1000.',
            evidence: 'Rule Failure',
          })
        );
      }

      if (eParsed.invalid || (isBounded && (effortVal === null || effortVal <= 0))) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-EFFORT-CAP',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].limit.@effort`,
            line: limitLine,
            message: `Joint "${name}" has missing, invalid, or non-positive effort cap.`,
            observed: String(limitNode['@_effort'] ?? 'missing'),
            expected: 'Finite effort > 0 (N·m or N)',
            fixHint: 'Enter rated continuous/peak effort from the actuator datasheet.',
            evidence: 'Rule Failure',
          })
        );
      }

      if (vParsed.invalid || (isBounded && (velocityVal === null || velocityVal <= 0))) {
        recordJointIssue('BLOCK');
        findings.push(
          nextFinding({
            ruleId: 'JOINT-VELOCITY-CAP',
            severity: 'BLOCK',
            source,
            path: `robot.joint[${name}].limit.@velocity`,
            line: limitLine,
            message: `Joint "${name}" has missing, invalid, or non-positive velocity cap.`,
            observed: String(limitNode['@_velocity'] ?? 'missing'),
            expected: `Finite velocity > 0 (${unit === 'm' ? 'm/s' : 'rad/s'})`,
            fixHint: 'Set positive maximum speed matching your actuator and controller limits.',
            evidence: 'Rule Failure',
          })
        );
      } else if (velocityVal !== null && velocityVal > (jointType === 'prismatic' ? 10 : 25)) {
        recordJointIssue('WARN');
        const cap = jointType === 'prismatic' ? 10 : 25;
        const speedUnit = jointType === 'prismatic' ? 'm/s' : 'rad/s';
        findings.push(
          nextFinding({
            ruleId: 'UNIT-VELOCITY-HUGE',
            severity: 'WARN',
            source,
            path: `robot.joint[${name}].limit.@velocity`,
            line: limitLine,
            message: `Velocity limit on "${name}" is unusually large; check deg/s or RPM vs ${speedUnit}.`,
            observed: `${velocityVal}`,
            expected: `≤ ${cap} ${speedUnit}`,
            fixHint: `Verify unit scale (${speedUnit}); divide deg/s by 57.296.`,
            evidence: 'Rule Failure',
          })
        );
      }

      if (aParsed.value !== null && aParsed.value > (jointType === 'prismatic' ? 20 : 50)) {
        recordJointIssue('WARN');
        const accelUnit = jointType === 'prismatic' ? 'm/s²' : 'rad/s²';
        findings.push(
          nextFinding({
            ruleId: 'UNIT-ACCEL-HUGE',
            severity: 'WARN',
            source,
            path: `robot.joint[${name}].limit.@acceleration`,
            line: limitLine,
            message: `Acceleration limit on "${name}" is suspiciously huge.`,
            observed: `${aParsed.value}`,
            expected: `≤ ${jointType === 'prismatic' ? 20 : 50} ${accelUnit}`,
            fixHint: `Verify acceleration units are ${accelUnit} and match actuator inertia limits.`,
            evidence: 'Rule Failure',
          })
        );
      }
    }

    joints.push({
      name,
      type: jointType,
      source: source === 'controller' ? 'controller' : 'primary',
      parent: parentLink || undefined,
      child: childLink || undefined,
      lower: lowerVal,
      upper: upperVal,
      effort: effortVal,
      velocity: velocityVal,
      unit,
      line,
      hasIssue: jointIssue,
    });
  }

  // Kinematic tree checks
  if (links.size > 0 && jointNodes.length > 0) {
    const roots = Array.from(links).filter((l) => !childLinks.has(l));
    if (roots.length === 0) {
      findings.push(
        nextFinding({
          ruleId: 'TREE-CYCLE',
          severity: 'BLOCK',
          source,
          path: 'robot',
          line: 1,
          message: 'Kinematic graph has no root link (cycle detected).',
          observed: '0 root links',
          expected: 'Exactly 1 root link',
          fixHint: 'Break the parent/child cycle so one base link has no parent joint.',
          evidence: 'Rule Failure',
        })
      );
    } else if (roots.length > 1) {
      findings.push(
        nextFinding({
          ruleId: 'TREE-MULTIPLE-ROOTS',
          severity: 'WARN',
          source,
          path: 'robot',
          line: 1,
          message: 'Multiple unattached root links detected.',
          observed: roots.join(', '),
          expected: '1 single root link',
          fixHint: 'Connect extra root links with a joint or remove unused links.',
          evidence: 'Rule Failure',
        })
      );
    } else {
      const disconnected = Array.from(links).filter(
        (l) => l !== roots[0] && !parentLinks.has(l) && !childLinks.has(l)
      );
      if (disconnected.length > 0) {
        findings.push(
          nextFinding({
            ruleId: 'TREE-DISCONNECTED',
            severity: 'WARN',
            source,
            path: 'robot',
            line: 1,
            message: 'Orphaned links not attached to any joint.',
            observed: disconnected.join(', '),
            expected: 'All links referenced in kinematic tree',
            fixHint: 'Attach each listed link with a joint or remove it.',
            evidence: 'Rule Failure',
          })
        );
      }
    }
  }

  return { robotName, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
}

function scanForBadValuesAndUnits(
  obj: unknown,
  path: string,
  text: string,
  source: ConfigSource,
  findings: Finding[],
  nextFinding: (partial: Omit<Finding, 'id'>) => Finding
) {
  if (typeof obj === 'number' && !Number.isFinite(obj)) {
    const key = path.split('.').pop() ?? '';
    findings.push(
      nextFinding({
        ruleId: 'VAL-NONFINITE',
        severity: 'BLOCK',
        source,
        path,
        line: findLine(text, [`${key}:`, `"${key}"`, '.nan', 'NaN', 'Infinity', 'inf']),
        message: `Non-finite numeric value at "${path}".`,
        observed: String(obj),
        expected: 'Finite real number',
        fixHint: `Replace ${String(obj)} at "${key}" with a finite measured value.`,
        evidence: 'Rule Failure',
      })
    );
    return;
  }

  if (typeof obj === 'string' && /^(\.?nan|\+?-?inf(inity)?|null)$/i.test(obj.trim())) {
    const key = path.split('.').pop() ?? '';
    findings.push(
      nextFinding({
        ruleId: 'VAL-NONFINITE',
        severity: 'BLOCK',
        source,
        path,
        line: findLine(text, [`${key}:`, `"${key}"`, obj.trim()]),
        message: `Invalid numeric/null literal string at "${path}".`,
        observed: `"${obj.trim()}"`,
        expected: 'Concrete valid value',
        fixHint: `Replace "${obj.trim()}" at "${key}" with a valid number or explicit setting.`,
        evidence: 'Rule Failure',
      })
    );
    return;
  }

  if (obj === null) {
    const key = path.split('.').pop() ?? '';
    findings.push(
      nextFinding({
        ruleId: 'VAL-NULL',
        severity: 'WARN',
        source,
        path,
        line: findLine(text, [`${key}:`, `"${key}"`]),
        message: `Null / unset parameter at "${path}".`,
        observed: 'null',
        expected: 'Explicit non-null value',
        fixHint: `Set a concrete value for "${key}" before running simulation or hardware.`,
        evidence: 'Rule Failure',
      })
    );
    return;
  }

  if (Array.isArray(obj)) {
    obj.forEach((item, idx) =>
      scanForBadValuesAndUnits(item, `${path}[${idx}]`, text, source, findings, nextFinding)
    );
    return;
  }

  if (isPlainObject(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      const nextPath = path ? `${path}.${k}` : k;
      const lowerKey = k.toLowerCase();

      // Flag explicit non-SI unit declarations
      if (
        (lowerKey.includes('unit') || lowerKey === 'angles') &&
        typeof v === 'string' &&
        /^(deg|degree|degrees|mm|millimeter|millimeters|cm|inch|inches|rpm)$/i.test(v.trim())
      ) {
        findings.push(
          nextFinding({
            ruleId: 'UNIT-NON-SI',
            severity: 'WARN',
            source,
            path: nextPath,
            line: findLine(text, [`${k}:`, `"${k}"`]),
            message: `Non-SI unit "${v.trim()}" declared at "${nextPath}".`,
            observed: v.trim(),
            expected: 'SI units (rad, rad/s, m, m/s, N·m)',
            fixHint: 'Convert angle/length parameters to radians/meters or confirm downstream conversion.',
            evidence: 'Rule Failure',
          })
        );
      }

      // Flag suspiciously huge top-level acceleration limits
      if (/(accel|acceleration)/i.test(lowerKey) && (typeof v === 'number' || typeof v === 'string')) {
        const accel = parseStrictNumber(v);
        if (accel.value !== null && accel.value <= 0) {
          findings.push(
            nextFinding({
              ruleId: 'ACCEL-NONPOSITIVE',
              severity: 'BLOCK',
              source,
              path: nextPath,
              line: findLine(text, [`${k}:`, `"${k}"`]),
              message: `Non-positive acceleration limit at "${nextPath}".`,
              observed: String(accel.value),
              expected: '> 0 (rad/s² or m/s²)',
              fixHint: `Set "${k}" to a positive acceleration limit matching actuator capability.`,
              evidence: 'Rule Failure',
            })
          );
        } else if (accel.value !== null && accel.value > 50) {
          findings.push(
            nextFinding({
              ruleId: 'UNIT-ACCEL-HUGE',
              severity: 'WARN',
              source,
              path: nextPath,
              line: findLine(text, [`${k}:`, `"${k}"`]),
              message: `Acceleration limit at "${nextPath}" is suspiciously huge.`,
              observed: String(accel.value),
              expected: '≤ 50 rad/s² (or ≤ 20 m/s²)',
              fixHint: 'Verify deg/s² or mm/s² was not entered in SI rad/s² or m/s² field.',
              evidence: 'Rule Failure',
            })
          );
        }
      }

      scanForBadValuesAndUnits(v, nextPath, text, source, findings, nextFinding);
    }
  }
}

function extractJointArray(
  root: Record<string, unknown>
): Array<{ name: string; data: Record<string, unknown>; path: string }> {
  const candidates: Array<{ raw: unknown; path: string }> = [
    { raw: root.joints, path: 'joints' },
    { raw: isPlainObject(root.controller) ? root.controller.joints : undefined, path: 'controller.joints' },
    { raw: isPlainObject(root.robot) ? root.robot.joints : undefined, path: 'robot.joints' },
    { raw: isPlainObject(root.limits) ? root.limits.joints : undefined, path: 'limits.joints' },
    { raw: root.actuators, path: 'actuators' },
  ];

  const out: Array<{ name: string; data: Record<string, unknown>; path: string }> = [];

  for (const c of candidates) {
    if (!c.raw) continue;
    if (Array.isArray(c.raw)) {
      c.raw.forEach((entry, idx) => {
        if (!isPlainObject(entry)) return;
        const name =
          typeof entry.name === 'string' && entry.name.trim()
            ? entry.name.trim()
            : `joint_${idx}`;
        out.push({ name, data: entry, path: `${c.path}[${name}]` });
      });
    } else if (isPlainObject(c.raw)) {
      for (const [key, val] of Object.entries(c.raw)) {
        if (isPlainObject(val)) {
          out.push({ name: key, data: val, path: `${c.path}.${key}` });
        }
      }
    }
  }
  return out;
}

interface StructuredSyntaxIssue {
  line: number;
  message: string;
  observed: string;
  expected: string;
  fixHint: string;
}

/**
 * Lightweight structural scanner for JSON/YAML syntax failures.
 * Identifies tab indentation, unclosed quotes/brackets/braces, and non-standard
 * JSON NaN/Infinity tokens so primary attribution points to the opening line.
 */
function findStructuredStructuralIssue(
  text: string,
  format: 'yaml' | 'json'
): StructuredSyntaxIssue | null {
  const lines = text.split(/\r?\n/);

  if (format === 'yaml') {
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      if (/^ *\t/.test(ln)) {
        return {
          line: i + 1,
          message: `Tab character used for YAML indentation on line ${i + 1}.`,
          observed: 'Leading tab character (\\t)',
          expected: 'Spaces only for YAML indentation',
          fixHint: `Replace leading tab(s) on line ${i + 1} with spaces (typically 2 spaces per level).`,
        };
      }
    }
  }

  if (format === 'json') {
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      const badToken = ln.match(/:\s*(-?Infinity|NaN)\b/);
      if (badToken) {
        return {
          line: i + 1,
          message: `Non-standard JSON token \`${badToken[1]}\` on line ${i + 1}.`,
          observed: badToken[1],
          expected: 'Finite JSON number or null',
          fixHint: `Replace \`${badToken[1]}\` on line ${i + 1} with a valid finite numeric limit.`,
        };
      }
    }
  }

  // Track unclosed delimiters / quotes across lines (ignoring YAML comments)
  const stack: Array<{ ch: '{' | '['; line: number }> = [];
  let inQuote: '"' | "'" | null = null;
  let quoteOpenLine = 1;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    for (let j = 0; j < ln.length; j += 1) {
      const c = ln[j];
      if (inQuote) {
        if (c === '\\') {
          j += 1;
          continue;
        }
        if (c === inQuote) inQuote = null;
        continue;
      }
      if (format === 'yaml' && c === '#') break;
      if (c === '"' || (format === 'yaml' && c === "'")) {
        inQuote = c;
        quoteOpenLine = i + 1;
        continue;
      }
      if (c === '{' || c === '[') {
        stack.push({ ch: c, line: i + 1 });
      } else if (c === '}' || c === ']') {
        const expectedOpen = c === '}' ? '{' : '[';
        if (stack.length > 0 && stack[stack.length - 1].ch === expectedOpen) {
          stack.pop();
        } else {
          return {
            line: i + 1,
            message: `Unexpected closing \`${c}\` on line ${i + 1} without matching \`${expectedOpen}\`.`,
            observed: `Stray \`${c}\` on line ${i + 1}`,
            expected: `Balanced \`${expectedOpen} ... ${c}\``,
            fixHint: `Remove the extra \`${c}\` on line ${i + 1} or add its opening \`${expectedOpen}\`.`,
          };
        }
      }
    }
    // In JSON, single-line strings cannot span unescaped newlines
    if (format === 'json' && inQuote) {
      return {
        line: quoteOpenLine,
        message: `Unclosed string quote opened on line ${quoteOpenLine}.`,
        observed: `Missing closing \`${inQuote}\` on line ${quoteOpenLine}`,
        expected: 'Quoted JSON string terminated on same line',
        fixHint: `Close the string on line ${quoteOpenLine} with \`${inQuote}\`.`,
      };
    }
  }

  if (inQuote) {
    return {
      line: quoteOpenLine,
      message: `Unclosed string quote opened on line ${quoteOpenLine}.`,
      observed: `Missing closing \`${inQuote}\``,
      expected: 'Balanced string quotes',
      fixHint: `Add the missing closing \`${inQuote}\` for the string opened on line ${quoteOpenLine}.`,
    };
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    const closeCh = unclosed.ch === '{' ? '}' : ']';
    return {
      line: unclosed.line,
      message: `Unclosed \`${unclosed.ch}\` opened on line ${unclosed.line} (missing matching \`${closeCh}\`).`,
      observed: `Missing \`${closeCh}\` for line ${unclosed.line}`,
      expected: `Balanced \`${unclosed.ch} ... ${closeCh}\``,
      fixHint: `Add the missing \`${closeCh}\` matching \`${unclosed.ch}\` opened on line ${unclosed.line}.`,
    };
  }

  return null;
}

function auditStructured(
  text: string,
  format: 'yaml' | 'json',
  source: ConfigSource,
  nextFinding: (partial: Omit<Finding, 'id'>) => Finding
): ParsedConfigResult {
  const findings: Finding[] = [];
  const links = new Set<string>();
  const joints: JointSpec[] = [];

  let parsed: unknown;
  try {
    parsed = format === 'json' ? JSON.parse(text) : parseYaml(text);
  } catch (err) {
    const lineMatch = err instanceof Error ? err.message.match(/line\s+(\d+)/i) : null;
    const errLine = lineMatch
      ? Number(lineMatch[1])
      : (err as { mark?: { line?: number } })?.mark?.line !== undefined
        ? (err as { mark: { line: number } }).mark.line + 1
        : 1;
    const msg =
      err instanceof Error ? err.message.split('\n')[0] : `Invalid ${format.toUpperCase()} syntax.`;
    const structural = findStructuredStructuralIssue(text, format);
    if (structural) {
      const parserRef = `${format}:line:${errLine}`;
      const shifted =
        structural.line !== errLine
          ? ` · primary line shifted to opening/offending L${structural.line}`
          : '';
      findings.push(
        nextFinding({
          ruleId: `${format.toUpperCase()}-SYNTAX`,
          severity: 'BLOCK',
          source,
          path: `${format}:line:${structural.line}`,
          line: structural.line,
          message: structural.message,
          observed: structural.observed,
          expected: structural.expected,
          fixHint: structural.fixHint,
          detail: `${parserRef} — ${msg}${shifted}`,
          evidence: 'Parse Error',
        })
      );
    } else {
      findings.push(
        nextFinding({
          ruleId: `${format.toUpperCase()}-SYNTAX`,
          severity: 'BLOCK',
          source,
          path: `${format}:line:${errLine}`,
          line: errLine,
          message: msg,
          observed: msg,
          expected: `Valid ${format.toUpperCase()} document`,
          fixHint:
            format === 'json'
              ? 'Check trailing commas, quotes, and brace balance.'
              : 'Check indentation (spaces, not tabs) and colon spacing.',
          evidence: 'Parse Error',
        })
      );
    }
    return { robotName: null, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
  }

  if (!isPlainObject(parsed)) {
    findings.push(
      nextFinding({
        ruleId: `${format.toUpperCase()}-ROOT`,
        severity: 'BLOCK',
        source,
        path: format,
        line: 1,
        message: `Expected top-level mapping/object in ${format.toUpperCase()} configuration.`,
        observed: Array.isArray(parsed) ? 'array' : typeof parsed,
        expected: 'object / mapping',
        fixHint: 'Wrap top-level config fields inside a key-value object.',
        evidence: 'Parse Error',
      })
    );
    return { robotName: null, links, joints, declaredPayloadKg: null, maxSpeedMps: null, findings };
  }

  scanForBadValuesAndUnits(parsed, '', text, source, findings, nextFinding);

  const robotName =
    typeof parsed.robot === 'string'
      ? parsed.robot
      : typeof parsed.name === 'string'
        ? parsed.name
        : typeof parsed.robot_name === 'string'
          ? parsed.robot_name
          : null;

  const payloadParsed = parseStrictNumber(
    parsed.payload_kg ??
      parsed.max_payload_kg ??
      (isPlainObject(parsed.safety) ? parsed.safety.max_payload_kg : undefined)
  );
  const declaredPayloadKg = payloadParsed.value;

  const speedParsed = parseStrictNumber(
    parsed.max_tcp_speed_mps ??
      parsed.max_speed_mps ??
      (isPlainObject(parsed.safety) ? parsed.safety.max_tcp_speed_mps : undefined)
  );
  const maxSpeedMps = speedParsed.value;

  if (Array.isArray(parsed.links)) {
    const seen = new Set<string>();
    parsed.links.forEach((item) => {
      const linkName =
        typeof item === 'string'
          ? item.trim()
          : isPlainObject(item) && typeof item.name === 'string'
            ? item.name.trim()
            : '';
      if (!linkName) return;
      if (seen.has(linkName)) {
        findings.push(
          nextFinding({
            ruleId: 'LINK-DUPLICATE',
            severity: 'BLOCK',
            source,
            path: `links[${linkName}]`,
            line: findLine(text, [linkName]),
            message: `Duplicate link name "${linkName}".`,
            observed: linkName,
            expected: 'Unique link names',
            fixHint: `Remove or rename the duplicate "${linkName}" entry.`,
            evidence: 'Rule Failure',
          })
        );
      } else {
        seen.add(linkName);
        links.add(linkName);
      }
    });
  }

  const jointEntries = extractJointArray(parsed);
  const seenJoints = new Map<string, number>();

  for (const entry of jointEntries) {
    const { name, data, path } = entry;
    const occ = seenJoints.get(name) ?? 0;
    seenJoints.set(name, occ + 1);
    const line = findJointLine(text, name, occ);
    const jType = typeof data.type === 'string' ? data.type.toLowerCase() : 'revolute';
    const isBounded = jType === 'revolute' || jType === 'prismatic';
    const unit: 'rad' | 'm' | 'unknown' =
      jType === 'prismatic' ? 'm' : jType === 'revolute' ? 'rad' : 'unknown';

    let jointIssue: Severity | null = null;
    const mark = (s: Severity) => {
      jointIssue = worstSeverity(jointIssue, s);
    };

    if (occ >= 1) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-DUPLICATE',
          severity: 'BLOCK',
          source,
          path,
          line,
          message: `Duplicate joint entry "${name}".`,
          observed: `occurrence #${occ + 1}`,
          expected: 'Unique joint names',
          fixHint: `Rename the duplicate "${name}" joint entry.`,
          evidence: 'Rule Failure',
        })
      );
    }

    const parent = typeof data.parent === 'string' ? data.parent.trim() : undefined;
    const child = typeof data.child === 'string' ? data.child.trim() : undefined;

    if (links.size > 0 && parent && !links.has(parent)) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-PARENT-REF',
          severity: 'BLOCK',
          source,
          path: `${path}.parent`,
          line,
          message: `Joint "${name}" references unknown parent link "${parent}".`,
          observed: parent,
          expected: 'Link listed in links[]',
          fixHint: `Add "${parent}" to links[] or fix the typo.`,
          evidence: 'Rule Failure',
        })
      );
    }

    if (links.size > 0 && child && !links.has(child)) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-CHILD-REF',
          severity: 'BLOCK',
          source,
          path: `${path}.child`,
          line,
          message: `Joint "${name}" references unknown child link "${child}".`,
          observed: child,
          expected: 'Link listed in links[]',
          fixHint: `Add "${child}" to links[] or fix the typo.`,
          evidence: 'Rule Failure',
        })
      );
    }

    if (parent && child && parent === child) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-SELF-LOOP',
          severity: 'BLOCK',
          source,
          path,
          line,
          message: `Joint "${name}" connects "${parent}" to itself.`,
          observed: `${parent} -> ${child}`,
          expected: 'parent !== child',
          fixHint: 'Reference two distinct links.',
          evidence: 'Rule Failure',
        })
      );
    }

    const lParsed = parseStrictNumber(data.lower ?? data.min ?? data.min_pos);
    const uParsed = parseStrictNumber(data.upper ?? data.max ?? data.max_pos);
    const eParsed = parseStrictNumber(
      data.effort ?? data.max_effort ?? data.torque ?? data.max_force
    );
    const vParsed = parseStrictNumber(data.velocity ?? data.max_velocity ?? data.speed);

    if (lParsed.value !== null && uParsed.value !== null && lParsed.value >= uParsed.value) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-BOUND-INVERTED',
          severity: 'BLOCK',
          source,
          path,
          line,
          message: `Inverted or equal bounds on "${name}".`,
          observed: `lower=${lParsed.value} ${unit}, upper=${uParsed.value} ${unit}`,
          expected: 'lower < upper',
          fixHint:
            lParsed.value > uParsed.value
              ? `Swap bounds so lower=${uParsed.value}, upper=${lParsed.value}.`
              : `Ensure upper strictly exceeds lower (${lParsed.value}).`,
          evidence: 'Rule Failure',
        })
      );
    }

    if (
      jType === 'revolute' &&
      ((lParsed.value !== null && Math.abs(lParsed.value) > Math.PI * 2.1) ||
        (uParsed.value !== null && Math.abs(uParsed.value) > Math.PI * 2.1))
    ) {
      mark('WARN');
      findings.push(
        nextFinding({
          ruleId: 'UNIT-DEGREE-SUSPECT',
          severity: 'WARN',
          source,
          path,
          line,
          message: `Joint "${name}" bounds exceed ±2π rad — verify radians vs. degrees.`,
          observed: `[${lParsed.value}, ${uParsed.value}]`,
          expected: 'Within ±6.283 rad',
          fixHint: `If degrees, convert ≈ [${lParsed.value !== null ? degToRad(lParsed.value) : '?'}, ${uParsed.value !== null ? degToRad(uParsed.value) : '?'}] rad.`,
          evidence: 'Rule Failure',
        })
      );
    }

    if (
      jType === 'prismatic' &&
      ((lParsed.value !== null && Math.abs(lParsed.value) > 5) ||
        (uParsed.value !== null && Math.abs(uParsed.value) > 5))
    ) {
      mark('WARN');
      findings.push(
        nextFinding({
          ruleId: 'UNIT-MILLIMETER-SUSPECT',
          severity: 'WARN',
          source,
          path,
          line,
          message: `Prismatic joint "${name}" travel exceeds 5 m — verify meters vs. millimeters.`,
          observed: `[${lParsed.value}, ${uParsed.value}]`,
          expected: '≤ 5 m',
          fixHint: 'Divide millimeter travel values by 1000.',
          evidence: 'Rule Failure',
        })
      );
    }

    if (source === 'primary' && isBounded && eParsed.value === null && !eParsed.invalid) {
      mark('WARN');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-EFFORT-MISSING',
          severity: 'WARN',
          source,
          path: `${path}.effort`,
          line,
          message: `Joint "${name}" omits an effort/torque cap.`,
          observed: 'missing',
          expected: 'Positive effort > 0',
          fixHint: 'Add an explicit effort cap from the actuator datasheet.',
          evidence: 'Rule Failure',
        })
      );
    } else if (eParsed.value !== null && eParsed.value <= 0) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-EFFORT-CAP',
          severity: 'BLOCK',
          source,
          path: `${path}.effort`,
          line,
          message: `Joint "${name}" effort limit must be positive.`,
          observed: `${eParsed.value}`,
          expected: '> 0 (N·m or N)',
          fixHint: 'Set effort to a positive rated actuator torque/force.',
          evidence: 'Rule Failure',
        })
      );
    }

    if (source === 'primary' && isBounded && vParsed.value === null && !vParsed.invalid) {
      mark('WARN');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-VELOCITY-MISSING',
          severity: 'WARN',
          source,
          path: `${path}.velocity`,
          line,
          message: `Joint "${name}" omits a velocity cap.`,
          observed: 'missing',
          expected: `Positive velocity > 0 (${unit === 'm' ? 'm/s' : 'rad/s'})`,
          fixHint: 'Add an explicit velocity cap before energizing.',
          evidence: 'Rule Failure',
        })
      );
    } else if (vParsed.value !== null && vParsed.value <= 0) {
      mark('BLOCK');
      findings.push(
        nextFinding({
          ruleId: 'JOINT-VELOCITY-CAP',
          severity: 'BLOCK',
          source,
          path: `${path}.velocity`,
          line,
          message: `Joint "${name}" velocity limit must be positive.`,
          observed: `${vParsed.value}`,
          expected: `> 0 (${unit === 'm' ? 'm/s' : 'rad/s'})`,
          fixHint: 'Replace zero/negative velocity with a positive operating speed limit.',
          evidence: 'Rule Failure',
        })
      );
    } else if (vParsed.value !== null && vParsed.value > (jType === 'prismatic' ? 10 : 25)) {
      mark('WARN');
      const speedUnit = jType === 'prismatic' ? 'm/s' : 'rad/s';
      findings.push(
        nextFinding({
          ruleId: 'UNIT-VELOCITY-HUGE',
          severity: 'WARN',
          source,
          path: `${path}.velocity`,
          line,
          message: `Velocity limit on "${name}" is unusually high for ${speedUnit}.`,
          observed: `${vParsed.value}`,
          expected: `≤ ${jType === 'prismatic' ? 10 : 25} ${speedUnit}`,
          fixHint: `Verify deg/s or RPM was not entered in a ${speedUnit} field.`,
          evidence: 'Rule Failure',
        })
      );
    }

    joints.push({
      name,
      type: jType,
      source: source === 'controller' ? 'controller' : 'primary',
      parent,
      child,
      lower: lParsed.value,
      upper: uParsed.value,
      effort: eParsed.value,
      velocity: vParsed.value,
      unit,
      line,
      hasIssue: jointIssue,
    });
  }

  return { robotName, links, joints, declaredPayloadKg, maxSpeedMps, findings };
}

function runCrossFileChecks(
  primary: ParsedConfigResult,
  controller: ParsedConfigResult,
  nextFinding: (partial: Omit<Finding, 'id'>) => Finding
): Finding[] {
  const findings: Finding[] = [];
  if (primary.joints.length === 0 || controller.joints.length === 0) return findings;

  const primaryByName = new Map<string, JointSpec>();
  for (const j of primary.joints) {
    if (!primaryByName.has(j.name)) primaryByName.set(j.name, j);
  }

  for (const cj of controller.joints) {
    const pj = primaryByName.get(cj.name);
    if (!pj) {
      cj.hasIssue = worstSeverity(cj.hasIssue, 'WARN');
      findings.push(
        nextFinding({
          ruleId: 'DRIFT-UNKNOWN-JOINT',
          severity: 'WARN',
          source: 'controller',
          path: `controller.joints.${cj.name}`,
          line: cj.line,
          message: `Controller references joint "${cj.name}" absent from the primary robot spec.`,
          observed: cj.name,
          expected: 'Matching joint name in primary spec',
          fixHint: `Remove unused "${cj.name}" entry or add it to the primary robot description.`,
          evidence: 'Cross-File Drift',
        })
      );
      continue;
    }

    if (cj.velocity !== null && pj.velocity !== null && cj.velocity > pj.velocity + 1e-6) {
      cj.hasIssue = worstSeverity(cj.hasIssue, 'WARN');
      findings.push(
        nextFinding({
          ruleId: 'DRIFT-VELOCITY-EXCEEDS',
          severity: 'WARN',
          source: 'controller',
          path: `controller.joints.${cj.name}.velocity`,
          line: cj.line,
          message: `Controller velocity exceeds robot spec cap on "${cj.name}".`,
          observed: `controller=${cj.velocity}`,
          expected: `≤ spec=${pj.velocity}`,
          fixHint: `Lower controller velocity for "${cj.name}" to ≤ ${pj.velocity}.`,
          evidence: 'Cross-File Drift',
        })
      );
    }

    if (cj.effort !== null && pj.effort !== null && cj.effort > pj.effort + 1e-6) {
      cj.hasIssue = worstSeverity(cj.hasIssue, 'WARN');
      findings.push(
        nextFinding({
          ruleId: 'DRIFT-EFFORT-EXCEEDS',
          severity: 'WARN',
          source: 'controller',
          path: `controller.joints.${cj.name}.effort`,
          line: cj.line,
          message: `Controller effort exceeds robot spec cap on "${cj.name}".`,
          observed: `controller=${cj.effort}`,
          expected: `≤ spec=${pj.effort}`,
          fixHint: `Lower controller effort for "${cj.name}" to ≤ ${pj.effort}.`,
          evidence: 'Cross-File Drift',
        })
      );
    }

    if (cj.lower !== null && pj.lower !== null && cj.lower < pj.lower - 1e-6) {
      cj.hasIssue = worstSeverity(cj.hasIssue, 'WARN');
      findings.push(
        nextFinding({
          ruleId: 'DRIFT-LOWER-OUTSIDE',
          severity: 'WARN',
          source: 'controller',
          path: `controller.joints.${cj.name}.lower`,
          line: cj.line,
          message: `Controller lower bound goes below robot spec bound on "${cj.name}".`,
          observed: `controller=${cj.lower}`,
          expected: `≥ spec=${pj.lower}`,
          fixHint: `Clamp controller lower bound to ≥ ${pj.lower}.`,
          evidence: 'Cross-File Drift',
        })
      );
    }

    if (cj.upper !== null && pj.upper !== null && cj.upper > pj.upper + 1e-6) {
      cj.hasIssue = worstSeverity(cj.hasIssue, 'WARN');
      findings.push(
        nextFinding({
          ruleId: 'DRIFT-UPPER-OUTSIDE',
          severity: 'WARN',
          source: 'controller',
          path: `controller.joints.${cj.name}.upper`,
          line: cj.line,
          message: `Controller upper bound exceeds robot spec bound on "${cj.name}".`,
          observed: `controller=${cj.upper}`,
          expected: `≤ spec=${pj.upper}`,
          fixHint: `Clamp controller upper bound to ≤ ${pj.upper}.`,
          evidence: 'Cross-File Drift',
        })
      );
    }
  }

  return findings;
}

function runTaskCrossChecks(
  taskPrompt: string,
  primary: ParsedConfigResult,
  nextFinding: (partial: Omit<Finding, 'id'>) => Finding
): Finding[] {
  const findings: Finding[] = [];
  const prompt = taskPrompt.trim();
  if (!prompt) return findings;

  // Payload extraction (kg / g / lb)
  const kgMatch = prompt.match(/(\d+(?:\.\d+)?)\s*(kg|kilograms?)\b/i);
  const gMatch = prompt.match(/(\d+(?:\.\d+)?)\s*(g|grams?)\b/i);
  const lbMatch = prompt.match(/(\d+(?:\.\d+)?)\s*(lb|lbs|pounds?)\b/i);

  let taskMassKg: number | null = null;
  if (kgMatch) taskMassKg = Number(kgMatch[1]);
  else if (lbMatch) taskMassKg = Number(lbMatch[1]) * 0.453592;
  else if (gMatch) taskMassKg = Number(gMatch[1]) / 1000;

  if (taskMassKg !== null && Number.isFinite(taskMassKg)) {
    const taskForceN = taskMassKg * 9.81;
    if (primary.declaredPayloadKg !== null && taskMassKg > primary.declaredPayloadKg) {
      findings.push(
        nextFinding({
          ruleId: 'TASK-PAYLOAD-EXCEEDS',
          severity: 'BLOCK',
          source: 'task',
          path: 'task.payload_kg',
          line: null,
          message: 'Stated task payload exceeds declared robot payload limit.',
          observed: `${taskMassKg.toFixed(2)} kg (~${taskForceN.toFixed(1)} N)`,
          expected: `≤ ${primary.declaredPayloadKg.toFixed(2)} kg`,
          fixHint: 'Reduce payload mass or upgrade actuators/spec payload rating.',
          evidence: 'Task Heuristic',
        })
      );
    }

    const activeEfforts = primary.joints
      .map((j) => j.effort)
      .filter((e): e is number => e !== null && e > 0);
    if (activeEfforts.length === 0) {
      findings.push(
        nextFinding({
          ruleId: 'TASK-PAYLOAD-NOCAP',
          severity: 'WARN',
          source: 'task',
          path: 'task.payload_kg',
          line: null,
          message: 'Task specifies a payload mass, but no positive actuator effort cap was parsed.',
          observed: `${taskMassKg.toFixed(2)} kg`,
          expected: 'Positive effort cap in spec',
          fixHint: 'Declare actuator effort limits to check against gravity load.',
          evidence: 'Task Heuristic',
        })
      );
    } else {
      const minEffort = Math.min(...activeEfforts);
      if (minEffort < taskForceN * 0.25) {
        findings.push(
          nextFinding({
            ruleId: 'TASK-EFFORT-LOW',
            severity: 'WARN',
            source: 'task',
            path: 'task.payload_kg',
            line: null,
            message: 'Lowest joint/gripper effort cap may be undersized for stated payload weight.',
            observed: `min effort=${minEffort.toFixed(2)} vs ~${taskForceN.toFixed(1)} N load`,
            expected: 'Adequate torque/force margin',
            fixHint: 'Verify lever-arm torque and grip friction margin before lifting.',
            evidence: 'Task Heuristic',
          })
        );
      }
    }

    // Heuristic Est. Moment Arm Warning for non-wheel articulated revolute joints
    const armJoints = primary.joints.filter(
      (j) =>
        j.type === 'revolute' &&
        !/wheel|drive|caster/i.test(j.name) &&
        j.effort !== null &&
        j.effort > 0
    );
    const hasWideSweep = armJoints.some(
      (j) => j.lower !== null && j.upper !== null && Math.abs(j.upper - j.lower) >= 1.5
    );
    if (armJoints.length > 0 && hasWideSweep) {
      const estLeverM = Math.min(1.2, Math.max(0.25, armJoints.length * 0.14));
      const estTorqueNm = taskForceN * estLeverM;
      const limitingJoint = armJoints.reduce((min, j) =>
        (j.effort as number) < (min.effort as number) ? j : min
      );
      const limitingEffort = limitingJoint.effort as number;
      const loadRatio = estTorqueNm / limitingEffort;

      if (loadRatio >= 0.7) {
        const pct = Math.round(loadRatio * 100);
        findings.push(
          nextFinding({
            ruleId: 'TASK-MOMENT-ARM',
            severity: 'WARN',
            source: 'task',
            path: 'task.moment_arm',
            line: null,
            message:
              'Est. Moment Arm Warning (heuristic estimate): payload mass and joint envelope imply high static leverage.',
            observed: `~${estTorqueNm.toFixed(2)} Nm est. (${taskMassKg.toFixed(2)} kg × ${estLeverM.toFixed(2)} m est. reach) vs ${limitingJoint.name} ${limitingEffort.toFixed(2)} Nm (${pct}%)`,
            expected: 'Heuristic static margin ≤ 70% of weakest arm joint effort',
            fixHint:
              'Heuristic estimate only — confirm actual link lengths, CG offset, and dynamic torque curve on datasheets.',
            evidence: 'Task Heuristic',
          })
        );
      }
    }
  }

  // Linear speed extraction (m/s)
  const mpsMatch = prompt.match(/(\d+(?:\.\d+)?)\s*(m\/s|mps)\b/i);
  if (mpsMatch) {
    const taskSpeed = Number(mpsMatch[1]);
    if (Number.isFinite(taskSpeed) && primary.maxSpeedMps !== null && taskSpeed > primary.maxSpeedMps) {
      findings.push(
        nextFinding({
          ruleId: 'TASK-SPEED-EXCEEDS',
          severity: 'WARN',
          source: 'task',
          path: 'task.speed_mps',
          line: null,
          message: 'Stated task speed exceeds declared TCP speed cap.',
          observed: `${taskSpeed.toFixed(2)} m/s`,
          expected: `≤ ${primary.maxSpeedMps.toFixed(2)} m/s`,
          fixHint: 'Lower target cycle speed or raise verified safety speed envelope.',
          evidence: 'Task Heuristic',
        })
      );
    }
  }

  // Angular speed extraction (RPM -> rad/s)
  const rpmMatch = prompt.match(/(\d+(?:\.\d+)?)\s*rpm\b/i);
  if (rpmMatch) {
    const taskRadS = (Number(rpmMatch[1]) * 2 * Math.PI) / 60;
    const revoluteVels = primary.joints
      .filter((j) => j.type === 'revolute' && j.velocity !== null && j.velocity > 0)
      .map((j) => j.velocity as number);
    if (revoluteVels.length > 0) {
      const maxJointVel = Math.max(...revoluteVels);
      if (taskRadS > maxJointVel) {
        findings.push(
          nextFinding({
            ruleId: 'TASK-RPM-EXCEEDS',
            severity: 'WARN',
            source: 'task',
            path: 'task.speed_rpm',
            line: null,
            message: 'Task RPM exceeds maximum declared revolute joint velocity.',
            observed: `${rpmMatch[1]} RPM (${taskRadS.toFixed(2)} rad/s)`,
            expected: `≤ ${maxJointVel.toFixed(2)} rad/s`,
            fixHint: 'Reduce commanded RPM or verify gearbox reduction ratios.',
            evidence: 'Task Heuristic',
          })
        );
      }
    }
  }

  // Qualitative high-speed contradiction
  if (/\b(high[- ]?speed|rapid|sprint|full[- ]?speed|max[- ]?speed)\b/i.test(prompt)) {
    const vels = primary.joints
      .map((j) => j.velocity)
      .filter((v): v is number => v !== null && v > 0);
    if (vels.length === 0 || (primary.maxSpeedMps !== null && primary.maxSpeedMps < 0.5)) {
      findings.push(
        nextFinding({
          ruleId: 'TASK-SPEED-CONFLICT',
          severity: 'WARN',
          source: 'task',
          path: 'task.speed',
          line: null,
          message: 'Task asks for high-speed motion while config has low or missing velocity caps.',
          observed:
            primary.maxSpeedMps !== null
              ? `max_tcp_speed_mps=${primary.maxSpeedMps}`
              : 'no positive velocity cap',
          expected: 'Aligned velocity limits and trajectory scaling',
          fixHint: 'Ramp up speed gradually in dry-run simulation and confirm stopping distance.',
          evidence: 'Task Heuristic',
        })
      );
    }
  }

  // Hazard / fragile context keywords
  const hazards: string[] = [];
  if (/\b(glass|beaker|flask|ceramic|fragile)\b/i.test(prompt)) hazards.push('fragile object handling');
  if (/\b(human|operator|collab|person|crowd)\b/i.test(prompt)) hazards.push('human proximity');
  if (/\b(acid|chemical|hot|thermal|blade|sharp|overhead)\b/i.test(prompt))
    hazards.push('elevated physical hazard');

  if (hazards.length > 0) {
    findings.push(
      nextFinding({
        ruleId: 'TASK-HAZARD-REVIEW',
        severity: 'WARN',
        source: 'task',
        path: 'task.context',
        line: null,
        message: `Task involves ${hazards.join(', ')}.`,
        observed: hazards.join(', '),
        expected: 'Verified physical safeguards',
        fixHint: 'Confirm hardware force limits, e-stop reach, and collision zones before energizing.',
        evidence: 'Task Heuristic',
      })
    );
  }

  return findings;
}

export function buildFallbackExplainer(
  status: Severity,
  findings: Finding[],
  robotName: string | null,
  hasController: boolean,
  notice?: string,
  fallbackCode?: EngineerBrief['fallbackCode']
): EngineerBrief {
  const blocks = findings.filter((f) => f.severity === 'BLOCK');
  const warns = findings.filter((f) => f.severity === 'WARN');
  const target = robotName ? `"${robotName}"` : 'this robot specification';

  let plain_english_summary: string;
  if (status === 'BLOCK') {
    const topRules = Array.from(new Set(blocks.map((b) => b.ruleId)))
      .slice(0, 3)
      .join(', ');
    plain_english_summary = `Pre-flight is blocked for ${target}. ${blocks.length} blocking rule failure(s) (${topRules}) and ${warns.length} warning(s) must be cleared before launching simulation or hardware. Resolve each offending path listed below and re-run the gate.`;
  } else if (status === 'WARN') {
    const topRules = Array.from(new Set(warns.map((w) => w.ruleId)))
      .slice(0, 3)
      .join(', ');
    plain_english_summary = `No blocking syntax or kinematic failures were found in ${target}. However, ${warns.length} warning(s) (${topRules}) require review for unit scale, controller alignment, or task margins. Run a low-speed dry run only after confirming each warning.`;
  } else {
    plain_english_summary = `Deterministic schema, joint bound, and reference checks passed for ${target}${hasController ? ' and its controller override file' : ''}. Zero blocking or warning findings were triggered. Proceed to a supervised low-speed dry run on hardware or simulation.`;
  }

  const priorityFindings = [...blocks, ...warns].slice(0, 5);
  const top_risks: TopRiskItem[] = priorityFindings.map((f) => ({
    rule_id: f.ruleId,
    path: f.line !== null ? `${f.path} (L${f.line})` : f.path,
    note: f.message,
  }));

  const dry_run_checklist: string[] = [];
  if (blocks.some((b) => b.ruleId.includes('BOUND') || b.ruleId.includes('LIMIT'))) {
    dry_run_checklist.push(
      'Verify every joint satisfies lower < upper in SI units (radians for revolute, meters for prismatic).'
    );
  }
  if (blocks.some((b) => b.ruleId.includes('EFFORT') || b.ruleId.includes('VELOCITY'))) {
    dry_run_checklist.push(
      'Confirm zero, negative, or missing effort and velocity caps against actuator datasheets.'
    );
  }
  if (
    blocks.some(
      (b) => b.ruleId.includes('REF') || b.ruleId.includes('DUPLICATE') || b.ruleId.includes('LINK')
    )
  ) {
    dry_run_checklist.push(
      'Confirm all joint and link names are unique and every parent/child frame resolves cleanly.'
    );
  }
  if (warns.some((w) => w.ruleId.startsWith('DRIFT-'))) {
    dry_run_checklist.push(
      'Align controller override limits inside the primary robot description envelope.'
    );
  }
  if (warns.some((w) => w.ruleId.startsWith('TASK-') || w.ruleId.startsWith('UNIT-'))) {
    dry_run_checklist.push(
      'Perform a low-speed dummy-payload dry run before testing stated task speed or fragile objects.'
    );
  }
  dry_run_checklist.push(
    'Spawn the updated spec in an isolated simulator and confirm zero TF or parser errors.'
  );
  dry_run_checklist.push(
    'Verify software and physical e-stop cut torque immediately before starting closed-loop motion.'
  );
  if (dry_run_checklist.length < 3) {
    dry_run_checklist.push(
      'Jog each movable axis individually at reduced speed to inspect actual travel direction.'
    );
  }

  const human_verification_required = [
    'Static config checks cannot measure real joint friction, backlash, or gearbox compliance.',
    'Cable snagging, harness strain relief, and pinch points across full travel require physical inspection.',
    'Live e-stop latency, hardware watchdog trips, and safe braking distances must be bench-tested.',
    'Actuator torque curves, thermal derating, and structural fastener ratings require human sign-off.',
  ];

  return {
    mode: 'fallback',
    plain_english_summary,
    top_risks,
    dry_run_checklist: dry_run_checklist.slice(0, 5),
    human_verification_required,
    fallbackCode: fallbackCode ?? 'GROUNDED_ONLY',
    notice,
  };
}

export function runDeterministicAudit(payload: AuditRequestPayload): AuditReport {
  const configText = payload.configText ?? '';
  const controllerText = (payload.controllerText ?? '').trim();
  const taskPrompt = payload.taskPrompt ?? '';
  const nextFinding = createFindingCounter();

  const format = detectFormat(configText, payload.format ?? 'auto');
  let primary: ParsedConfigResult = {
    robotName: null,
    links: new Set<string>(),
    joints: [],
    declaredPayloadKg: null,
    maxSpeedMps: null,
    findings: [],
  };

  const MAX_AUDIT_CHARS = 250_000;
  if (configText.length > MAX_AUDIT_CHARS || controllerText.length > MAX_AUDIT_CHARS) {
    primary.findings.push(
      nextFinding({
        ruleId: 'INPUT-TOO-LARGE',
        severity: 'BLOCK',
        source: configText.length > MAX_AUDIT_CHARS ? 'primary' : 'controller',
        path: 'config',
        line: null,
        message: 'Input exceeds the 250 KB pre-flight audit limit.',
        observed: `${Math.max(configText.length, controllerText.length).toLocaleString()} chars`,
        expected: '≤ 250,000 chars',
        fixHint: 'Split large xacro/included meshes out and paste the core robot kinematics/limits spec.',
        evidence: 'Parse Error',
      })
    );
  } else if (!configText.trim()) {
    primary.findings.push(
      nextFinding({
        ruleId: 'INPUT-EMPTY',
        severity: 'BLOCK',
        source: 'primary',
        path: 'config',
        line: null,
        message: 'Robot specification is empty.',
        observed: '0 chars',
        expected: 'URDF/XML, YAML, or JSON spec',
        fixHint: 'Paste a robot config file, upload one, or choose a preset from the top bar.',
        evidence: 'Parse Error',
      })
    );
  } else if (format === 'urdf') {
    primary = auditUrdf(configText, 'primary', nextFinding);
  } else if (format === 'json') {
    primary = auditStructured(configText, 'json', 'primary', nextFinding);
  } else {
    primary = auditStructured(configText, 'yaml', 'primary', nextFinding);
  }

  let controllerFormat: DetectedFormat | null = null;
  let controller: ParsedConfigResult | null = null;
  const crossFindings: Finding[] = [];

  if (controllerText) {
    controllerFormat = detectFormat(controllerText, payload.controllerFormat ?? 'auto');
    if (controllerFormat === 'urdf') {
      controller = auditUrdf(controllerText, 'controller', nextFinding);
    } else if (controllerFormat === 'json') {
      controller = auditStructured(controllerText, 'json', 'controller', nextFinding);
    } else {
      controller = auditStructured(controllerText, 'yaml', 'controller', nextFinding);
    }
    crossFindings.push(...runCrossFileChecks(primary, controller, nextFinding));
  }

  const taskFindings = runTaskCrossChecks(taskPrompt, primary, nextFinding);

  const rawFindings = [
    ...primary.findings,
    ...(controller ? controller.findings : []),
    ...crossFindings,
    ...taskFindings,
  ];

  const hasBlock = rawFindings.some((f) => f.severity === 'BLOCK');
  const hasWarn = rawFindings.some((f) => f.severity === 'WARN');
  const primaryParseBlocked = rawFindings.some(
    (f) => f.evidence === 'Parse Error' && f.source === 'primary'
  );
  const controllerParseBlocked = rawFindings.some(
    (f) => f.evidence === 'Parse Error' && f.source === 'controller'
  );

  // Explicit PASS invariants only when primary parsed cleanly (avoid fake pass counts on parse error)
  const passFindings: Finding[] = [];
  if (configText.trim() && !primaryParseBlocked) {
    passFindings.push(
      nextFinding({
        ruleId: 'PARSE-VALID',
        severity: 'PASS',
        source: 'primary',
        path: `${format}:root`,
        line: 1,
        message: `Parsed ${format.toUpperCase()} document cleanly.`,
        observed: `${primary.links.size} links, ${primary.joints.length} joints`,
        expected: 'Syntactically valid spec',
        evidence: 'Verified',
      })
    );
  }
  if (
    !primaryParseBlocked &&
    primary.joints.length > 0 &&
    !rawFindings.some((f) => f.ruleId === 'JOINT-DUPLICATE')
  ) {
    passFindings.push(
      nextFinding({
        ruleId: 'JOINT-UNIQUE',
        severity: 'PASS',
        source: 'primary',
        path: 'robot.joints',
        line: null,
        message: 'All joint names are unique.',
        observed: `${primary.joints.length} distinct`,
        expected: 'No duplicates',
        evidence: 'Verified',
      })
    );
  }
  if (
    !primaryParseBlocked &&
    !controllerParseBlocked &&
    controller &&
    controller.joints.length > 0 &&
    !crossFindings.some((f) => f.ruleId.startsWith('DRIFT-'))
  ) {
    passFindings.push(
      nextFinding({
        ruleId: 'DRIFT-ALIGNED',
        severity: 'PASS',
        source: 'controller',
        path: 'controller.joints',
        line: null,
        message: 'Controller overrides stay within primary spec bounds.',
        observed: `${controller.joints.length} matched`,
        expected: 'Within robot envelope',
        evidence: 'Verified',
      })
    );
  }
  if (
    !primaryParseBlocked &&
    primary.joints.length > 0 &&
    !rawFindings.some(
      (f) => f.ruleId === 'JOINT-BOUND-INVERTED' || f.ruleId === 'JOINT-BOUND-MISSING'
    )
  ) {
    passFindings.push(
      nextFinding({
        ruleId: 'BOUNDS-ORDERED',
        severity: 'PASS',
        source: 'primary',
        path: 'robot.joints.limit',
        line: null,
        message: 'All bounded joint intervals satisfy lower < upper.',
        observed: `${primary.joints.length} checked`,
        expected: 'lower < upper',
        evidence: 'Verified',
      })
    );
  }

  const allFindings = [...rawFindings, ...passFindings];
  const severityOrder: Record<Severity, number> = { BLOCK: 0, WARN: 1, PASS: 2 };
  allFindings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  const derivedCounts = computeFindingCounts(allFindings);
  const counts = {
    block: derivedCounts.block,
    warn: derivedCounts.warn,
    pass: derivedCounts.pass,
    total: derivedCounts.total,
  };

  const status: Severity = hasBlock ? 'BLOCK' : hasWarn ? 'WARN' : 'PASS';
  const explainer = buildFallbackExplainer(status, allFindings, primary.robotName, Boolean(controller));
  const digests = computeAuditDigests({
    configText,
    controllerText,
    taskPrompt,
  });
  const skippedCoverage = buildSkippedCoverage({
    configText,
    controllerText,
    format,
    parseBlocked: primaryParseBlocked,
    linkCount: primary.links.size,
    findings: allFindings,
  });

  return {
    status,
    timestamp: new Date().toISOString(),
    robotName: primary.robotName,
    format,
    controllerFormat,
    counts,
    linkCount: primary.links.size,
    jointCount: primary.joints.length,
    controllerOverrideCount: controller ? controller.joints.length : 0,
    parseBlocked: primaryParseBlocked,
    controllerParseBlocked,
    digests,
    skippedCoverage,
    findings: allFindings,
    joints: primary.joints,
    controllerJoints: controller ? controller.joints : [],
    explainer,
    taskPrompt,
  };
}
