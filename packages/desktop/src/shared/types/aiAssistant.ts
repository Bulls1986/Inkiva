export const AI_ASSISTANT_CHANNELS = {
  getConfig: 'mt::ai::get-config',
  saveConfig: 'mt::ai::save-config',
  testConnection: 'mt::ai::test-connection',
  runAction: 'mt::ai::run-action',
  cancelRun: 'mt::ai::cancel-run'
} as const

export type AiProviderType = 'ollama' | 'openai-compatible'

export type AiActionType = 'polish' | 'translate' | 'summarize' | 'continue'

export type AiEncryptionMode = 'safeStorage' | 'plain-fallback' | 'none'

export type AiErrorCode =
  | 'DISABLED'
  | 'OFFLINE_BLOCKED'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'NETWORK'
  | 'AUTH'
  | 'HTTP'
  | 'EMPTY_RESPONSE'
  | 'INVALID_CONFIG'
  | 'INVALID_INPUT'

export interface AiAssistantConfigInput {
  enabled?: boolean
  provider: AiProviderType
  baseUrl: string
  model: string
  apiKey?: string
  clearApiKey?: boolean
  timeoutMs?: number
  linkAuthorship?: boolean
}

export interface AiAssistantSanitizedConfig {
  enabled: boolean
  provider: AiProviderType
  baseUrl: string
  model: string
  timeoutMs: number
  linkAuthorship: boolean
  hasApiKey: boolean
  maskedApiKey: string
  encryptionMode: AiEncryptionMode
}

export interface AiTestConnectionRequest {
  provider: AiProviderType
  baseUrl: string
  model?: string
  apiKey?: string
}

export interface AiTestConnectionResult {
  ok: boolean
  latencyMs: number
  models?: string[]
  errorCode?: AiErrorCode
  message?: string
}

export interface AiRunActionRequest {
  requestId: string
  action: AiActionType
  selectedText: string
  targetLanguage?: string
  customInstruction?: string
  documentContext?: string
}

export interface AiRunActionResult {
  ok: boolean
  requestId: string
  action: AiActionType
  resultText?: string
  model?: string
  durationMs: number
  aborted?: boolean
  errorCode?: AiErrorCode
  message?: string
}

export interface AiAssistantAPI {
  getConfig: () => Promise<AiAssistantSanitizedConfig>
  saveConfig: (input: AiAssistantConfigInput) => Promise<AiAssistantSanitizedConfig>
  testConnection: (request: AiTestConnectionRequest) => Promise<AiTestConnectionResult>
  runAction: (request: AiRunActionRequest) => Promise<AiRunActionResult>
  cancelRun: (requestId: string) => Promise<boolean>
}
