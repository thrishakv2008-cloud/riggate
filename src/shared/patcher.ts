import type { DiffLine, Finding, JointSpec, SuggestedFix } from './types';

const DRAFT_DISCLAIMER = 'Draft Syntax Edit (Unverified — Not Safety Proof)';
const SYNTAX_DISCLAIMER = 'Draft Syntax Edit (Unverified — Not Safety Proof)';

function roundNum(value: number, digits = 2): string {
  return Number(value.toFixed(digits)).toString();
}

function replaceLine(text: string, lineNumber: number, nextLine: string): string {
  const lines = text.split(/\r?\n/);
  if (lineNumber < 1 || lineNumber > lines.length) return text;
  lines[lineNumber - 1] = nextLine;
  return lines.join('\n');
}

function findBlockEnd(lines: string[], startIdx: number, maxLookahead = 12): number {
  const limit = Math.min(lines.length - 1, startIdx + maxLookahead);
  for (let i = startIdx + 1; i <= limit; i += 1) {
    if (/^\s*-\s+name:/.test(lines[i]) || /^\s*\}/.test(lines[i]) || /<\/joint>/.test(lines[i])) {
      return i;
    }
  }
  return limit;
}

function extractNumericVal(line: string, key: string): number | null {
  const xml = line.match(new RegExp(`${key}="([^"]+)"|${key}='([^']+)'`));
  if (xml) {
    const num = Number(xml[1] ?? xml[2]);
    return Number.isFinite(num) ? num : null;
  }
  const kv = line.match(new RegExp(`["']?${key}["']?\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
  if (kv) {
    const num = Number(kv[1]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function replaceAttrOrKey(line: string, key: string, nextValue: string): string | null {
  const xmlDouble = new RegExp(`(${key}=")([^"]*)(")`);
  if (xmlDouble.test(line)) return line.replace(xmlDouble, `$1${nextValue}$3`);
  const xmlSingle = new RegExp(`(${key}=')([^']*)(')`);
  if (xmlSingle.test(line)) return line.replace(xmlSingle, `$1${nextValue}$3`);
  const kv = new RegExp(`(["']?${key}["']?\\s*:\\s*)([^,\\s}\\]]+)`);
  if (kv.test(line)) return line.replace(kv, `$1${nextValue}`);
  return null;
}

export function getSuggestedFix(
  finding: Finding,
  primaryText: string,
  controllerText: string,
  primaryJoints: JointSpec[]
): SuggestedFix | null {
  if (finding.source === 'task' || finding.severity === 'PASS') return null;
  const source: 'primary' | 'controller' =
    finding.source === 'controller' ? 'controller' : 'primary';
  const text = source === 'controller' ? controllerText : primaryText;
  const lines = text.split(/\r?\n/);
  const baseLine = finding.line;
  if (!baseLine || baseLine < 1 || baseLine > lines.length) return null;

  const idx = baseLine - 1;
  const line = lines[idx];

  // 1. Inverted or equal joint bounds -> swap lower & upper (or widen if equal)
  if (finding.ruleId === 'JOINT-BOUND-INVERTED') {
    if (line.includes('<limit')) {
      const low = extractNumericVal(line, 'lower');
      const high = extractNumericVal(line, 'upper');
      if (low === null || high === null) return null;
      const newLow = low > high ? high : low - 0.1;
      const newHigh = low > high ? low : high + 0.1;
      let updated = replaceAttrOrKey(line, 'lower', roundNum(newLow, 2));
      if (!updated) return null;
      updated = replaceAttrOrKey(updated, 'upper', roundNum(newHigh, 2));
      if (!updated) return null;
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'bounds',
        label: low > high ? 'Swap lower/upper bounds' : 'Widen equal bounds',
        disclaimer: DRAFT_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: updated.trim(),
        nextText: replaceLine(text, baseLine, updated),
      };
    }

    const end = findBlockEnd(lines, idx);
    let lowIdx = -1;
    let highIdx = -1;
    for (let i = idx; i <= end; i += 1) {
      if (/["']?(lower|min)["']?\s*:/.test(lines[i])) lowIdx = i;
      if (/["']?(upper|max)["']?\s*:/.test(lines[i])) highIdx = i;
    }
    if (lowIdx !== -1 && highIdx !== -1) {
      const low = extractNumericVal(lines[lowIdx], 'lower') ?? extractNumericVal(lines[lowIdx], 'min');
      const high = extractNumericVal(lines[highIdx], 'upper') ?? extractNumericVal(lines[highIdx], 'max');
      if (low === null || high === null) return null;
      const newLow = low > high ? high : low - 0.1;
      const newHigh = low > high ? low : high + 0.1;
      const nextLines = [...lines];
      const nextLowLine =
        replaceAttrOrKey(nextLines[lowIdx], 'lower', roundNum(newLow, 2)) ??
        replaceAttrOrKey(nextLines[lowIdx], 'min', roundNum(newLow, 2));
      const nextHighLine =
        replaceAttrOrKey(nextLines[highIdx], 'upper', roundNum(newHigh, 2)) ??
        replaceAttrOrKey(nextLines[highIdx], 'max', roundNum(newHigh, 2));
      if (!nextLowLine || !nextHighLine) return null;
      nextLines[lowIdx] = nextLowLine;
      nextLines[highIdx] = nextHighLine;
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'bounds',
        label: low > high ? 'Swap lower/upper bounds' : 'Widen equal bounds',
        disclaimer: DRAFT_DISCLAIMER,
        line: lowIdx + 1,
        beforeSnippet: `${lines[lowIdx].trim()} / ${lines[highIdx].trim()}`,
        afterSnippet: `${nextLowLine.trim()} / ${nextHighLine.trim()}`,
        nextText: nextLines.join('\n'),
      };
    }
  }

  // 2. Degree-like values in radian field -> convert deg to rad
  if (finding.ruleId === 'UNIT-DEGREE-SUSPECT') {
    if (line.includes('<limit')) {
      const low = extractNumericVal(line, 'lower');
      const high = extractNumericVal(line, 'upper');
      if (low === null || high === null) return null;
      const lowRad = roundNum((low * Math.PI) / 180, 3);
      const highRad = roundNum((high * Math.PI) / 180, 3);
      let updated = replaceAttrOrKey(line, 'lower', lowRad);
      if (!updated) return null;
      updated = replaceAttrOrKey(updated, 'upper', highRad);
      if (!updated) return null;
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'numeric',
        label: `Convert to rad (${lowRad}, ${highRad})`,
        disclaimer: DRAFT_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: updated.trim(),
        nextText: replaceLine(text, baseLine, updated),
      };
    }
  }

  // 3. Non-positive effort / velocity caps
  if (finding.ruleId === 'JOINT-EFFORT-CAP') {
    const key = 'effort';
    let targetIdx = idx;
    if (!/effort/i.test(lines[targetIdx])) {
      const end = findBlockEnd(lines, idx);
      const found = lines.slice(idx, end + 1).findIndex((l) => /effort/i.test(l));
      if (found === -1) return null;
      targetIdx = idx + found;
    }
    const updated = replaceAttrOrKey(lines[targetIdx], key, '10.0');
    if (!updated) return null;
    return {
      findingId: finding.id,
      ruleId: finding.ruleId,
      source,
      fixKind: 'numeric',
      label: 'Set draft effort to 10.0',
      disclaimer: DRAFT_DISCLAIMER,
      line: targetIdx + 1,
      beforeSnippet: lines[targetIdx].trim(),
      afterSnippet: updated.trim(),
      nextText: replaceLine(text, targetIdx + 1, updated),
    };
  }

  if (finding.ruleId === 'JOINT-VELOCITY-CAP') {
    const key = 'velocity';
    let targetIdx = idx;
    if (!/velocity/i.test(lines[targetIdx])) {
      const end = findBlockEnd(lines, idx);
      const found = lines.slice(idx, end + 1).findIndex((l) => /velocity/i.test(l));
      if (found === -1) return null;
      targetIdx = idx + found;
    }
    const updated = replaceAttrOrKey(lines[targetIdx], key, '1.0');
    if (!updated) return null;
    return {
      findingId: finding.id,
      ruleId: finding.ruleId,
      source,
      fixKind: 'numeric',
      label: 'Set draft velocity to 1.0',
      disclaimer: DRAFT_DISCLAIMER,
      line: targetIdx + 1,
      beforeSnippet: lines[targetIdx].trim(),
      afterSnippet: updated.trim(),
      nextText: replaceLine(text, targetIdx + 1, updated),
    };
  }

  // 4. NaN / .nan / Infinity
  if (finding.ruleId === 'VAL-NONFINITE') {
    const replaced = line.replace(
      /:\s*["']?(\.?nan|\+?-?inf(inity)?|null)["']?/i,
      ': 0.1'
    );
    if (replaced !== line) {
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'numeric',
        label: 'Replace non-finite with 0.1',
        disclaimer: DRAFT_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: replaced.trim(),
        nextText: replaceLine(text, baseLine, replaced),
      };
    }
  }

  // 5. Huge acceleration limit -> clamp to 15.0 draft cap
  if (finding.ruleId === 'UNIT-ACCEL-HUGE') {
    const replaced = line.replace(/:\s*-?\d+(?:\.\d+)?/, ': 15.0');
    if (replaced !== line) {
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'numeric',
        label: 'Clamp draft accel to 15.0',
        disclaimer: DRAFT_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: replaced.trim(),
        nextText: replaceLine(text, baseLine, replaced),
      };
    }
  }

  // 6. Controller drift exceeding primary robot spec
  if (
    source === 'controller' &&
    (finding.ruleId === 'DRIFT-VELOCITY-EXCEEDS' ||
      finding.ruleId === 'DRIFT-EFFORT-EXCEEDS' ||
      finding.ruleId === 'DRIFT-LOWER-OUTSIDE' ||
      finding.ruleId === 'DRIFT-UPPER-OUTSIDE')
  ) {
    const match = finding.path.match(/controller\.joints\.([^.]+)\.(velocity|effort|lower|upper)/);
    if (!match) return null;
    const [, jointName, field] = match;
    const primary = primaryJoints.find((j) => j.name === jointName);
    if (!primary) return null;
    const targetVal = primary[field as 'velocity' | 'effort' | 'lower' | 'upper'];
    if (targetVal === null) return null;

    const end = findBlockEnd(lines, idx, 8);
    for (let i = idx; i <= end; i += 1) {
      if (new RegExp(`["']?${field}["']?\\s*:`).test(lines[i])) {
        const updated = replaceAttrOrKey(lines[i], field, roundNum(targetVal, 2));
        if (!updated) return null;
        return {
          findingId: finding.id,
          ruleId: finding.ruleId,
          source: 'controller',
          fixKind: 'numeric',
          label: `Clamp ${field} to ${roundNum(targetVal, 2)}`,
          disclaimer: DRAFT_DISCLAIMER,
          line: i + 1,
          beforeSnippet: lines[i].trim(),
          afterSnippet: updated.trim(),
          nextText: replaceLine(text, i + 1, updated),
        };
      }
    }
  }

  // 7. Null timeout/numeric value -> replace with safe draft comment value
  if (finding.ruleId === 'VAL-NULL' && /timeout/i.test(finding.path)) {
    const replaced = line.replace(/:\s*null\b/i, ': 100');
    if (replaced !== line) {
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'numeric',
        label: 'Set draft timeout to 100 ms',
        disclaimer: DRAFT_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: replaced.trim(),
        nextText: replaceLine(text, baseLine, replaced),
      };
    }
  }

  // 8. Unclosed XML opening tag missing '>'
  if (
    finding.ruleId === 'URDF-SYNTAX' &&
    (/unclosed\s+<[^>]+>\s+opening tag/i.test(finding.message) ||
      /missing\s+`?>`?/i.test(finding.observed ?? ''))
  ) {
    const trimmedRight = line.trimEnd();
    if (trimmedRight.length > 0 && !trimmedRight.endsWith('>')) {
      const updated = `${trimmedRight}>`;
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        source,
        fixKind: 'syntax',
        label: 'Insert missing `>`',
        disclaimer: SYNTAX_DISCLAIMER,
        line: baseLine,
        beforeSnippet: line.trim(),
        afterSnippet: updated.trim(),
        nextText: replaceLine(text, baseLine, updated),
      };
    }
  }

  return null;
}

