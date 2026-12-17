import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type {
  HttpAllowedMethod,
  HttpLiveBlockErrorCode,
  HttpLiveBlockExecuteOptions,
  HttpLiveBlockExecuteResult,
  HttpLiveBlockTransportResponse,
  ParsedHttpLiveBlock
} from '@shared/types/whiteboardHttp'

const ALLOWED_METHODS = new Set<HttpAllowedMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD'
])

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-access-token'
])

const DEFAULT_TIMEOUT_MS = 10_000
const MAX_TIMEOUT_MS = 30_000
const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024

function extractPlaceholders(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const re = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g
  let match = re.exec(text)
  while (match) {
    if (!seen.has(match[1])) {
      seen.add(match[1])
      result.push(match[1])
    }
    match = re.exec(text)
  }
  return result
}

function substituteEnvPlaceholders(
  text: string,
  env: Record<string, string>,
  collectedSecrets: Set<string>
): string {
  return text.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (full, varName: string) => {
    if (Object.prototype.hasOwnProperty.call(env, varName)) {
      const val = env[varName]
      if (val && val.length >= 3) {
        collectedSecrets.add(val)
      }
      return val
    }
    return full
  })
}

/**
 * Redact injected `.env` secret values and common bearer/credential tokens from output text.
 */
export function redactHttpSecrets(text: string, secretValues: readonly string[] = []): string {
  let out = text
  const sorted = [...secretValues]
    .filter((s) => s.length >= 3)
    .sort((a, b) => b.length - a.length)

  for (const secret of sorted) {
    out = out.split(secret).join('[REDACTED]')
  }

  out = out.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 [REDACTED]')
  return out
}

function redactHeaders(
  headers: Record<string, string>,
  secretValues: readonly string[]
): Record<string, string> {
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_NAMES.has(k.trim().toLowerCase())) {
      clean[k] = '[REDACTED]'
    } else {
      clean[k] = redactHttpSecrets(v, secretValues)
    }
  }
  return clean
}

function parseSingleIpv4Octet(part: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const val = Number.parseInt(part, 16)
    return val >= 0 && val <= 255 ? val : null
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part, 8)
    return val >= 0 && val <= 255 ? val : null
  }
  if (/^\d+$/.test(part)) {
    const val = Number.parseInt(part, 10)
    return val >= 0 && val <= 255 ? val : null
  }
  return null
}

function parseIpv4Bytes(host: string): [number, number, number, number] | null {
  if (/^\d+$/.test(host)) {
    const num = Number(host)
    if (!Number.isInteger(num) || num < 0 || num > 0xffffffff) return null
    return [(num >>> 24) & 0xff, (num >>> 16) & 0xff, (num >>> 8) & 0xff, num & 0xff]
  }
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    const parsed = parseSingleIpv4Octet(part)
    if (parsed === null) return null
    octets.push(parsed)
  }
  return [octets[0], octets[1], octets[2], octets[3]]
}

function isLoopbackIpv4(octets: [number, number, number, number]): boolean {
  return octets[0] === 127
}

function isPrivateOrMetadataIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function parseIpv4MappedSuffix(suffix: string): [number, number, number, number] | null {
  const dotted = parseIpv4Bytes(suffix)
  if (dotted) return dotted
  const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(suffix)
  if (!hexPair) return null
  const hi = Number.parseInt(hexPair[1], 16)
  const lo = Number.parseInt(hexPair[2], 16)
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]
}

