import type {
  CodeRunAPI,
  CodeRunBlockStatus,
  CodeRunErrorCode,
  CodeRunLanguage
} from '@shared/types/codeRun'
import type { CodeExecutionOutputsRegistry } from '@shared/types/contracts'

export interface CodeBlockStatusRecordInput {
  runId?: string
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
  collapsed?: boolean
}

export type CodeExecutionOutputsPort = CodeExecutionOutputsRegistry

export interface CodeRunExecutionOptions {
  cwd?: string | null
  timeoutMs: number
  maxOutputBytes: number
}

export interface CodeRunPluginConfig {
  bridge?: CodeRunAPI
  registry?: CodeExecutionOutputsRegistry
  isReadOnly?: () => boolean
}
