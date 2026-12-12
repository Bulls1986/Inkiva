import { estimateTokensHeuristic, parseOutlineWithLines } from '@inkiva/doc-core'
import type {
  AgentLintDiagnostic,
  AgentLintInput,
  AgentLintResult,
  AgentSpecKind
} from './types'

export const TOKEN_WARNING_THRESHOLD = 4000
export const TOKEN_ERROR_THRESHOLD = 8000
export const LINE_WARNING_THRESHOLD = 300

const AGENT_SPEC_BASENAME_MAP: Record<string, AgentSpecKind> = {
  'agents.md': 'agents',
  'claude.md': 'claude',
  'skill.md': 'skill',
  '.cursorrules': 'cursorrules'
}

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/
const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g
const RELATIVE_PATH_TOKEN_RE =
  /(?:^|[\s`("'])((?:\.\.?\/|scripts\/|docs\/|packages\/|src\/|\.github\/)[a-zA-Z0-9_./-]+)(?=$|[\s`)"',:;])/g
const EXTERNAL_URL_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|#)/

export interface RelativeRouteReference {
  target: string
  line: number
  isMarkdownLink: boolean
}

function getBaseName(filePathOrName: string | null | undefined): string {
  if (!filePathOrName || typeof filePathOrName !== 'string') return ''
  const normalized = filePathOrName.replace(/\\/g, '/').trim()
  if (!normalized) return ''
  const lastSlash = normalized.lastIndexOf('/')
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized
}

export function detectAgentSpecKind(filePathOrName: string | null | undefined): AgentSpecKind | null {
  const baseName = getBaseName(filePathOrName).toLowerCase()
  if (!baseName) return null
  return AGENT_SPEC_BASENAME_MAP[baseName] ?? null
}

export function isAgentSpecFilename(filePathOrName: string | null | undefined): boolean {
  return detectAgentSpecKind(filePathOrName) !== null
}

function normalizeRelativeTarget(rawTarget: string): string | null {
  let target = rawTarget.trim()
  if (target.startsWith('<') && target.endsWith('>')) {
    target = target.slice(1, -1).trim()
  }
  if (!target || EXTERNAL_URL_RE.test(target)) return null
  const clean = target.split(/[?#]/, 1)[0].trim()
  if (!clean || EXTERNAL_URL_RE.test(clean) || clean.startsWith('/')) return null
  return clean
}

export function extractRelativeRouteReferences(markdown: string): RelativeRouteReference[] {
  if (!markdown) return []
  const lines = markdown.split(/\r?\n/)
  const refs: RelativeRouteReference[] = []
  const seenTargets = new Set<string>()
  let activeFence: { char: string; len: number } | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const lineNum = i + 1
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const char = marker[0]
      if (!activeFence) {
        activeFence = { char, len: marker.length }
        continue
      }
      if (activeFence.char === char && marker.length >= activeFence.len) {
        activeFence = null
        continue
      }
    }
    if (activeFence) continue

    MARKDOWN_LINK_RE.lastIndex = 0
    let linkMatch: RegExpExecArray | null
    while ((linkMatch = MARKDOWN_LINK_RE.exec(line)) !== null) {
      const normalized = normalizeRelativeTarget(linkMatch[1])
      if (normalized && !seenTargets.has(normalized)) {
        seenTargets.add(normalized)
        refs.push({ target: normalized, line: lineNum, isMarkdownLink: true })
      }
    }

    RELATIVE_PATH_TOKEN_RE.lastIndex = 0
    let pathMatch: RegExpExecArray | null
    while ((pathMatch = RELATIVE_PATH_TOKEN_RE.exec(line)) !== null) {
      const normalized = normalizeRelativeTarget(pathMatch[1])
      if (normalized && !seenTargets.has(normalized)) {
        seenTargets.add(normalized)
        refs.push({ target: normalized, line: lineNum, isMarkdownLink: false })
      }
    }
  }

  return refs
}

function parseLeadingYamlFrontmatter(
  markdown: string
): { found: boolean; fields: Record<string, string>; endLine: number } {
  const lines = markdown.split(/\r?\n/)
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return { found: false, fields: {}, endLine: 1 }
  }
  let endIndex = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      endIndex = i
      break
    }
  }
  if (endIndex === -1) {
    return { found: false, fields: {}, endLine: 1 }
  }

  const fields: Record<string, string> = {}
  for (let i = 1; i < endIndex; i++) {
    const line = lines[i]
    const sep = line.indexOf(':')
    if (sep <= 0) continue
    const key = line.slice(0, sep).trim()
    let val = line.slice(sep + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim()
    }
    fields[key] = val
  }
  return { found: true, fields, endLine: endIndex + 1 }
}

