import type {
  PreflightIssue,
  PreflightRedactActionResult,
  PreflightRuleId,
  PreflightWriteGuardContext
} from '../types/preflight'
import { buildLineStartOffsets, offsetToLineNumber } from './protectedMarkdownSpans'

interface SensitiveRuleDefinition {
  key: string
  ruleId: Extract<PreflightRuleId, 'sensitive-secret' | 'sensitive-pii'>
  severity: 'error' | 'warning'
  pattern: RegExp
  replacement: string
  label: string
}

const SENSITIVE_RULES: readonly SensitiveRuleDefinition[] = [
  {
    key: 'pem-private-key',
    ruleId: 'sensitive-secret',
    severity: 'error',
    pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----(?:[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----)?/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
    label: 'PEM Private Key'
  },
  {
    key: 'aws-access-key',
    ruleId: 'sensitive-secret',
    severity: 'error',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED:AWS_KEY]',
    label: 'AWS Access Key'
  },
  {
    key: 'anthropic-key',
    ruleId: 'sensitive-secret',
    severity: 'error',
    pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:ANTHROPIC_KEY]',
    label: 'Anthropic API Key'
  },
  {
    key: 'openai-key',
    ruleId: 'sensitive-secret',
    severity: 'error',
    pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED:OPENAI_KEY]',
    label: 'OpenAI API Key'
  },
  {
    key: 'github-token',
    ruleId: 'sensitive-secret',
    severity: 'error',
    pattern: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    replacement: '[REDACTED:GITHUB_TOKEN]',
    label: 'GitHub Token'
  },
  {
    key: 'email-address',
    ruleId: 'sensitive-pii',
    severity: 'warning',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED:EMAIL]',
    label: 'Email Address'
  },
  {
    key: 'cn-mobile-phone',
    ruleId: 'sensitive-pii',
    severity: 'warning',
    pattern: /(?<![\dA-Za-z.])(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?![\dA-Za-z.])/g,
    replacement: '[REDACTED:PHONE]',
    label: 'Phone Number'
  },
  {
    key: 'intl-phone',
    ruleId: 'sensitive-pii',
    severity: 'warning',
    pattern: /(?<![\dA-Za-z.])\+[1-9]\d{0,2}[-\s]\(?\d{2,4}\)?(?:[-\s]\d{3,4}){2}(?![\dA-Za-z.])/g,
    replacement: '[REDACTED:PHONE]',
    label: 'International Phone'
  }
]

const SAFE_EXACT_PLACEHOLDERS = new Set([
  'akiaiosfodnn7example',
  '13800138000'
])

const SAFE_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.local',
  'localhost'
])

function isSafePlaceholderMatch(raw: string, ruleKey: string): boolean {
  const trimmed = raw.trim()
  const lower = trimmed.toLowerCase()
  if (SAFE_EXACT_PLACEHOLDERS.has(lower)) return true
  if (lower.includes('[redacted')) return true

  if (/(?:your[-_]|placeholder|dummy|sample|test[-_]?key|example)/i.test(lower)) {
    return true
  }
  if (/([x*0])\1{5,}/i.test(lower)) {
    return true
  }

  if (ruleKey === 'email-address') {
    const at = lower.lastIndexOf('@')
    if (at >= 0) {
      const domain = lower.slice(at + 1)
      if (SAFE_EMAIL_DOMAINS.has(domain) || domain.endsWith('.example') || domain.endsWith('.invalid')) {
        return true
      }
    }
  }

  if (ruleKey === 'intl-phone' || ruleKey === 'cn-mobile-phone') {
    const digits = trimmed.replace(/\D/g, '')
    if (/^(\d)\1+$/.test(digits)) return true
    if (digits.includes('55501')) return true
  }

  return false
}

/**
 * Mask any detected secret or PII so previews and logs never retain raw sensitive values.
 */
