export const LANGUAGETOOL_PLUGIN_ID = 'languagetool'
export const LANGUAGETOOL_SERVICE_NAME = 'languagetool'
export const LANGUAGETOOL_DEFAULT_ENDPOINT = 'http://127.0.0.1:8081/v2/check'
export const LANGUAGETOOL_DEFAULT_LANGUAGE = 'auto'
export const LANGUAGETOOL_DEFAULT_DEBOUNCE_MS = 850
export const LANGUAGETOOL_MAX_REPLACEMENTS = 5

export const LANGUAGETOOL_CHANNELS = {
  checkText: 'mt::languagetool::check-text',
  testConnection: 'mt::languagetool::test-connection'
} as const

export type LanguagetoolErrorCode =
  | 'OFFLINE_BLOCKED'
  | 'INVALID_URL'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'
  | 'PLUGIN_DISABLED'

export interface LanguagetoolReplacementOption {
  value: string
}

export interface LanguagetoolRuleInfo {
  id: string
  description?: string
  issueType?: string
  category?: {
    id: string
    name: string
  }
}

export interface LanguagetoolRawMatch {
  message: string
  shortMessage?: string
  offset: number
  length: number
  replacements?: LanguagetoolReplacementOption[]
  rule?: LanguagetoolRuleInfo
}

export interface LanguagetoolCheckRequest {
  endpoint: string
  language: string
  text: string
  timeoutMs?: number
}

export interface LanguagetoolCheckResponse {
  ok: boolean
  code?: LanguagetoolErrorCode
  statusCode?: number
  latencyMs?: number
  error?: string
  matches: LanguagetoolRawMatch[]
}

export interface LanguagetoolTestConnectionRequest {
  endpoint: string
  language: string
  timeoutMs?: number
}

export interface LanguagetoolTestConnectionResponse {
  ok: boolean
  code?: LanguagetoolErrorCode
  statusCode?: number
  latencyMs?: number
  isLoopback?: boolean
  error?: string
}

export interface LanguagetoolDiagnostic {
  id: string
  ruleId: string
  categoryId: string
  categoryName: string
  issueType: string
  severity: 'error' | 'warning'
  message: string
  shortMessage?: string
  replacements: string[]
  startOffset: number
  endOffset: number
  startLine: number
  endLine: number
  startColumn: number
  endColumn: number
  matchedText: string
}

export type LanguagetoolRuntimeStatus =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'ready'
  | 'offline-blocked'
  | 'unreachable'
  | 'error'
