import type { ReactNode } from 'react';
import type { DetectedFormat } from './types';

function highlightXmlLine(line: string, keyPrefix: string): ReactNode[] {
  const tokens = line.split(/(<!--.*?-->|<\/?[A-Za-z_][\w:.-]*|\s\/?>|>|\s[A-Za-z_][\w:.-]*=|"[^"]*"|'[^']*')/g);
  return tokens.filter(Boolean).map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.startsWith('<!--')) {
      return (
        <span key={key} className="text-ink-muted italic">
          {tok}
        </span>
      );
    }
    if (/^<\/?[A-Za-z_]/.test(tok) || /^\s*\/?>$/.test(tok)) {
      return (
        <span key={key} className="text-[#38bdf8]">
          {tok}
        </span>
      );
    }
    if (/^\s[A-Za-z_][\w:.-]*=$/.test(tok)) {
      return (
        <span key={key} className="text-[#a8b8c9]">
          {tok}
        </span>
      );
    }
    if (tok.startsWith('"') || tok.startsWith("'")) {
      const inner = tok.slice(1, -1);
      const isNum = /^-?\d+(\.\d+)?$/.test(inner.trim());
      return (
        <span key={key} className={isNum ? 'text-[#d9a95c]' : 'text-[#89b89c]'}>
          {tok}
        </span>
      );
    }
    return <span key={key}>{tok}</span>;
  });
}

function highlightJsonLine(line: string, keyPrefix: string): ReactNode[] {
  const tokens = line.split(/("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null|NaN|Infinity)\b)/g);
  return tokens.filter(Boolean).map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.endsWith(':') && tok.startsWith('"')) {
      return (
        <span key={key} className="text-[#38bdf8]">
          {tok}
        </span>
      );
    }
    if (tok.startsWith('"')) {
      const inner = tok.slice(1, -1);
      const bad = /^(nan|infinity|-infinity)$/i.test(inner);
      return (
        <span key={key} className={bad ? 'text-verdict-block' : 'text-[#89b89c]'}>
          {tok}
        </span>
      );
    }
    if (/^-?\d/.test(tok)) {
      return (
        <span key={key} className="text-[#d9a95c]">
          {tok}
        </span>
      );
    }
    if (/^(true|false|null|NaN|Infinity)$/.test(tok)) {
      const bad = tok === 'null' || tok === 'NaN' || tok === 'Infinity';
      return (
        <span key={key} className={bad ? 'text-verdict-warn' : 'text-[#a8b8c9]'}>
          {tok}
        </span>
      );
    }
    return <span key={key}>{tok}</span>;
  });
}

function highlightYamlLine(line: string, keyPrefix: string): ReactNode[] {
  if (/^\s*#/.test(line)) {
    return [
      <span key={`${keyPrefix}-c`} className="text-ink-muted italic">
        {line}
      </span>,
    ];
  }
  const kvMatch = line.match(/^(\s*(?:-\s+)?)([A-Za-z_][\w.-]*)(\s*:\s*)(.*)$/);
  if (!kvMatch) {
    if (/^\s*-\s+/.test(line)) {
      return [
        <span key={`${keyPrefix}-dash`} className="text-ink-muted">
          {line.match(/^(\s*-\s+)/)?.[1]}
        </span>,
        <span key={`${keyPrefix}-val`} className="text-[#89b89c]">
          {line.replace(/^\s*-\s+/, '')}
        </span>,
      ];
    }
    return [<span key={`${keyPrefix}-raw`}>{line}</span>];
  }

  const [, lead, keyName, sep, rest] = kvMatch;
  const trimmed = rest.trim();
  let valClass = 'text-[#89b89c]';
  if (/^(\.?nan|\+?-?inf(inity)?|null)$/i.test(trimmed)) {
    valClass = 'text-verdict-block font-medium';
  } else if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    valClass = 'text-[#d9a95c]';
  } else if (/^(true|false)$/i.test(trimmed)) {
    valClass = 'text-[#a8b8c9]';
  } else if (trimmed === '') {
    valClass = 'text-ink-primary';
  }

  return [
    <span key={`${keyPrefix}-l`} className="text-ink-muted">
      {lead}
    </span>,
    <span key={`${keyPrefix}-k`} className="text-[#38bdf8]">
      {keyName}
    </span>,
    <span key={`${keyPrefix}-s`} className="text-ink-muted">
      {sep}
    </span>,
    <span key={`${keyPrefix}-v`} className={valClass}>
      {rest}
    </span>,
  ];
}

export function renderHighlightedLine(
  line: string,
  format: DetectedFormat,
  lineNumber: number
): ReactNode {
  if (line.length === 0) return '\u00a0';
  const keyPrefix = `hl-${lineNumber}`;
  if (format === 'urdf') return highlightXmlLine(line, keyPrefix);
  if (format === 'json') return highlightJsonLine(line, keyPrefix);
  return highlightYamlLine(line, keyPrefix);
}