export function maskSensitiveSnippet(raw: string): string {
  const normalized = raw.trim()
  if (!normalized) return '***'
  if (normalized.includes('BEGIN') && normalized.includes('PRIVATE KEY')) {
    return '-----BEGIN [REDACTED PRIVATE KEY]-----'
  }
  const atIndex = normalized.indexOf('@')
  if (atIndex > 0) {
    const domain = normalized.slice(atIndex + 1)
    const tldDot = domain.lastIndexOf('.')
    const tld = tldDot >= 0 ? domain.slice(tldDot) : ''
    const lead = normalized.slice(0, Math.min(2, atIndex))
    return `${lead}***@***${tld}`
  }
  if (normalized.length <= 8) {
    return '***'
  }
  const prefixLen = Math.min(4, Math.floor(normalized.length / 4))
  return `${normalized.slice(0, prefixLen)}***${normalized.slice(-2)}`
}

export function scanSensitiveContent(markdown: string): PreflightIssue[] {
  const text = markdown ?? ''
  if (!text) return []

  const lineStarts = buildLineStartOffsets(text)
  const rawMatches: Array<{
    from: number
    to: number
    rule: SensitiveRuleDefinition
    preview: string
  }> = []

  for (const rule of SENSITIVE_RULES) {
    rule.pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = rule.pattern.exec(text)) !== null) {
      const value = match[0] ?? ''
      if (!value) continue
      const from = match.index
      const to = from + value.length
      if (isSafePlaceholderMatch(value, rule.key)) continue
      rawMatches.push({
        from,
        to,
        rule,
        preview: maskSensitiveSnippet(value)
      })
    }
  }

  rawMatches.sort((a, b) => a.from - b.from || b.to - a.to)

  const accepted: typeof rawMatches = []
  let lastTo = -1
  for (const candidate of rawMatches) {
    if (candidate.from < lastTo) continue
    accepted.push(candidate)
    lastTo = candidate.to
  }

  return accepted.map((entry, idx) => {
    const line = offsetToLineNumber(entry.from, lineStarts)
    return {
      id: `${entry.rule.ruleId}:${line}:${idx + 1}`,
      severity: entry.rule.severity,
      ruleId: entry.rule.ruleId,
      line,
      category: 'security',
      source: 'sensitive-scan',
      fixable: true,
      maskedPreview: entry.preview,
      replacement: entry.rule.replacement,
      range: { from: entry.from, to: entry.to },
      message: `${entry.rule.label}: ${entry.preview}`
    }
  })
}

export function applySensitiveRedaction(
  markdown: string,
  targetIssueIds?: readonly string[],
  guard: PreflightWriteGuardContext = {},
  onBeforeMutateSnapshot?: (previousMarkdown: string) => void
): PreflightRedactActionResult {
  const skipPlaintextSnapshot = Boolean(guard.isEncryptedDocument)
  const forbidTempFiles = Boolean(guard.isEncryptedDocument)

  if (guard.isReadOnly) {
    return {
      ok: false,
      reason: 'read-only',
      markdown,
      replacedCount: 0,
      skipPlaintextSnapshot,
      forbidTempFiles,
      snapshotCreated: false
    }
  }

  const allIssues = scanSensitiveContent(markdown)
  const targetSet =
    Array.isArray(targetIssueIds) && targetIssueIds.length > 0 ? new Set(targetIssueIds) : null
  const targets = allIssues
    .filter((issue) => (!targetSet || targetSet.has(issue.id)) && issue.range && issue.replacement)
    .sort((a, b) => (b.range?.from ?? 0) - (a.range?.from ?? 0))

  if (targets.length === 0) {
    return {
      ok: false,
      reason: 'no-changes',
      markdown,
      replacedCount: 0,
      skipPlaintextSnapshot,
      forbidTempFiles,
      snapshotCreated: false
    }
  }

  let snapshotCreated = false
  if (!skipPlaintextSnapshot && guard.allowSnapshot !== false && typeof onBeforeMutateSnapshot === 'function') {
    onBeforeMutateSnapshot(markdown)
    snapshotCreated = true
  }

  let next = markdown
  for (const issue of targets) {
    const range = issue.range
    const replacement = issue.replacement
    if (!range || !replacement) continue
    next = next.slice(0, range.from) + replacement + next.slice(range.to)
  }

  return {
    ok: true,
    markdown: next,
    replacedCount: targets.length,
    skipPlaintextSnapshot,
    forbidTempFiles,
    snapshotCreated
  }
}
