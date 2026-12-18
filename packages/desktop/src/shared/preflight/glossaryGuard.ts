import type {
  GlossaryConfig,
  GlossaryRuleEntry,
  PreflightIssue,
  PreflightRedactActionResult,
  PreflightWriteGuardContext
} from '../types/preflight'
import {
  buildLineStartOffsets,
  collectProtectedSpans,
  isOffsetProtected,
  offsetToLineNumber,
  type ProtectedSpan
} from './protectedMarkdownSpans'

const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g
const CJK_CHAR_RE = /[\u4e00-\u9fff]/
const CJK_SPACING_SCAN_RE = /([\u4e00-\u9fff])([A-Za-z0-9][A-Za-z0-9_.-]*)|([A-Za-z0-9_.-]*[A-Za-z0-9])([\u4e00-\u9fff])/g

function isAsciiWordCharCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  )
}

function escapeRegex(value: string): string {
  return value.replace(ESCAPE_RE, '\\$&')
}

export function parseGlossaryJson(rawJson: string): GlossaryConfig {
  const trimmed = (rawJson ?? '').trim()
  if (!trimmed) {
    return { enforceCjkSpacing: false, entries: [] }
  }
  const parsed = JSON.parse(trimmed) as {
    enforceCjkSpacing?: unknown
    entries?: unknown
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid glossary format: root must be a JSON object')
  }

  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : []
  const entries: GlossaryRuleEntry[] = []
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue
    const candidate = item as Record<string, unknown>
    const term = typeof candidate.term === 'string' ? candidate.term.trim() : ''
    if (!term) continue

    const aliases = Array.isArray(candidate.aliases)
      ? Array.from(
        new Set(
          candidate.aliases
            .filter((a): a is string => typeof a === 'string')
            .map((a) => a.trim())
            .filter((a) => a.length > 0 && a !== term)
        )
      )
      : undefined

    entries.push({
      term,
      aliases,
      caseSensitive: typeof candidate.caseSensitive === 'boolean' ? candidate.caseSensitive : false,
      requireCjkSpacing:
        typeof candidate.requireCjkSpacing === 'boolean' ? candidate.requireCjkSpacing : undefined,
      description: typeof candidate.description === 'string' ? candidate.description : undefined
    })
  }

  return {
    enforceCjkSpacing: Boolean(parsed.enforceCjkSpacing),
    entries
  }
}

function buildVariantPattern(variant: string): string {
  const prefix = variant.length > 0 && isAsciiWordCharCode(variant.charCodeAt(0)) ? '(?<![A-Za-z0-9_])' : ''
  const suffix =
    variant.length > 0 && isAsciiWordCharCode(variant.charCodeAt(variant.length - 1))
      ? '(?![A-Za-z0-9_])'
      : ''
  return `${prefix}${escapeRegex(variant)}${suffix}`
}

function buildCombinedRegex(variants: Iterable<string>, caseSensitive: boolean): RegExp | null {
  const list = Array.from(variants).sort((a, b) => b.length - a.length)
  if (list.length === 0) return null
  const joined = list.map(buildVariantPattern).join('|')
  return new RegExp(`(?:${joined})`, caseSensitive ? 'g' : 'gi')
}

interface RawGlossaryMatch {
  from: number
  to: number
  matched: string
  replacement: string
  ruleId: 'glossary-term' | 'glossary-cjk-spacing'
  message: string
}

function collectTermMatches(
  markdown: string,
  config: GlossaryConfig,
  protectedSpans: readonly ProtectedSpan[]
): RawGlossaryMatch[] {
  const sensitiveTerms = new Map<string, string[]>()
  const insensitiveTerms = new Map<string, string[]>()
  const insensitiveSamples = new Map<string, string>()

  const registerVariant = (
    variant: string,
    term: string,
    caseSensitive: boolean
  ): void => {
    if (!variant) return
    if (caseSensitive) {
      let list = sensitiveTerms.get(variant)
      if (!list) {
        list = []
        sensitiveTerms.set(variant, list)
      }
      if (!list.includes(term)) list.push(term)
    } else {
      const key = variant.toLowerCase()
      if (!insensitiveSamples.has(key)) {
        insensitiveSamples.set(key, variant)
      }
      let list = insensitiveTerms.get(key)
      if (!list) {
        list = []
        insensitiveTerms.set(key, list)
      }
      if (!list.includes(term)) list.push(term)
    }
  }

  for (const entry of config.entries) {
    const term = entry.term.trim()
    if (!term) continue
    const caseSensitive = Boolean(entry.caseSensitive)

    for (const alias of entry.aliases ?? []) {
      registerVariant(alias, term, caseSensitive)
    }
    if (!caseSensitive) {
      registerVariant(term, term, false)
    }
  }

  const matches: RawGlossaryMatch[] = []
  const runCombinedPass = (
    re: RegExp | null,
    lookup: (matched: string) => readonly string[] | undefined
  ): void => {
    if (!re) return
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(markdown)) !== null) {
      const matched = m[0] ?? ''
      if (!matched) continue
      const candidates = lookup(matched)
      if (!candidates) continue
      const targetTerm = candidates.find((t) => t !== matched)
      if (!targetTerm) continue
      const from = m.index
      const to = from + matched.length
      if (isOffsetProtected(from, to, protectedSpans)) continue
      matches.push({
        from,
        to,
        matched,
        replacement: targetTerm,
        ruleId: 'glossary-term',
        message: `Replace "${matched}" with canonical term "${targetTerm}"`
      })
    }
  }

  runCombinedPass(buildCombinedRegex(sensitiveTerms.keys(), true), (matched) =>
    sensitiveTerms.get(matched)
  )
  runCombinedPass(buildCombinedRegex(insensitiveSamples.values(), false), (matched) =>
    insensitiveTerms.get(matched.toLowerCase())
  )

  matches.sort((a, b) => a.from - b.from || b.to - a.to)
  const deduped: RawGlossaryMatch[] = []
  let lastTo = -1
  for (const item of matches) {
    if (item.from < lastTo) continue
    deduped.push(item)
    lastTo = item.to
  }
  return deduped
}

