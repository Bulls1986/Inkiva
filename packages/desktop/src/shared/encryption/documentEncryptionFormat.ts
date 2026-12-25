export const INKIVA_ENCRYPTION_BEGIN = '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----'
export const INKIVA_ENCRYPTION_END = '-----END INKIVA ENCRYPTED DOCUMENT-----'
export const INKIVA_ENCRYPTION_VERSION = 'INKIVA-ENC-v1'
export const INKIVA_ENCRYPTION_CIPHER = 'aes-256-gcm'
export const MAX_SCRYPT_MEM = 64 * 1024 * 1024

export type PasswordStrengthLevel = 'weak' | 'medium' | 'strong'

export interface ScryptParams {
  N: number
  r: number
  p: number
  dkLen: number
}

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  dkLen: 32
})

export interface ParsedEncryptedEnvelope {
  version: string
  cipher: string
  scrypt: ScryptParams
  salt: Buffer
  iv: Buffer
  tag: Buffer
  ciphertext: Buffer
}

export type ParseEnvelopeResult =
  | { ok: true; value: ParsedEncryptedEnvelope }
  | { ok: false; reason: 'not-encrypted' | 'invalid-envelope' | 'unsupported-version' | 'unsupported-params' }

const hasValidEnvelopeHeaderLines = (trimmed: string): boolean => {
  const normalized = trimmed.replace(/\r\n?/g, '\n')
  if (!normalized.startsWith(`${INKIVA_ENCRYPTION_BEGIN}\n`)) return false
  const lines = normalized.split('\n').slice(1, 10)
  let hasVersion = false
  for (const line of lines) {
    if (line === '' || line === INKIVA_ENCRYPTION_END) break
    if (line === `Version: ${INKIVA_ENCRYPTION_VERSION}`) {
      hasVersion = true
    } else if (!/^[A-Za-z]+:\s/.test(line)) {
      return false
    }
  }
  return hasVersion
}

/**
 * Prefix-only check for streaming disk probes (where the END marker may lie beyond the read window).
 */
export const isEncryptedDocumentPrefix = (content: string | null | undefined): boolean => {
  if (typeof content !== 'string' || !content) return false
  const trimmed = content.replace(/^\uFEFF/, '').trimStart()
  return hasValidEnvelopeHeaderLines(trimmed)
}

const END_MARKER_LINE_RE = new RegExp(`\\n${INKIVA_ENCRYPTION_END}(?:\\n|$)`)

/**
 * Fast structural check used by loaders, history guards, recovery stores, and scanners
 * to detect an Inkiva encrypted envelope without touching key material.
 */
export const isEncryptedDocumentContent = (content: string | null | undefined): boolean => {
  if (typeof content !== 'string' || !content) return false
  const trimmed = content.replace(/^\uFEFF/, '').trimStart()
  if (!hasValidEnvelopeHeaderLines(trimmed)) return false
  const normalized = trimmed.replace(/\r\n?/g, '\n')
  return END_MARKER_LINE_RE.test(normalized)
}

export const formatEncryptedEnvelope = (input: {
  salt: Buffer
  iv: Buffer
  tag: Buffer
  ciphertext: Buffer
  scrypt?: ScryptParams
}): string => {
  const scrypt = input.scrypt ?? DEFAULT_SCRYPT_PARAMS
  const b64 = input.ciphertext.toString('base64')
  const wrapped = b64.match(/.{1,76}/g)?.join('\n') ?? ''
  return [
    INKIVA_ENCRYPTION_BEGIN,
    `Version: ${INKIVA_ENCRYPTION_VERSION}`,
    `KDF: scrypt;N=${scrypt.N};r=${scrypt.r};p=${scrypt.p};dkLen=${scrypt.dkLen}`,
    `Cipher: ${INKIVA_ENCRYPTION_CIPHER}`,
    `Salt: ${input.salt.toString('base64')}`,
    `IV: ${input.iv.toString('base64')}`,
    `Tag: ${input.tag.toString('base64')}`,
    '',
    wrapped,
    INKIVA_ENCRYPTION_END,
    ''
  ].join('\n')
}

