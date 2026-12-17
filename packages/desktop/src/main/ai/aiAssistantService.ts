import log from 'electron-log'
import {
  buildAiPrompt,
  clampAiTimeoutMs,
  isLoopbackAiEndpoint,
  isValidHttpEndpoint,
  normalizeAiBaseUrl,
  redactAiSecret
} from '@shared/ai/aiAssistantEngine'
import type {
  AiAssistantConfigInput,
  AiAssistantSanitizedConfig,
  AiErrorCode,
  AiProviderType,
  AiRunActionRequest,
  AiRunActionResult,
  AiTestConnectionRequest,
  AiTestConnectionResult
} from '@shared/types/aiAssistant'
import {
  getAiAssistantConfigStore,
  type AiAssistantConfigStore
} from './aiAssistantConfigStore'

export interface AiAssistantServiceDeps {
  configStore?: AiAssistantConfigStore
  fetchImpl?: typeof fetch
  getOfflineMode?: () => boolean
  getFeatureEnabled?: () => boolean | undefined
  logError?: (message: string) => void
}

const buildOpenAiUrl = (baseUrl: string, suffix: '/models' | '/chat/completions'): string => {
  const clean = baseUrl.replace(/\/+$/, '')
  if (clean.endsWith('/v1')) return `${clean}${suffix}`
  return `${clean}/v1${suffix}`
}

const classifyHttpErrorCode = (status: number): AiErrorCode => {
  if (status === 401 || status === 403) return 'AUTH'
  return 'HTTP'
}

const isAbortError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  return (error as { name?: unknown }).name === 'AbortError'
}