function collectCjkSpacingMatches(
  markdown: string,
  config: GlossaryConfig,
  protectedSpans: readonly ProtectedSpan[]
): RawGlossaryMatch[] {
  const requireAll = Boolean(config.enforceCjkSpacing)
  const spacedTerms = new Set(
    config.entries
      .filter((e) => e.requireCjkSpacing)
      .map((e) => e.term.toLowerCase())
  )
  if (!requireAll && spacedTerms.size === 0) return []

  const matches: RawGlossaryMatch[] = []
  CJK_SPACING_SCAN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = CJK_SPACING_SCAN_RE.exec(markdown)) !== null) {
    const from = m.index
    const to = from + m[0].length
    if (isOffsetProtected(from, to, protectedSpans)) continue

    if (m[1] && m[2]) {
      if (!requireAll && !spacedTerms.has(m[2].toLowerCase())) continue
      matches.push({
        from,
        to,
        matched: m[0],
        replacement: `${m[1]} ${m[2]}`,
        ruleId: 'glossary-cjk-spacing',
        message: `Add space between CJK and "${m[2]}"`
      })
    } else if (m[3] && m[4]) {
      if (!requireAll && !spacedTerms.has(m[3].toLowerCase())) continue
      matches.push({
        from,
        to,
        matched: m[0],
        replacement: `${m[3]} ${m[4]}`,
        ruleId: 'glossary-cjk-spacing',
        message: `Add space between "${m[3]}" and CJK`
      })
    }
  }
  return matches
}

function applyRawMatches(text: string, sortedMatches: readonly RawGlossaryMatch[]): string {
  let out = text
  for (let i = sortedMatches.length - 1; i >= 0; i -= 1) {
    const item = sortedMatches[i]!
    out = out.slice(0, item.from) + item.replacement + out.slice(item.to)
  }
  return out
}

export function scanGlossaryIssues(markdown: string, config: GlossaryConfig): PreflightIssue[] {
  const text = markdown ?? ''
  if (!text || (!config.entries.length && !config.enforceCjkSpacing)) return []

  const protectedSpans = collectProtectedSpans(text)
  const termMatches = collectTermMatches(text, config, protectedSpans)
  const spacingMatches = collectCjkSpacingMatches(text, config, protectedSpans)

  const combined = [...termMatches, ...spacingMatches].sort((a, b) => a.from - b.from || b.to - a.to)
  const lineStarts = buildLineStartOffsets(text)

  return combined.map((entry, idx) => {
    const line = offsetToLineNumber(entry.from, lineStarts)
    return {
      id: `${entry.ruleId}:${line}:${idx + 1}`,
      severity: 'warning',
      ruleId: entry.ruleId,
      line,
      category: 'glossary',
      source: 'glossary-guard',
      target: entry.matched,
      replacement: entry.replacement,
      range: { from: entry.from, to: entry.to },
      fixable: true,
      message: entry.message
    }
  })
}

export function applyGlossaryReplacements(
  markdown: string,
  config: GlossaryConfig,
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

  let updated = markdown ?? ''
  let replacedCount = 0

  const termMatches = collectTermMatches(updated, config, collectProtectedSpans(updated))
  if (termMatches.length > 0) {
    if (!skipPlaintextSnapshot && guard.allowSnapshot !== false && typeof onBeforeMutateSnapshot === 'function') {
      onBeforeMutateSnapshot(markdown)
    }
    updated = applyRawMatches(updated, termMatches)
    replacedCount += termMatches.length
  }

  // Pass 2: CJK spacing normalization after canonical terms are normalized
  const spacingMatches = collectCjkSpacingMatches(updated, config, collectProtectedSpans(updated))
  if (spacingMatches.length > 0) {
    if (replacedCount === 0 && !skipPlaintextSnapshot && guard.allowSnapshot !== false && typeof onBeforeMutateSnapshot === 'function') {
      onBeforeMutateSnapshot(markdown)
    }
    // Note: if two adjacent matches share an ASCII or CJK token (e.g. "使用Inkiva和"), loop safely
    let passCount = 0
    while (passCount < 4) {
      const currentSpacing = collectCjkSpacingMatches(updated, config, collectProtectedSpans(updated))
      if (currentSpacing.length === 0) break
      const nonOverlapping: RawGlossaryMatch[] = []
      let lastTo = -1
      for (const m of currentSpacing) {
        if (m.from < lastTo) continue
        nonOverlapping.push(m)
        lastTo = m.to
      }
      if (nonOverlapping.length === 0) break
      updated = applyRawMatches(updated, nonOverlapping)
      replacedCount += nonOverlapping.length
      passCount += 1
    }
  }

  // Ensure CJK char check import stays useful if CJK check needed
  void CJK_CHAR_RE

  if (replacedCount === 0 || updated === markdown) {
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

  return {
    ok: true,
    markdown: updated,
    replacedCount,
    skipPlaintextSnapshot,
    forbidTempFiles,
    snapshotCreated: !skipPlaintextSnapshot && guard.allowSnapshot !== false && typeof onBeforeMutateSnapshot === 'function'
  }
}
