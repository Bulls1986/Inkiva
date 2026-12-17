export const PREFLIGHT_CHANNELS = {
  checkLocalTargets: 'preflight:check-local-targets'
} as const

import type { StyleLintCategory } from './styleLinter'

export const PREFLIGHT_BASE64_THRESHOLD_BYTES = 512 * 1024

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
  category?: StyleLintCategory
  startLine?: number
  endLine?: number
  startColumn?: number
  endColumn?: number
  matchedText?: string
  ignoreKey?: string
  message?: string
  suggestion?: string
}

export interface PreflightReport {
  errors: PreflightIssue[]
  warnings: PreflightIssue[]
  issues: PreflightIssue[]
  localTargets: string[]
  checkedAt: number
}

export interface PreflightLocalTargetCheckRequest {
  baseFilePath: string | null
  workspaceRoot?: string | null
  targets: string[]
}

export type PreflightLocalTargetCheckResult = Record<string, boolean>
