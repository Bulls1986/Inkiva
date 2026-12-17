export type CodeRunLanguage = 'python' | 'bash' | 'sh' | 'node'

export const CODE_RUN_CHANNELS = {
  probe: 'mt::code-run::probe',
  execute: 'mt::code-run::execute',
  abort: 'mt::code-run::abort'
} as const

export const CODE_RUN_DEFAULT_TIMEOUT_SECONDS = 15
export const CODE_RUN_MIN_TIMEOUT_SECONDS = 1
export const CODE_RUN_MAX_TIMEOUT_SECONDS = 120
export const CODE_RUN_DEFAULT_MAX_OUTPUT_KB = 64
export const CODE_RUN_MIN_OUTPUT_KB = 4
export const CODE_RUN_MAX_OUTPUT_KB = 1024

export interface CodeRunRuntimeStatus {
  language: CodeRunLanguage
  available: boolean
  executablePath: string | null
}

export interface CodeRunProbeResponse {
  runtimes: CodeRunRuntimeStatus[]
}

export interface CodeRunExecuteRequest {
  runId: string
  tabId: string
  blockId: string
  language: CodeRunLanguage
  code: string
  cwd?: string | null
  timeoutMs?: number
  maxOutputBytes?: number
}

export type CodeRunErrorCode =
  | 'cli-missing'
  | 'timeout'
  | 'aborted'
  | 'output-limit'
  | 'permission'
  | 'nonzero-exit'
  | 'disabled'
  | 'unsupported-language'
  | 'unknown'

export interface CodeRunExecuteResult {
  ok: boolean
  runId: string
  tabId: string
  blockId: string
  language: CodeRunLanguage
  stdout: string
  stderr: string
  exitCode: number | null
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  errorCode?: CodeRunErrorCode
  message?: string
}

export interface CodeRunAbortRequest {
  runId: string
}

export type CodeRunBlockStatus = 'idle' | 'running' | 'success' | 'error' | 'timeout' | 'aborted'

export interface CodeRunBlockRecord {
  runId: string
  tabId: string
  blockId: string
  language: CodeRunLanguage
  status: CodeRunBlockStatus
  stdout: string
  stderr: string
  exitCode: number | null
  durationMs: number
  truncated: boolean
  errorCode?: CodeRunErrorCode
  message?: string
  updatedAt: number
  collapsed: boolean
}

export interface ExecutableCodeBlock {
  blockId: string
  language: CodeRunLanguage
  rawLanguage: string
  blockIndex: number
  startLine: number
  endLine: number
  code: string
}

export interface CodeRunAPI {
  probe(refresh?: boolean): Promise<CodeRunProbeResponse>
  execute(request: CodeRunExecuteRequest): Promise<CodeRunExecuteResult>
  abort(request: CodeRunAbortRequest): Promise<boolean>
}

export function clampCodeRunTimeoutSeconds(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return CODE_RUN_DEFAULT_TIMEOUT_SECONDS
  return Math.min(
    CODE_RUN_MAX_TIMEOUT_SECONDS,
    Math.max(CODE_RUN_MIN_TIMEOUT_SECONDS, Math.round(num))
  )
}

export function clampCodeRunMaxOutputKb(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return CODE_RUN_DEFAULT_MAX_OUTPUT_KB
  return Math.min(
    CODE_RUN_MAX_OUTPUT_KB,
    Math.max(CODE_RUN_MIN_OUTPUT_KB, Math.round(num))
  )
}

export function toPlainCodeRunExecuteRequest(
  request: CodeRunExecuteRequest
): CodeRunExecuteRequest {
  const plain: CodeRunExecuteRequest = {
    runId: String(request.runId ?? ''),
    tabId: String(request.tabId ?? ''),
    blockId: String(request.blockId ?? ''),
    language: String(request.language ?? 'python') as CodeRunLanguage,
    code: String(request.code ?? '')
  }
  if (typeof request.cwd === 'string' && request.cwd.trim()) {
    plain.cwd = request.cwd
  } else if (request.cwd === null) {
    plain.cwd = null
  }
  if (typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)) {
    plain.timeoutMs = request.timeoutMs
  }
  if (typeof request.maxOutputBytes === 'number' && Number.isFinite(request.maxOutputBytes)) {
    plain.maxOutputBytes = request.maxOutputBytes
  }
  return plain
}

export function toPlainCodeRunAbortRequest(
  request: CodeRunAbortRequest
): CodeRunAbortRequest {
  return {
    runId: String(request.runId ?? '')
  }
}
