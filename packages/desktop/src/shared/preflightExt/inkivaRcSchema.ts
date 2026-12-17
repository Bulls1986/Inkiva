import type { InkivaRcConfig, InkivaRcGlossaryTerm, InkivaRcLoadResult } from '../types/preflightExt'

export const INKIVA_RC_FILENAME = '.inkivarc.json'
export const INKIVA_RC_MAX_BYTES = 256 * 1024
export const INKIVA_RC_MAX_GLOSSARY_TERMS = 500
export const INKIVA_RC_MAX_SENSITIVE_PATTERNS = 100

const ALLOWED_ROOT_KEYS = new Set([
  'version',
  'imageCompression',
  'imageNaming',
  'glossary',
  'sensitive',
  'preflight',
  'exportPreset'
])

const FORBIDDEN_PRIVILEGE_KEYS = new Set([
  'hooks',
  'localHooks',
  'autoEnableHooks',
  'trustedHookDirs',
  'bypassPreflightGate',
  'skipSecurityGate',
  'allowRemoteNetwork',
  'offlineMode',
  'shell',
  'exec',
  'commands'
])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function validateInkivaRcPayload(rawJson: string): InkivaRcLoadResult {
  if (typeof rawJson !== 'string') {
    return {
      ok: false,
      found: true,
      config: null,
      warnings: [],
      errorCode: 'invalid-json',
      message: '.inkivarc.json payload must be text'
    }
  }

  if (Buffer.byteLength(rawJson, 'utf8') > INKIVA_RC_MAX_BYTES) {
    return {
      ok: false,
      found: true,
      config: null,
      warnings: [],
      errorCode: 'size-limit',
      message: `.inkivarc.json exceeds 256 KB limit (${INKIVA_RC_MAX_BYTES} bytes)`
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return {
      ok: false,
      found: true,
      config: null,
      warnings: [],
      errorCode: 'invalid-json',
      message: 'Malformed JSON in .inkivarc.json'
    }
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      found: true,
      config: null,
      warnings: [],
      errorCode: 'invalid-schema',
      message: '.inkivarc.json root must be a JSON object'
    }
  }

  const warnings: string[] = []
  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_PRIVILEGE_KEYS.has(key)) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings,
        errorCode: 'forbidden-security-key',
        message: `.inkivarc.json forbids security/hook privilege key "${key}"`
      }
    }
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      warnings.push(`Ignored unknown .inkivarc.json key "${key}"`)
    }
  }

  const version = typeof parsed.version === 'number' && Number.isInteger(parsed.version) ? parsed.version : 1
  const config: InkivaRcConfig = { version }

  if (parsed.imageCompression !== undefined) {
    if (!isPlainRecord(parsed.imageCompression)) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings,
        errorCode: 'invalid-schema',
        message: 'imageCompression must be an object'
      }
    }
    const ic = parsed.imageCompression
    const nextIc: InkivaRcConfig['imageCompression'] = {}
    if (typeof ic.enabled === 'boolean') nextIc.enabled = ic.enabled
    if (typeof ic.quality === 'number' && Number.isFinite(ic.quality)) {
      nextIc.quality = Math.min(100, Math.max(10, Math.round(ic.quality)))
    }
    if (typeof ic.maxWidth === 'number' && Number.isFinite(ic.maxWidth) && ic.maxWidth > 0) {
      nextIc.maxWidth = Math.min(10000, Math.round(ic.maxWidth))
    }
    config.imageCompression = nextIc
  }

  if (typeof parsed.imageNaming === 'string' && parsed.imageNaming.trim()) {
    config.imageNaming = parsed.imageNaming.trim().slice(0, 128)
  }

  if (typeof parsed.exportPreset === 'string' && parsed.exportPreset.trim()) {
    config.exportPreset = parsed.exportPreset.trim().slice(0, 128)
  }

  if (parsed.glossary !== undefined) {
    if (!isPlainRecord(parsed.glossary) || !Array.isArray(parsed.glossary.terms)) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings,
        errorCode: 'invalid-schema',
        message: 'glossary.terms must be an array'
      }
    }
    const terms: InkivaRcGlossaryTerm[] = []
    for (const rawTerm of parsed.glossary.terms.slice(0, INKIVA_RC_MAX_GLOSSARY_TERMS)) {
      if (!isPlainRecord(rawTerm) || typeof rawTerm.preferred !== 'string' || !rawTerm.preferred.trim()) {
        continue
      }
      const aliases = Array.isArray(rawTerm.aliases)
        ? rawTerm.aliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).slice(0, 20)
        : []
      terms.push({
        preferred: rawTerm.preferred.trim(),
        aliases
      })
    }
    config.glossary = { terms }
  }

  if (parsed.sensitive !== undefined) {
    if (!isPlainRecord(parsed.sensitive) || !Array.isArray(parsed.sensitive.extraPatterns)) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings,
        errorCode: 'invalid-schema',
        message: 'sensitive.extraPatterns must be an array of regex strings'
      }
    }
    const extraPatterns: string[] = []
    for (const rawPat of parsed.sensitive.extraPatterns.slice(0, INKIVA_RC_MAX_SENSITIVE_PATTERNS)) {
      if (typeof rawPat !== 'string' || !rawPat.trim() || rawPat.length > 256) continue
      try {
        // Validate regex syntax safely before storing
        void new RegExp(rawPat)
        extraPatterns.push(rawPat)
      } catch {
        warnings.push('Ignored invalid sensitive regex pattern')
      }
    }
    config.sensitive = { extraPatterns }
  }

  if (parsed.preflight !== undefined) {
    if (!isPlainRecord(parsed.preflight)) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings,
        errorCode: 'invalid-schema',
        message: 'preflight must be an object'
      }
    }
    const pf = parsed.preflight
    config.preflight = {
      ...(typeof pf.blockOnError === 'boolean' ? { blockOnError: pf.blockOnError } : {}),
      ...(Array.isArray(pf.enabledRules)
        ? { enabledRules: pf.enabledRules.filter((r): r is string => typeof r === 'string') }
        : {}),
      ...(Array.isArray(pf.disabledRules)
        ? { disabledRules: pf.disabledRules.filter((r): r is string => typeof r === 'string') }
        : {})
    }
  }

  return {
    ok: true,
    found: true,
    config,
    warnings
  }
}