const parseScryptSpec = (
  raw: string
): { ok: true; value: ScryptParams } | { ok: false; reason: 'invalid-envelope' | 'unsupported-params' } => {
  const parts = raw.split(';').map((p) => p.trim())
  if (parts[0] !== 'scrypt') return { ok: false, reason: 'invalid-envelope' }
  const values: Record<string, number> = {}
  for (let i = 1; i < parts.length; i += 1) {
    const [k, v] = parts[i].split('=')
    if (!k || !v) return { ok: false, reason: 'invalid-envelope' }
    const num = Number(v)
    if (!Number.isInteger(num) || num <= 0) return { ok: false, reason: 'invalid-envelope' }
    values[k] = num
  }
  const { N, r, p, dkLen } = values
  if (!N || !r || !p || !dkLen) return { ok: false, reason: 'invalid-envelope' }
  if (N > 1048576 || r > 64 || p > 16 || dkLen !== 32) {
    return { ok: false, reason: 'unsupported-params' }
  }
  if (128 * N * r > MAX_SCRYPT_MEM) {
    return { ok: false, reason: 'unsupported-params' }
  }
  return { ok: true, value: { N, r, p, dkLen } }
}

export const parseEncryptedEnvelope = (raw: string): ParseEnvelopeResult => {
  if (typeof raw !== 'string') return { ok: false, reason: 'not-encrypted' }
  const normalized = raw.replace(/\r\n?/g, '\n').trim()
  if (!normalized.startsWith(INKIVA_ENCRYPTION_BEGIN)) {
    return { ok: false, reason: 'not-encrypted' }
  }
  if (!normalized.endsWith(INKIVA_ENCRYPTION_END)) {
    return { ok: false, reason: 'invalid-envelope' }
  }

  const body = normalized
    .slice(INKIVA_ENCRYPTION_BEGIN.length, normalized.length - INKIVA_ENCRYPTION_END.length)
    .trim()
  const blankLineIdx = body.indexOf('\n\n')
  if (blankLineIdx < 0) {
    return { ok: false, reason: 'invalid-envelope' }
  }

  const headerSection = body.slice(0, blankLineIdx)
  const payloadSection = body.slice(blankLineIdx + 2).replace(/\s+/g, '')

  const headers = new Map<string, string>()
  for (const line of headerSection.split('\n')) {
    const colonIdx = line.indexOf(':')
    if (colonIdx <= 0) return { ok: false, reason: 'invalid-envelope' }
    const key = line.slice(0, colonIdx).trim()
    const val = line.slice(colonIdx + 1).trim()
    headers.set(key, val)
  }

  const version = headers.get('Version')
  if (!version) return { ok: false, reason: 'invalid-envelope' }
  if (version !== INKIVA_ENCRYPTION_VERSION) {
    return { ok: false, reason: 'unsupported-version' }
  }

  const cipher = headers.get('Cipher')
  const kdf = headers.get('KDF')
  const saltB64 = headers.get('Salt')
  const ivB64 = headers.get('IV')
  const tagB64 = headers.get('Tag')
  if (cipher !== INKIVA_ENCRYPTION_CIPHER || !kdf || !saltB64 || !ivB64 || !tagB64) {
    return { ok: false, reason: 'invalid-envelope' }
  }

  const scryptParsed = parseScryptSpec(kdf)
  if (!scryptParsed.ok) return { ok: false, reason: scryptParsed.reason }
  const scrypt = scryptParsed.value

  const salt = Buffer.from(saltB64, 'base64')
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
    return { ok: false, reason: 'invalid-envelope' }
  }

  const ciphertext = Buffer.from(payloadSection, 'base64')
  if (!payloadSection || ciphertext.length === 0) {
    return { ok: false, reason: 'invalid-envelope' }
  }

  return {
    ok: true,
    value: { version, cipher, scrypt, salt, iv, tag, ciphertext }
  }
}

export const evaluatePasswordStrength = (password: string): PasswordStrengthLevel => {
  if (!password || password.length < 6) return 'weak'
  let score = 0
  if (password.length >= 8) score += 1
  if (password.length >= 12) score += 1
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1
  if (/\d/.test(password)) score += 1
  if (/[^A-Za-z0-9]/.test(password)) score += 1
  if (score >= 4 && password.length >= 10) return 'strong'
  if (score >= 2) return 'medium'
  return 'weak'
}