function checkSkillFrontmatter(markdown: string, diagnostics: AgentLintDiagnostic[]): void {
  const fm = parseLeadingYamlFrontmatter(markdown)
  if (!fm.found) {
    diagnostics.push({
      id: 'skill-frontmatter-missing',
      ruleId: 'skill-frontmatter',
      severity: 'error',
      messageKey: 'agentsLint.rules.skillFrontmatterMissing',
      defaultMessage: 'SKILL.md must start with YAML frontmatter containing "name" and "description".',
      line: 1
    })
    return
  }

  for (const field of ['name', 'description'] as const) {
    const value = fm.fields[field]
    if (!value || value.length === 0) {
      diagnostics.push({
        id: `skill-frontmatter-${field}`,
        ruleId: 'skill-frontmatter',
        severity: 'error',
        messageKey: 'agentsLint.rules.skillFrontmatterField',
        messageParams: { field },
        defaultMessage: `SKILL.md frontmatter requires a non-empty "${field}" field.`,
        line: 1
      })
    }
  }
}

function checkDuplicateHeadings(markdown: string, diagnostics: AgentLintDiagnostic[]): void {
  const outline = parseOutlineWithLines(markdown)
  const seen = new Map<string, number>()

  for (const item of outline) {
    if (item.level > 2) continue
    const key = item.title.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!key) continue
    const firstLine = seen.get(key)
    if (firstLine !== undefined) {
      diagnostics.push({
        id: `dup-heading-${item.startLine}`,
        ruleId: 'duplicate-heading',
        severity: 'warning',
        messageKey: 'agentsLint.rules.duplicateHeading',
        messageParams: { heading: item.title, firstLine },
        defaultMessage: `Duplicate heading "${item.title}" (first defined on line ${firstLine}).`,
        line: item.startLine
      })
    } else {
      seen.set(key, item.startLine)
    }
  }
}

function checkConflictingDirectives(markdown: string, diagnostics: AgentLintDiagnostic[]): void {
  const lines = markdown.split(/\r?\n/)
  let activeFence: { char: string; len: number } | null = null
  const conflictPairs: Array<[RegExp, RegExp]> = [
    [/\balways\b/i, /\bnever\b/i],
    [/\bmust\b/i, /\bmust\s+not\b/i],
    [/必须/, /禁止/]
  ]

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const char = marker[0]
      if (!activeFence) {
        activeFence = { char, len: marker.length }
        continue
      }
      if (activeFence.char === char && marker.length >= activeFence.len) {
        activeFence = null
        continue
      }
    }
    if (activeFence) continue

    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    for (const [posRe, negRe] of conflictPairs) {
      if (posRe.test(trimmed) && negRe.test(trimmed)) {
        diagnostics.push({
          id: `conflict-directive-${i + 1}`,
          ruleId: 'conflicting-directive',
          severity: 'warning',
          messageKey: 'agentsLint.rules.conflictingDirective',
          messageParams: { line: i + 1 },
          defaultMessage: `Line ${i + 1} contains potentially conflicting absolute directives.`,
          line: i + 1
        })
        break
      }
    }
  }
}

