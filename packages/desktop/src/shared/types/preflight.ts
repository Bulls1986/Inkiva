export const PREFLIGHT_CHANNELS = {
  checkLocalTargets: 'preflight:check-local-targets'
} as const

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

export interface PreflightHeadingFixMeta {
  prevLevel: number
  currentLevel: number
  suggestedLevel: number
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
  fixable: boolean
  fixMeta?: PreflightHeadingFixMeta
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
