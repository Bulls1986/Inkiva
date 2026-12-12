export type AgentSpecKind = 'agents' | 'claude' | 'skill' | 'cursorrules'

export type AgentLintSeverity = 'error' | 'warning' | 'info'

export interface AgentLintDiagnostic {
  id: string
  ruleId:
    | 'token-budget'
    | 'skill-frontmatter'
    | 'broken-relative-route'
    | 'duplicate-heading'
    | 'conflicting-directive'
    | 'structure-completeness'
  severity: AgentLintSeverity
  messageKey: string
  messageParams?: Record<string, string | number>
  defaultMessage: string
  line: number
  target?: string
}

export interface AgentLintInput {
  filePathOrName: string | null | undefined
  markdown: string
  routeExistsMap?: Record<string, boolean>
}

export interface AgentLintResult {
  isAgentSpec: boolean
  kind: AgentSpecKind | null
  fileName: string
  tokens: number
  lines: number
  errorCount: number
  warningCount: number
  infoCount: number
  diagnostics: AgentLintDiagnostic[]
  relativeRoutes: string[]
}