function classifyHostname(rawHost: string): {
  isLoopback: boolean
  isPrivateOrMetadata: boolean
} {
  const stripped = rawHost.replace(/^\[/, '').replace(/\]$/, '').toLowerCase()
  if (!stripped) {
    return { isLoopback: false, isPrivateOrMetadata: true }
  }
  if (stripped === 'localhost' || stripped.endsWith('.localhost')) {
    return { isLoopback: true, isPrivateOrMetadata: true }
  }
  if (stripped === 'metadata' || stripped === 'metadata.google.internal') {
    return { isLoopback: false, isPrivateOrMetadata: true }
  }
  if (stripped === '::1') {
    return { isLoopback: true, isPrivateOrMetadata: true }
  }
  if (
    stripped === '::' ||
    stripped.startsWith('fe80:') ||
    (stripped.includes(':') && (stripped.startsWith('fc') || stripped.startsWith('fd')))
  ) {
    return { isLoopback: false, isPrivateOrMetadata: true }
  }
  if (stripped.startsWith('::ffff:')) {
    const mappedV4 = parseIpv4MappedSuffix(stripped.slice('::ffff:'.length))
    if (!mappedV4) {
      return { isLoopback: false, isPrivateOrMetadata: true }
    }
    return {
      isLoopback: isLoopbackIpv4(mappedV4),
      isPrivateOrMetadata: isPrivateOrMetadataIpv4(mappedV4)
    }
  }
  const v4 = parseIpv4Bytes(stripped)
  if (v4) {
    return {
      isLoopback: isLoopbackIpv4(v4),
      isPrivateOrMetadata: isPrivateOrMetadataIpv4(v4)
    }
  }
  return { isLoopback: false, isPrivateOrMetadata: false }
}

/**
 * Validate HTTP live block target URL against protocol allowlist (`http:`/`https:`) and SSRF rules.
 */
export function validateHttpRequestUrl(
  rawUrl: string,
  options?: { allowLocalhost?: boolean; allowedHosts?: readonly string[] }
): { ok: true; url: URL } | { ok: false; code: 'INVALID_URL' | 'BLOCKED_PROTOCOL' | 'SSRF_BLOCKED'; error: string } {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: 'Invalid HTTP request URL.'
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'BLOCKED_PROTOCOL',
      error: `Blocked disallowed URL protocol: ${parsed.protocol}`
    }
  }

  const hostLower = parsed.hostname.toLowerCase()
  const explicitlyAllowed = options?.allowedHosts?.some((h) => h.toLowerCase() === hostLower) ?? false
  const classification = classifyHostname(parsed.hostname)

  if (classification.isPrivateOrMetadata && !explicitlyAllowed) {
    if (classification.isLoopback && options?.allowLocalhost === true) {
      return { ok: true, url: parsed }
    }
    return {
      ok: false,
      code: 'SSRF_BLOCKED',
      error: `Blocked private, loopback, or metadata host target: ${parsed.hostname}`
    }
  }

  return { ok: true, url: parsed }
}

/**
 * Parse a Markdown ```http code block into method, URL, headers, body, and `{{ENV_VAR}}` placeholders.
 */
export function parseHttpLiveBlock(
  source: string
): { ok: true; value: ParsedHttpLiveBlock } | { ok: false; code: 'PARSE_ERROR'; error: string } {
  const normalized = source.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')

  let startIndex = 0
  while (startIndex < lines.length && lines[startIndex].trim() === '') {
    startIndex++
  }
  if (startIndex >= lines.length) {
    return { ok: false, code: 'PARSE_ERROR', error: 'HTTP block is empty.' }
  }

  const firstLine = lines[startIndex].trim()
  const reqMatch = /^([A-Za-z]+)\s+(\S.*)$/.exec(firstLine)
  if (!reqMatch) {
    return {
      ok: false,
      code: 'PARSE_ERROR',
      error: 'Expected `<METHOD> <URL>` on first non-empty line.'
    }
  }

  const methodUpper = reqMatch[1].toUpperCase() as HttpAllowedMethod
  if (!ALLOWED_METHODS.has(methodUpper)) {
    return {
      ok: false,
      code: 'PARSE_ERROR',
      error: `Unsupported HTTP method: ${reqMatch[1]}`
    }
  }

  const rawUrl = reqMatch[2].trim()
  const headers: Record<string, string> = {}
  let i = startIndex + 1
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      i++
      break
    }
    if (line.trimStart().startsWith('#') || line.trimStart().startsWith('//')) {
      i++
      continue
    }
    const colonIdx = line.indexOf(':')
    if (colonIdx > 0) {
      const name = line.slice(0, colonIdx).trim()
      const val = line.slice(colonIdx + 1).trim()
      if (name) headers[name] = val
    }
    i++
  }

  const body = lines.slice(i).join('\n').trim()
  const placeholders = extractPlaceholders(normalized)

  return {
    ok: true,
    value: {
      method: methodUpper,
      rawUrl,
      headers,
      body,
      placeholders
    }
  }
}

function fail(code: HttpLiveBlockErrorCode, error: string): HttpLiveBlockExecuteResult {
  return { ok: false, code, error }
}

