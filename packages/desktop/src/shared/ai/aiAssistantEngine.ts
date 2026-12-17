import type {
  AiActionType,
  AiAssistantConfigInput,
  AiProviderType,
  AiRunActionRequest,
  AiTestConnectionRequest
} from '../types/aiAssistant'

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434'
export const DEFAULT_OLLAMA_MODEL = 'llama3.2'
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'
export const DEFAULT_AI_TIMEOUT_MS = 30_000
export const MIN_AI_TIMEOUT_MS = 5_000
export const MAX_AI_TIMEOUT_MS = 120_000
export const MAX_AI_SELECTION_CHARS = 32_000

export interface AiDiffRow {
  kind: 'same' | 'del' | 'add'
  text: string
}

export interface AiPromptPair {
  systemPrompt: string
  userPrompt: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export const clampAiTimeoutMs = (value?: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_AI_TIMEOUT_MS
  return Math.min(MAX_AI_TIMEOUT_MS, Math.max(MIN_AI_TIMEOUT_MS, Math.round(value)))
}

export const normalizeAiBaseUrl = (provider: AiProviderType, rawUrl?: string): string => {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) {
    return provider === 'ollama' ? DEFAULT_OLLAMA_BASE_URL : DEFAULT_OPENAI_BASE_URL
  }
  return trimmed.replace(/\/+$/, '')
}

export const isValidHttpEndpoint = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export const isLoopbackAiEndpoint = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return LOOPBACK_HOSTS.has(host)
  } catch {
    return false
  }
}

