import type {
  LanguagetoolCheckRequest,
  LanguagetoolCheckResponse,
  LanguagetoolRawMatch,
  LanguagetoolTestConnectionRequest,
  LanguagetoolTestConnectionResponse
} from '@shared/types/languagetool'

const DEFAULT_CHECK_TIMEOUT_MS = 8000
const DEFAULT_TEST_TIMEOUT_MS = 5000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

export interface EndpointValidationResult {
  ok: boolean
  url?: string
  isLoopback?: boolean
  code?: 'INVALID_URL' | 'OFFLINE_BLOCKED'
  error?: string
}

export interface LanguageToolClientOptions {
  blockRemoteImages?: boolean
  fetchImpl?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1') {
    return true
  }
  if (/^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(normalized)) {
    return true
  }
  return false
}

export function validateLanguageToolEndpoint(
  rawEndpoint: string,
  blockRemoteImages = false
): EndpointValidationResult {
  const trimmed = typeof rawEndpoint === 'string' ? rawEndpoint.trim() : ''
  if (!trimmed) {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: 'LanguageTool endpoint URL is required'
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: 'Invalid LanguageTool endpoint URL'
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: 'LanguageTool endpoint must use http:// or https://'
    }
  }

  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/v2/check'
  }

  const loopback = isLoopbackHostname(parsed.hostname)
  if (blockRemoteImages && !loopback) {
    return {
      ok: false,
      isLoopback: false,
      code: 'OFFLINE_BLOCKED',
      error: 'Strict offline mode blocked external LanguageTool endpoint'
    }
  }

  return {
    ok: true,
    url: parsed.toString(),
    isLoopback: loopback
  }
}

function normalizeRawMatches(raw: unknown): LanguagetoolRawMatch[] {
  if (!raw || typeof raw !== 'object') return []
  const matches = (raw as { matches?: unknown }).matches
  if (!Array.isArray(matches)) return []

  const normalized: LanguagetoolRawMatch[] = []
  for (const item of matches) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (
      typeof rec.message !== 'string' ||
      typeof rec.offset !== 'number' ||
      typeof rec.length !== 'number'
    ) {
      continue
    }
    const rawReplacements = Array.isArray(rec.replacements) ? rec.replacements : []
    const replacements = rawReplacements
      .filter((r): r is { value: string } =>
        Boolean(r && typeof r === 'object' && typeof (r as { value?: unknown }).value === 'string')
      )
      .slice(0, 5)
      .map((r) => ({ value: r.value }))

    const rawRule = rec.rule && typeof rec.rule === 'object' ? (rec.rule as Record<string, unknown>) : null
    const rawCategory =
      rawRule?.category && typeof rawRule.category === 'object'
        ? (rawRule.category as Record<string, unknown>)
        : null

    normalized.push({
      message: rec.message,
      shortMessage: typeof rec.shortMessage === 'string' ? rec.shortMessage : undefined,
      offset: rec.offset,
      length: rec.length,
      replacements,
      rule: rawRule
        ? {
          id: typeof rawRule.id === 'string' ? rawRule.id : 'UNKNOWN_RULE',
          description: typeof rawRule.description === 'string' ? rawRule.description : undefined,
          issueType: typeof rawRule.issueType === 'string' ? rawRule.issueType : undefined,
          category: rawCategory
            ? {
              id: typeof rawCategory.id === 'string' ? rawCategory.id : 'GENERAL',
              name: typeof rawCategory.name === 'string' ? rawCategory.name : 'Grammar & Style'
            }
            : undefined
        }
        : undefined
    })
  }
  return normalized
}