function checkStructureCompleteness(
  kind: AgentSpecKind,
  markdown: string,
  diagnostics: AgentLintDiagnostic[]
): void {
  if (kind !== 'agents' && kind !== 'claude') return
  const lower = markdown.toLowerCase()
  const missing: string[] = []
  if (!/(role|overview|purpose|职责|角色|定位)/.test(lower)) {
    missing.push('Role/Overview')
  }
  if (!/(boundar|constraint|rule|never|禁止|边界|红线)/.test(lower)) {
    missing.push('Boundaries')
  }
  if (!/(test|verify|verification|command|lint|typecheck|验证|测试)/.test(lower)) {
    missing.push('Verification')
  }

  if (missing.length > 0) {
    diagnostics.push({
      id: 'structure-completeness',
      ruleId: 'structure-completeness',
      severity: 'info',
      messageKey: 'agentsLint.rules.structureCompleteness',
      messageParams: { sections: missing.join(', ') },
      defaultMessage: `Consider adding explicit sections for: ${missing.join(', ')}.`,
      line: 1
    })
  }
}

export function lintAgentSpecDocument(input: AgentLintInput): AgentLintResult {
  const fileName = getBaseName(input.filePathOrName)
  const kind = detectAgentSpecKind(input.filePathOrName)
  const markdown = input.markdown ?? ''
  const tokenEstimate = estimateTokensHeuristic(markdown)
  const tokens = tokenEstimate.tokens
  const lines = tokenEstimate.breakdown.lineCount

  if (!kind) {
    return {
      isAgentSpec: false,
      kind: null,
      fileName,
      tokens,
      lines,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      diagnostics: [],
      relativeRoutes: []
    }
  }

  const diagnostics: AgentLintDiagnostic[] = []

  // 1. Token / line budget guard
  if (tokens > TOKEN_ERROR_THRESHOLD) {
    diagnostics.push({
      id: 'token-budget-error',
      ruleId: 'token-budget',
      severity: 'error',
      messageKey: 'agentsLint.rules.tokenBudgetError',
      messageParams: { tokens, threshold: TOKEN_ERROR_THRESHOLD },
      defaultMessage: `Document exceeds ${TOKEN_ERROR_THRESHOLD} tokens (~${tokens} tokens), which risks context bloat.`,
      line: 1
    })
  } else if (tokens > TOKEN_WARNING_THRESHOLD || lines > LINE_WARNING_THRESHOLD) {
    diagnostics.push({
      id: 'token-budget-warning',
      ruleId: 'token-budget',
      severity: 'warning',
      messageKey: 'agentsLint.rules.tokenBudgetWarning',
      messageParams: { tokens, lines },
      defaultMessage: `Document is large (~${tokens} tokens, ${lines} lines); keep agent specs concise.`,
      line: 1
    })
  }

  // 2. SKILL.md YAML frontmatter contract
  if (kind === 'skill') {
    checkSkillFrontmatter(markdown, diagnostics)
  }

  // 3. Relative route references & broken links
  const refs = extractRelativeRouteReferences(markdown)
  const relativeRoutes = refs.map((r) => r.target)
  if (input.routeExistsMap) {
    for (const ref of refs) {
      if (input.routeExistsMap[ref.target] === false) {
        diagnostics.push({
          id: `broken-route-${ref.line}-${ref.target}`,
          ruleId: 'broken-relative-route',
          severity: ref.isMarkdownLink ? 'error' : 'warning',
          messageKey: 'agentsLint.rules.brokenRelativeRoute',
          messageParams: { target: ref.target },
          defaultMessage: `Relative path target not found: ${ref.target}`,
          line: ref.line,
          target: ref.target
        })
      }
    }
  }

  // 4. Duplicate headings & conflicting directives
  checkDuplicateHeadings(markdown, diagnostics)
  checkConflictingDirectives(markdown, diagnostics)

  // 5. Structure completeness hint
  checkStructureCompleteness(kind, markdown, diagnostics)

  let errorCount = 0
  let warningCount = 0
  let infoCount = 0
  for (const d of diagnostics) {
    if (d.severity === 'error') errorCount++
    else if (d.severity === 'warning') warningCount++
    else infoCount++
  }

  return {
    isAgentSpec: true,
    kind,
    fileName,
    tokens,
    lines,
    errorCount,
    warningCount,
    infoCount,
    diagnostics,
    relativeRoutes
  }
}