export const createAiAssistantService = (deps: AiAssistantServiceDeps = {}) => {
  const configStore = deps.configStore ?? getAiAssistantConfigStore()
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const getOfflineMode = deps.getOfflineMode ?? (() => false)
  const logError = deps.logError ?? ((msg: string) => log.error(msg))

  const activeRuns = new Map<string, { controller: AbortController; reason: 'user' | 'timeout' }>()

  const getSanitizedConfig = async(): Promise<AiAssistantSanitizedConfig> => {
    const config = await configStore.getSanitizedConfig()
    const prefEnabled = deps.getFeatureEnabled?.()
    if (typeof prefEnabled === 'boolean') {
      return { ...config, enabled: prefEnabled }
    }
    return config
  }

  const saveConfig = async(input: AiAssistantConfigInput): Promise<AiAssistantSanitizedConfig> => {
    return configStore.saveConfig(input)
  }

  const testConnection = async(request: AiTestConnectionRequest): Promise<AiTestConnectionResult> => {
    const startedAt = Date.now()
    const provider: AiProviderType =
      request.provider === 'openai-compatible' ? 'openai-compatible' : 'ollama'
    const baseUrl = normalizeAiBaseUrl(provider, request.baseUrl)
    if (!isValidHttpEndpoint(baseUrl)) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: 'INVALID_CONFIG',
        message: 'Invalid base URL. Use an http:// or https:// endpoint.'
      }
    }

    const runtime = await configStore.getRuntimeConfig()
    const effectiveApiKey =
      typeof request.apiKey === 'string' && request.apiKey.trim().length > 0
        ? request.apiKey.trim()
        : runtime.apiKey

    if (getOfflineMode() && !isLoopbackAiEndpoint(baseUrl)) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: 'OFFLINE_BLOCKED',
        message:
          'Offline mode (blockRemoteImages) blocks remote AI endpoints. Use a local loopback endpoint such as http://127.0.0.1:11434.'
      }
    }

    if (typeof fetchImpl !== 'function') {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: 'NETWORK',
        message: 'Fetch runtime is unavailable.'
      }
    }

    const controller = new AbortController()
    const timeoutMs = clampAiTimeoutMs(runtime.timeoutMs)
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 15_000))

    try {
      const targetUrl =
        provider === 'ollama'
          ? `${baseUrl}/api/tags`
          : buildOpenAiUrl(baseUrl, '/models')
      const headers: Record<string, string> = {}
      if (provider === 'openai-compatible' && effectiveApiKey) {
        headers.Authorization = `Bearer ${effectiveApiKey}`
      }

      const response = await fetchImpl(targetUrl, {
        method: 'GET',
        headers,
        signal: controller.signal
      })

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '')
        const redacted = redactAiSecret(`HTTP ${response.status} ${bodyText}`, effectiveApiKey)
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          errorCode: classifyHttpErrorCode(response.status),
          message: redacted.slice(0, 240)
        }
      }

      const json = (await response.json().catch(() => ({}))) as {
        models?: Array<{ name?: string }>
        data?: Array<{ id?: string }>
      }
      const models =
        provider === 'ollama'
          ? (json.models ?? [])
            .map((m) => m.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0)
          : (json.data ?? [])
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)

      return {
        ok: true,
        latencyMs: Math.max(1, Date.now() - startedAt),
        models: models.slice(0, 40)
      }
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error)
      const safeMessage = redactAiSecret(rawMessage, effectiveApiKey)
      logError(`[ai-assistant] testConnection failed: ${safeMessage}`)
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        errorCode: isAbortError(error) ? 'TIMEOUT' : 'NETWORK',
        message: safeMessage
      }
    } finally {
      clearTimeout(timer)
    }
  }

  const cancelRun = (requestId: string): boolean => {
    const entry = activeRuns.get(requestId)
    if (!entry) return false
    entry.reason = 'user'
    entry.controller.abort()
    return true
  }

  const runAction = async(request: AiRunActionRequest): Promise<AiRunActionResult> => {
    const startedAt = Date.now()

    // Register AbortController synchronously before any await so an immediate cancelRun()
    // always catches in-flight startup or config hydration.
    cancelRun(request.requestId)
    const controller = new AbortController()
    const runRecord = { controller, reason: 'user' as 'user' | 'timeout' }
    activeRuns.set(request.requestId, runRecord)

    let resolvedApiKey = ''
    try {
      const runtime = await configStore.getRuntimeConfig()
      resolvedApiKey = runtime.apiKey
      if (controller.signal.aborted) {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: Date.now() - startedAt,
          aborted: true,
          errorCode: 'ABORTED',
          message: 'AI request cancelled.'
        }
      }

      const featureEnabled = deps.getFeatureEnabled?.() ?? runtime.enabled
      if (!featureEnabled) {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: 0,
          errorCode: 'DISABLED',
          message: 'AI Assistant is turned off.'
        }
      }

      const selectedText = typeof request.selectedText === 'string' ? request.selectedText.trim() : ''
      if (!selectedText) {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: 0,
          errorCode: 'INVALID_INPUT',
          message: 'No text selected.'
        }
      }

      const baseUrl = normalizeAiBaseUrl(runtime.provider, runtime.baseUrl)
      if (!isValidHttpEndpoint(baseUrl)) {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: 0,
          errorCode: 'INVALID_CONFIG',
          message: 'Invalid AI endpoint URL.'
        }
      }

      if (getOfflineMode() && !isLoopbackAiEndpoint(baseUrl)) {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: Date.now() - startedAt,
          errorCode: 'OFFLINE_BLOCKED',
          message:
            'Offline mode blocks remote AI endpoints; switch to local Ollama (127.0.0.1) or disable strict offline mode.'
        }
      }

      if (typeof fetchImpl !== 'function') {
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: Date.now() - startedAt,
          errorCode: 'NETWORK',
          message: 'Fetch runtime is unavailable.'
        }
      }

      const timeoutMs = clampAiTimeoutMs(runtime.timeoutMs)
      const timer = setTimeout(() => {
        runRecord.reason = 'timeout'
        controller.abort()
      }, timeoutMs)

      try {
        const prompt = buildAiPrompt({
          action: request.action,
          selectedText: request.selectedText,
          targetLanguage: request.targetLanguage,
          customInstruction: request.customInstruction
        })

        const isOllama = runtime.provider === 'ollama'
        const targetUrl = isOllama
          ? `${baseUrl}/api/chat`
          : buildOpenAiUrl(baseUrl, '/chat/completions')

        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        }
        if (!isOllama && runtime.apiKey) {
          headers.Authorization = `Bearer ${runtime.apiKey}`
        }

        const payload = isOllama
          ? {
            model: runtime.model,
            stream: false,
            messages: [
              { role: 'system', content: prompt.systemPrompt },
              { role: 'user', content: prompt.userPrompt }
            ]
          }
          : {
            model: runtime.model,
            stream: false,
            temperature: 0.3,
            messages: [
              { role: 'system', content: prompt.systemPrompt },
              { role: 'user', content: prompt.userPrompt }
            ]
          }

        const response = await fetchImpl(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal
        })

        if (!response.ok) {
          const errBody = await response.text().catch(() => '')
          const redacted = redactAiSecret(`HTTP ${response.status} ${errBody}`, runtime.apiKey)
          return {
            ok: false,
            requestId: request.requestId,
            action: request.action,
            durationMs: Date.now() - startedAt,
            errorCode: classifyHttpErrorCode(response.status),
            message: redacted.slice(0, 260)
          }
        }

        const data = (await response.json().catch(() => ({}))) as {
          message?: { content?: string }
          response?: string
          choices?: Array<{ message?: { content?: string }; text?: string }>
        }

        const resultTextRaw = isOllama
          ? data.message?.content ?? data.response ?? ''
          : data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? ''
        const resultText = typeof resultTextRaw === 'string' ? resultTextRaw.trim() : ''

        if (!resultText) {
          return {
            ok: false,
            requestId: request.requestId,
            action: request.action,
            durationMs: Date.now() - startedAt,
            errorCode: 'EMPTY_RESPONSE',
            message: 'Model returned an empty response.'
          }
        }

        return {
          ok: true,
          requestId: request.requestId,
          action: request.action,
          resultText,
          model: runtime.model,
          durationMs: Math.max(1, Date.now() - startedAt)
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        const wasTimeout = runRecord.reason === 'timeout'
        return {
          ok: false,
          requestId: request.requestId,
          action: request.action,
          durationMs: Date.now() - startedAt,
          aborted: !wasTimeout,
          errorCode: wasTimeout ? 'TIMEOUT' : 'ABORTED',
          message: wasTimeout ? 'AI request timed out.' : 'AI request cancelled.'
        }
      }

      const rawMessage = error instanceof Error ? error.message : String(error)
      const safeMessage = redactAiSecret(rawMessage, resolvedApiKey)
      logError(`[ai-assistant] runAction failed: ${safeMessage}`)
      return {
        ok: false,
        requestId: request.requestId,
        action: request.action,
        durationMs: Date.now() - startedAt,
        errorCode: 'NETWORK',
        message: safeMessage
      }
    } finally {
      const current = activeRuns.get(request.requestId)
      if (current?.controller === controller) {
        activeRuns.delete(request.requestId)
      }
    }
  }

  return {
    getSanitizedConfig,
    saveConfig,
    testConnection,
    runAction,
    cancelRun
  }
}

export type AiAssistantService = ReturnType<typeof createAiAssistantService>
