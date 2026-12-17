import { normalizeLf, sha256HexPure } from './sha256Pure'
import type {
  AiRuleFileDriftEntry,
  AiRuleFileInput,
  AiRuleToolKind,
  AiRulesDriftReport
} from '@shared/types/inlineReviewExt'

function detectAiRuleToolKind(filePath: string): AiRuleToolKind | 'unknown' {
  const lower = filePath.replace(/\\/g, '/').toLowerCase()
  const base = lower.split('/').pop() ?? lower
  if (base === 'agents.md') return 'agents'
  if (base === 'claude.md') return 'claude'
  if (base === '.cursorrules' || (lower.includes('.cursor/') && base.endsWith('.mdc'))) {
    return 'cursor'
  }
  if (base === 'copilot-instructions.md') return 'copilot'
  return 'unknown'
}

function extractRuleDirectives(content: string): string[] {
  const normalized = normalizeLf(content)
  const seen = new Set<string>()
  const directives: string[] = []
  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^#{1,6}\s+/.test(trimmed)) continue
    const cleaned = trimmed
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    directives.push(cleaned)
  }
  return directives
}

/**
 * Inspect cross-tool AI coding rule files (AGENTS.md / CLAUDE.md / .cursorrules / Copilot)
 * in strict read-only mode to surface semantic directive drift without mutating files.
 */
export function inspectAiRulesDrift(
  files: readonly AiRuleFileInput[],
  options?: { canonicalPath?: string }
): AiRulesDriftReport {
  if (files.length === 0) {
    return {
      canonicalPath: null,
      hasDrift: false,
      driftedFiles: [],
      entries: [],
      readOnlyVerified: true
    }
  }

  const parsed = files.map((file) => {
    const normalized = normalizeLf(file.content)
    const directives = extractRuleDirectives(normalized)
    return {
      path: file.path,
      kind: detectAiRuleToolKind(file.path),
      sha256: sha256HexPure(normalized),
      directives,
      directiveSet: new Set(directives)
    }
  })

  const canonical =
    (options?.canonicalPath ? parsed.find((f) => f.path === options.canonicalPath) : undefined) ??
    parsed.find((f) => f.kind === 'agents') ??
    parsed[0]

  const driftedFiles: string[] = []
  const entries: AiRuleFileDriftEntry[] = parsed.map((item) => {
    const missingDirectives = canonical.directives.filter((d) => !item.directiveSet.has(d))
    const extraDirectives = item.directives.filter((d) => !canonical.directiveSet.has(d))
    const matchesCanonical = missingDirectives.length === 0 && extraDirectives.length === 0
    if (!matchesCanonical) {
      driftedFiles.push(item.path)
    }
    return {
      path: item.path,
      kind: item.kind,
      sha256: item.sha256,
      ruleCount: item.directives.length,
      matchesCanonical,
      missingDirectives,
      extraDirectives
    }
  })

  return {
    canonicalPath: canonical.path,
    hasDrift: driftedFiles.length > 0,
    driftedFiles,
    entries,
    readOnlyVerified: true
  }
}