export const maskApiKey = (secret?: string | null): string => {
  const trimmed = typeof secret === 'string' ? secret.trim() : ''
  if (!trimmed) return ''
  if (trimmed.length <= 6) return '••••••'
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`
}

export const redactAiSecret = (text: string, secret?: string | null): string => {
  let output = typeof text === 'string' ? text : String(text ?? '')
  const trimmedSecret = typeof secret === 'string' ? secret.trim() : ''
  if (trimmedSecret.length > 0) {
    output = output.split(trimmedSecret).join('[REDACTED]')
  }
  output = output.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
  output = output.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-[REDACTED]')
  return output
}

export const buildAiPrompt = (input: {
  action: AiActionType
  selectedText: string
  targetLanguage?: string
  customInstruction?: string
}): AiPromptPair => {
  const text = input.selectedText.slice(0, MAX_AI_SELECTION_CHARS)
  const systemPrompt =
    'You are an editorial writing assistant inside Inkiva Markdown editor. ' +
    'Preserve existing Markdown structure, links, code spans, and terminology. ' +
    'Return ONLY the resulting Markdown text without conversational preamble or wrapping quotes.'

  const instruction = typeof input.customInstruction === 'string' ? input.customInstruction.trim() : ''
  const customSuffix = instruction ? `\n\nAdditional instruction: ${instruction}` : ''

  switch (input.action) {
    case 'polish':
      return {
        systemPrompt,
        userPrompt: `Polish clarity, grammar, and flow while keeping the original meaning and Markdown formatting:${customSuffix}\n\n${text}`
      }
    case 'translate': {
      const target = typeof input.targetLanguage === 'string' && input.targetLanguage.trim()
        ? input.targetLanguage.trim()
        : 'English'
      return {
        systemPrompt,
        userPrompt: `Translate the following Markdown text into ${target}, preserving Markdown syntax:${customSuffix}\n\n${text}`
      }
    }
    case 'summarize':
      return {
        systemPrompt,
        userPrompt: `Summarize the key points concisely in Markdown:${customSuffix}\n\n${text}`
      }
    case 'continue':
      return {
        systemPrompt,
        userPrompt: `Continue writing naturally in the same tone, language, and Markdown style. Return only the continuation or cohesive extension:${customSuffix}\n\n${text}`
      }
  }
}

export const buildAiDiffRows = (originalText: string, suggestedText: string): AiDiffRow[] => {
  const origLines = originalText.replace(/\r\n/g, '\n').split('\n')
  const nextLines = suggestedText.replace(/\r\n/g, '\n').split('\n')

  if (origLines.length === 1 && nextLines.length === 1) {
    if (origLines[0] === nextLines[0]) {
      return [{ kind: 'same', text: origLines[0] }]
    }
    const rows: AiDiffRow[] = []
    if (origLines[0].length > 0) rows.push({ kind: 'del', text: origLines[0] })
    if (nextLines[0].length > 0) rows.push({ kind: 'add', text: nextLines[0] })
    return rows
  }

  // LCS matrix for bounded interactive diff preview cards.
  const m = origLines.length
  const n = nextLines.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (origLines[i] === nextLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const rows: AiDiffRow[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (origLines[i] === nextLines[j]) {
      rows.push({ kind: 'same', text: origLines[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', text: origLines[i] })
      i++
    } else {
      rows.push({ kind: 'add', text: nextLines[j] })
      j++
    }
  }
  while (i < m) {
    rows.push({ kind: 'del', text: origLines[i] })
    i++
  }
  while (j < n) {
    rows.push({ kind: 'add', text: nextLines[j] })
    j++
  }
  return rows
}

export const computeAiAppliedMarkdown = (input: {
  beforeMarkdown: string
  originalText: string
  suggestedText: string
  mode: 'replace' | 'insert-below'
}): string | null => {
  const { beforeMarkdown, originalText, suggestedText, mode } = input
  if (!suggestedText) return null
  if (!originalText) {
    if (mode === 'insert-below') {
      const separator = beforeMarkdown.endsWith('\n') || beforeMarkdown.length === 0 ? '' : '\n\n'
      return `${beforeMarkdown}${separator}${suggestedText}`
    }
    return suggestedText
  }

  const idx = beforeMarkdown.indexOf(originalText)
  if (idx === -1) {
    // Try trimmed/normalized line-ending match before giving up.
    const trimmedOrig = originalText.trim()
    const trimIdx = trimmedOrig ? beforeMarkdown.indexOf(trimmedOrig) : -1
    if (trimIdx === -1) return null
    if (mode === 'replace') {
      return (
        beforeMarkdown.slice(0, trimIdx) +
        suggestedText +
        beforeMarkdown.slice(trimIdx + trimmedOrig.length)
      )
    }
    const endOfLine = beforeMarkdown.indexOf('\n', trimIdx + trimmedOrig.length)
    const insertAt = endOfLine === -1 ? beforeMarkdown.length : endOfLine
    const lineBreak = beforeMarkdown.includes('\r\n') ? '\r\n\r\n' : '\n\n'
    return `${beforeMarkdown.slice(0, insertAt)}${lineBreak}${suggestedText}${beforeMarkdown.slice(insertAt)}`
  }

  if (mode === 'replace') {
    return (
      beforeMarkdown.slice(0, idx) +
      suggestedText +
      beforeMarkdown.slice(idx + originalText.length)
    )
  }

  const endOfOriginal = idx + originalText.length
  const nextNewline = beforeMarkdown.indexOf('\n', endOfOriginal)
  const insertAt = nextNewline === -1 ? beforeMarkdown.length : nextNewline
  const lineBreak = beforeMarkdown.includes('\r\n') ? '\r\n\r\n' : '\n\n'
  return `${beforeMarkdown.slice(0, insertAt)}${lineBreak}${suggestedText}${beforeMarkdown.slice(insertAt)}`
}

export const toPlainAiConfigInput = (input: AiAssistantConfigInput): AiAssistantConfigInput => ({
  ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
  provider: input.provider === 'openai-compatible' ? 'openai-compatible' : 'ollama',
  baseUrl: String(input.baseUrl ?? ''),
  model: String(input.model ?? ''),
  ...(typeof input.apiKey === 'string' ? { apiKey: input.apiKey } : {}),
  ...(input.clearApiKey === true ? { clearApiKey: true } : {}),
  ...(typeof input.timeoutMs === 'number' ? { timeoutMs: input.timeoutMs } : {}),
  ...(typeof input.linkAuthorship === 'boolean' ? { linkAuthorship: input.linkAuthorship } : {})
})

export const toPlainAiTestRequest = (request: AiTestConnectionRequest): AiTestConnectionRequest => ({
  provider: request.provider === 'openai-compatible' ? 'openai-compatible' : 'ollama',
  baseUrl: String(request.baseUrl ?? ''),
  ...(typeof request.model === 'string' ? { model: request.model } : {}),
  ...(typeof request.apiKey === 'string' ? { apiKey: request.apiKey } : {})
})

export const toPlainAiRunRequest = (request: AiRunActionRequest): AiRunActionRequest => ({
  requestId: String(request.requestId),
  action: request.action,
  selectedText: String(request.selectedText ?? ''),
  ...(typeof request.targetLanguage === 'string' ? { targetLanguage: request.targetLanguage } : {}),
  ...(typeof request.customInstruction === 'string'
    ? { customInstruction: request.customInstruction }
    : {}),
  ...(typeof request.documentContext === 'string' ? { documentContext: request.documentContext } : {})
})
