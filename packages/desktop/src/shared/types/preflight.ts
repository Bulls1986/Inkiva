export const PREFLIGHT_CHANNELS = {
  checkLocalTargets: 'preflight:check-local-targets',
  loadGlossary: 'preflight:load-glossary'
} as const

import type { StyleLintCategory } from './styleLinter'

export const PREFLIGHT_BASE64_THRESHOLD_BYTES = 512 * 1024
export const PREFLIGHT_PIPELINE_MAX_TIMEOUT_MS = 1000

export type PreflightSeverity = 'error' | 'warning'

export type PreflightRuleId =
  | 'missing-local-image'
  | 'broken-local-link'
  | 'unclosed-code-fence'
  | 'unclosed-math-block'
  | 'heading-level-skip'
  | 'empty-link-target'
  | 'oversized-base64-image'
  | 'excessive-blank-lines'
  | 'mixed-list-markers'
  | 'trailing-whitespace'
  | 'style-long-sentence'
  | 'style-repetition'
  | 'style-ai-ism'
  | 'unlocalized-remote-image'
  | 'sensitive-secret'
  | 'sensitive-pii'
  | 'glossary-term'
  | 'glossary-cjk-spacing'

export type PreflightIssueCategory =
  | 'integrity'
  | 'formatting'
  | 'security'
  | 'glossary'
  | 'style'

export interface PreflightTextRange {
  from: number
  to: number
}

export interface PreflightHeadingFixMeta {
  prevLevel: number
  currentLevel: number
  suggestedLevel: number
}

export interface PreflightListMarkerFixMeta {
  expectedMarker: '-' | '*' | '+'
  actualMarker: '-' | '*' | '+'
}

export interface PreflightIssue {
  id: string
  severity: PreflightSeverity
  ruleId: PreflightRuleId
  /** 1-based line number */
  line: number
  target?: string
  linkText?: string
  sizeKb?: number
  blankLineCount?: number
  fixable: boolean
  fixMeta?: PreflightHeadingFixMeta
  listFixMeta?: PreflightListMarkerFixMeta
  category?: PreflightIssueCategory | StyleLintCategory
  source?: string
  startLine?: number
  endLine?: number
  startColumn?: number
  endColumn?: number
  matchedText?: string
  ignoreKey?: string
  message?: string
  suggestion?: string
  maskedPreview?: string
  replacement?: string
  range?: PreflightTextRange
}

export interface PreflightReport {
  errors: PreflightIssue[]
  warnings: PreflightIssue[]
  issues: PreflightIssue[]
  localTargets: string[]
  checkedAt: number
}

export type PreflightCheckerStatus = 'completed' | 'skipped-timeout' | 'error'

export interface PreflightCheckerRunResult {
  checkerId: string
  status: PreflightCheckerStatus
  durationMs: number
  issues: PreflightIssue[]
  errorMessage?: string
}

export interface PreflightPipelineReport extends PreflightReport {
  checkerResults: PreflightCheckerRunResult[]
  timedOutCheckers: string[]
  timedOut: boolean
  totalDurationMs: number
  redactedSummary: {
    secretCount: number
    piiCount: number
    fixableCount: number
  }
}

export interface GlossaryRuleEntry {
  term: string
  aliases?: string[]
  caseSensitive?: boolean
  requireCjkSpacing?: boolean
  description?: string
}

export interface GlossaryConfig {
  enforceCjkSpacing?: boolean
  entries: GlossaryRuleEntry[]
}

export interface PreflightLoadGlossaryRequest {
  baseFilePath: string | null
  workspaceRoot?: string | null
}

export interface PreflightLoadGlossaryResult {
  found: boolean
  path: string | null
  config: GlossaryConfig
  error?: string
}

export interface PreflightWriteGuardContext {
  isEncryptedDocument?: boolean
  isReadOnly?: boolean
  allowSnapshot?: boolean
}

export interface PreflightRedactActionResult {
  ok: boolean
  reason?: 'read-only' | 'no-changes'
  markdown: string
  replacedCount: number
  skipPlaintextSnapshot: boolean
  forbidTempFiles: boolean
  snapshotCreated: boolean
}

export interface TokenDietOptions {
  stripBase64Images?: boolean
  stripHtmlComments?: boolean
  stripRedundantHtml?: boolean
  collapseBlankLines?: boolean
}

export interface TokenDietResult {
  originalMarkdown: string
  optimizedMarkdown: string
  beforeTokens: number
  afterTokens: number
  savedTokens: number
  savedPercent: number
  strippedBase64Count: number
  strippedCommentCount: number
  strippedHtmlTagCount: number
}

export interface PreflightLocalTargetCheckRequest {
  baseFilePath: string | null
  workspaceRoot?: string | null
  targets: string[]
}

export type PreflightLocalTargetCheckResult = Record<string, boolean>

export function toPlainPreflightLoadGlossaryRequest(
  request: PreflightLoadGlossaryRequest
): PreflightLoadGlossaryRequest {
  return {
    baseFilePath: typeof request?.baseFilePath === 'string' && request.baseFilePath.trim()
      ? request.baseFilePath
      : null,
    workspaceRoot: typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()
      ? request.workspaceRoot
      : null
  }
}