/**
 * Execute an HTTP live block after verifying explicit trigger, BL-057 offline mode,
 * BL-075 encrypted document exclusion, SSRF preflight, and in-memory secret redaction.
 */
export async function executeHttpLiveBlock(
  options: HttpLiveBlockExecuteOptions
): Promise<HttpLiveBlockExecuteResult> {
  if (options.pluginEnabled !== true) {
    return fail('PLUGIN_DISABLED', 'HTTP live block execution is disabled by default.')
  }
  if (options.userExplicitTrigger !== true) {
    return fail('EXPLICIT_TRIGGER_REQUIRED', 'HTTP live block requires explicit user trigger.')
  }
  if (options.offlineMode === true) {
    return fail('OFFLINE_BLOCKED', 'Network requests are blocked by BL-057 offline privacy mode.')
  }
  if (
    options.isEncryptedDocument === true ||
    (options.documentContent !== undefined && isEncryptedDocumentContent(options.documentContent))
  ) {
    return fail('ENCRYPTED_BLOCKED', 'HTTP live block execution is blocked inside BL-075 encrypted documents.')
  }

  const parsed = parseHttpLiveBlock(options.source)
  if (!parsed.ok) {
    return fail(parsed.code, parsed.error)
  }

  const env = options.env ?? {}
  const secretSet = new Set<string>()
  const resolvedUrl = substituteEnvPlaceholders(parsed.value.rawUrl, env, secretSet)
  const resolvedHeaders: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed.value.headers)) {
    resolvedHeaders[k] = substituteEnvPlaceholders(v, env, secretSet)
  }
  const resolvedBody = substituteEnvPlaceholders(parsed.value.body, env, secretSet)
  const secretList = Array.from(secretSet)

  const urlCheck = validateHttpRequestUrl(resolvedUrl, {
    allowLocalhost: options.allowLocalhost,
    allowedHosts: options.allowedHosts
  })
  if (!urlCheck.ok) {
    return fail(urlCheck.code, redactHttpSecrets(urlCheck.error, secretList))
  }

  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS))
  const maxResponseBytes = Math.max(1024, options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES)

  try {
    const rawResponse = await options.transport.send({
      method: parsed.value.method,
      url: urlCheck.url.toString(),
      headers: resolvedHeaders,
      body: resolvedBody,
      timeoutMs,
      maxResponseBytes
    })

    const encoder = new TextEncoder()
    let scrubbedBody = redactHttpSecrets(rawResponse.body, secretList)
    let truncated = Boolean(rawResponse.truncated)
    const encoded = encoder.encode(scrubbedBody)
    if (encoded.byteLength > maxResponseBytes) {
      scrubbedBody = new TextDecoder().decode(encoded.slice(0, maxResponseBytes))
      truncated = true
    }

    return {
      ok: true,
      request: {
        method: parsed.value.method,
        redactedUrl: redactHttpSecrets(urlCheck.url.toString(), secretList),
        redactedHeaders: redactHeaders(resolvedHeaders, secretList)
      },
      response: {
        status: rawResponse.status,
        statusText: rawResponse.statusText,
        headers: redactHeaders(rawResponse.headers, secretList),
        body: scrubbedBody,
        durationMs: rawResponse.durationMs,
        truncated
      }
    }
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'HTTP transport failed.'
    return fail('TRANSPORT_ERROR', redactHttpSecrets(rawMessage, secretList))
  }
}

/**
 * Format a redacted read-only Markdown response fence suitable for "Insert Response Example".
 */
export function formatHttpResponseExampleBlock(response: HttpLiveBlockTransportResponse): string {
  const safeHeaders = redactHeaders(response.headers, [])
  const safeBody = redactHttpSecrets(response.body, [])
  let lang = 'text'
  let formattedBody = safeBody
  try {
    const trimmed = safeBody.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      formattedBody = JSON.stringify(JSON.parse(trimmed), null, 2)
      lang = 'json'
    }
  } catch {
    lang = 'text'
  }

  return [
    `<!-- HTTP ${response.status} ${response.statusText} (${response.durationMs}ms) -->`,
    `\`\`\`${lang}`,
    formattedBody,
    '```',
    `<!-- Headers: ${JSON.stringify(safeHeaders)} -->`
  ].join('\n')
}
