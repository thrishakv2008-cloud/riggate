export interface RedactionCategoryMatch {
  id:
    | 'api_key'
    | 'private_key'
    | 'credential_assignment'
    | 'url_credentials'
    | 'local_path'
    | 'internal_identifier';
  label: string;
  lines: number[];
}

export interface RedactionScanResult {
  hasSensitiveContent: boolean;
  totalMatches: number;
  categories: RedactionCategoryMatch[];
}

const RULES: Array<{
  id: RedactionCategoryMatch['id'];
  label: string;
  regex: RegExp;
}> = [
  {
    id: 'private_key',
    label: 'Private key block',
    regex: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----/,
  },
  {
    id: 'api_key',
    label: 'API key / token',
    regex:
      /\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z\-_]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z\-]{10,})\b/,
  },
  {
    id: 'url_credentials',
    label: 'URL with embedded credentials',
    regex: /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/i,
  },
  {
    id: 'credential_assignment',
    label: 'Credential assignment',
    regex:
      /\b(?:api[_-]?key|client[_-]?secret|password|passwd|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?(?!\s*(?:""|''|null|none|changeme|placeholder|your[_-]|MY_|\$\{|<))[^\s"',}]{6,}/i,
  },
  {
    id: 'local_path',
    label: 'Local filesystem path',
    regex: /(?:\/(?:Users|home)\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\|~\/\.ssh\/)/,
  },
  {
    id: 'internal_identifier',
    label: 'Internal / customer identifier',
    regex:
      /\b(?:(?:customer|client|tenant|org|project)[_-]?id|serial[_-]?num(?:ber)?)\b\s*[:=]\s*["']?(?!\s*(?:""|''|null|none|example|demo|sample|placeholder|\$\{|<))[A-Za-z0-9._-]{4,}|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|org|net|io|ai|dev|internal|corp)\b|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|lan)\b/i,
  },
];

/**
 * Scans text for potentially sensitive credentials or personal filesystem paths
 * without ever echoing or retaining raw matched secret values.
 */
export function scanSensitiveContent(
  sources: Array<{ text: string }>
): RedactionScanResult {
  const lineHits = new Map<RedactionCategoryMatch['id'], Set<number>>();
  const labels = new Map<RedactionCategoryMatch['id'], string>();

  for (const src of sources) {
    if (!src.text) continue;
    const lines = src.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      for (const rule of RULES) {
        if (rule.regex.test(line)) {
          labels.set(rule.id, rule.label);
          let set = lineHits.get(rule.id);
          if (!set) {
            set = new Set<number>();
            lineHits.set(rule.id, set);
          }
          set.add(i + 1);
        }
      }
    }
  }

  const categories: RedactionCategoryMatch[] = [];
  let totalMatches = 0;
  for (const rule of RULES) {
    const set = lineHits.get(rule.id);
    if (!set || set.size === 0) continue;
    const lines = Array.from(set).sort((a, b) => a - b);
    totalMatches += lines.length;
    categories.push({
      id: rule.id,
      label: labels.get(rule.id) ?? rule.label,
      lines: lines.slice(0, 8),
    });
  }

  return {
    hasSensitiveContent: categories.length > 0,
    totalMatches,
    categories,
  };
}

/**
 * Redacts known credential patterns and personal filesystem paths before
 * sending condensed text to an external AI explainer API.
 */
export function redactSensitiveText(text: string): string {
  if (!text) return text;
  return text
    .replace(
      /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----[\s\S]*?-----END\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----/g,
      '[REDACTED_PRIVATE_KEY]'
    )
    .replace(
      /\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z\-_]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z\-]{10,})\b/g,
      '[REDACTED_TOKEN]'
    )
    .replace(/\b(https?:\/\/)[^/\s:@]+:[^/\s@]+@([^\s]+)/gi, '$1[REDACTED]@$2')
    .replace(
      /(\b(?:api[_-]?key|client[_-]?secret|password|passwd|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?)[^\s"',}]{6,}/gi,
      '$1[REDACTED]'
    )
    .replace(/\/(?:Users|home)\/[A-Za-z0-9._-]+\/[^\s"'<>]*/g, '[REDACTED_LOCAL_PATH]')
    .replace(/[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\[^\s"'<>]*/g, '[REDACTED_LOCAL_PATH]')
    .replace(/~\/\.ssh\/[^\s"'<>]*/g, '[REDACTED_SSH_PATH]')
    .replace(
      /(\b(?:(?:customer|client|tenant|org|project)[_-]?id|serial[_-]?num(?:ber)?)\b\s*[:=]\s*["']?)[A-Za-z0-9._-]{4,}/gi,
      '$1[REDACTED_ID]'
    )
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|org|net|io|ai|dev|internal|corp)\b/gi, '[REDACTED_EMAIL]')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|lan)\b/gi, '[REDACTED_HOST]');
}