/**
 * Line-by-line LCS diff producing crisp unified Before / After lines.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  // Fallback for very large files to keep UI instant
  if (n * m > 120_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(n, m);
    for (let i = 0; i < maxLen; i += 1) {
      if (a[i] === b[i]) {
        out.push({ type: 'same', beforeLine: i + 1, afterLine: i + 1, text: a[i] ?? '' });
      } else {
        if (i < n) out.push({ type: 'del', beforeLine: i + 1, afterLine: null, text: a[i] });
        if (i < m) out.push({ type: 'add', beforeLine: null, afterLine: i + 1, text: b[i] });
      }
    }
    return out;
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', beforeLine: i + 1, afterLine: j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', beforeLine: i + 1, afterLine: null, text: a[i] });
      i += 1;
    } else {
      out.push({ type: 'add', beforeLine: null, afterLine: j + 1, text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ type: 'del', beforeLine: i + 1, afterLine: null, text: a[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ type: 'add', beforeLine: null, afterLine: j + 1, text: b[j] });
    j += 1;
  }
  return out;
}

export function formatUnifiedPatch(filename: string, diff: DiffLine[]): string {
  const header = [`--- a/${filename}`, `+++ b/${filename}`];
  const body = diff.map((line) => {
    const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
    return `${prefix}${line.text}`;
  });
  return [...header, ...body].join('\n');
}