export async function checkWithLanguageTool(
  request: LanguagetoolCheckRequest,
  options: LanguageToolClientOptions = {}
): Promise<LanguagetoolCheckResponse> {
  const validation = validateLanguageToolEndpoint(
    request.endpoint,
    Boolean(options.blockRemoteImages)
  )
  if (!validation.ok || !validation.url) {
    return {
      ok: false,
      code: validation.code ?? 'INVALID_URL',
      error: validation.error,
      matches: []
    }
  }

  const text = typeof request.text === 'string' ? request.text : ''
  if (!text.trim()) {
    return { ok: true, latencyMs: 0, matches: [] }
  }

  const language =
    typeof request.language === 'string' && request.language.trim()
      ? request.language.trim()
      : 'auto'
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : typeof request.timeoutMs === 'number' && request.timeoutMs > 0
        ? request.timeoutMs
        : DEFAULT_CHECK_TIMEOUT_MS

  const controller = new AbortController()
  const onExternalAbort = (): void => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = Date.now()

  try {
    const body = new URLSearchParams({ text, language }).toString()
    const response = await fetchFn(validation.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        Accept: 'application/json'
      },
      body,
      redirect: 'manual',
      signal: controller.signal
    })

    const latencyMs = Math.max(1, Date.now() - startedAt)
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel?.().catch(() => {})
      const location = response.headers?.get?.('location') ?? ''
      let redirectBlocked = false
      if (location) {
        try {
          const resolved = new URL(location, validation.url).toString()
          const targetValidation = validateLanguageToolEndpoint(
            resolved,
            Boolean(options.blockRemoteImages)
          )
          if (!targetValidation.ok && targetValidation.code === 'OFFLINE_BLOCKED') {
            redirectBlocked = true
          }
        } catch {
          // Non-parseable Location is rejected below as HTTP_ERROR.
        }
      }
      return {
        ok: false,
        code: redirectBlocked ? 'OFFLINE_BLOCKED' : 'HTTP_ERROR',
        statusCode: response.status,
        latencyMs,
        error: redirectBlocked
          ? 'Strict offline mode blocked LanguageTool redirect to external endpoint'
          : `HTTP redirect ${response.status} rejected`,
        matches: []
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        code: 'HTTP_ERROR',
        statusCode: response.status,
        latencyMs,
        error: `HTTP ${response.status}`,
        matches: []
      }
    }

    const contentLength = Number(response.headers?.get?.('content-length') ?? 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        latencyMs,
        error: 'LanguageTool response exceeded 2 MB limit',
        matches: []
      }
    }

    let payload: unknown
    const reader =
      response.body && typeof response.body.getReader === 'function'
        ? response.body.getReader()
        : null
    if (reader) {
      const chunks: Buffer[] = []
      let totalBytes = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        totalBytes += value.byteLength
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel().catch(() => {})
          return {
            ok: false,
            code: 'INVALID_RESPONSE',
            latencyMs,
            error: 'LanguageTool response exceeded 2 MB limit',
            matches: []
          }
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return {
          ok: false,
          code: 'INVALID_RESPONSE',
          latencyMs,
          error: 'Unexpected LanguageTool API response format',
          matches: []
        }
      }
    } else {
      payload = await response.json()
    }
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { matches?: unknown }).matches)) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        latencyMs,
        error: 'Unexpected LanguageTool API response format',
        matches: []
      }
    }

    return {
      ok: true,
      latencyMs,
      matches: normalizeRawMatches(payload)
    }
  } catch (error) {
    const latencyMs = Math.max(1, Date.now() - startedAt)
    const isAbort =
      error instanceof Error && (error.name === 'AbortError' || /abort/i.test(error.message))
    return {
      ok: false,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      latencyMs,
      error: isAbort
        ? `Request timed out after ${timeoutMs} ms`
        : error instanceof Error
          ? error.message
          : 'Network error',
      matches: []
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}

export async function testLanguageToolConnection(
  request: LanguagetoolTestConnectionRequest,
  options: LanguageToolClientOptions = {}
): Promise<LanguagetoolTestConnectionResponse> {
  const validation = validateLanguageToolEndpoint(
    request.endpoint,
    Boolean(options.blockRemoteImages)
  )
  if (!validation.ok || !validation.url) {
    return {
      ok: false,
      isLoopback: validation.isLoopback,
      code: validation.code ?? 'INVALID_URL',
      error: validation.error
    }
  }

  const checkRes = await checkWithLanguageTool(
    {
      endpoint: validation.url,
      language: request.language || 'auto',
      text: 'Inkiva connection test.',
      timeoutMs: request.timeoutMs ?? options.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS
    },
    options
  )

  return {
    ok: checkRes.ok,
    code: checkRes.code,
    statusCode: checkRes.statusCode,
    latencyMs: checkRes.latencyMs,
    isLoopback: validation.isLoopback,
    error: checkRes.error
  }
}
