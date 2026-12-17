import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { normalizeLf, sha256HexPure } from './sha256Pure'
import type {
  InkivaReviewBundleV1,
  ReviewBundleItem,
  ReviewBundleResult,
  ReviewColorSemantic
} from '@shared/types/inlineReviewExt'

const DEFAULT_MAX_BUNDLE_BYTES = 2 * 1024 * 1024
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_COLORS = new Set<ReviewColorSemantic>([
  'edit-amber',
  'delete-rose',
  'question-indigo',
  'approved-emerald'
])

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false
  const proto = Object.getPrototypeOf(val)
  return proto === Object.prototype || proto === null
}

function hasForbiddenKeys(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.some((item) => hasForbiddenKeys(item))
  }
  if (typeof node === 'object' && node !== null) {
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key)) return true
      if (hasForbiddenKeys((node as Record<string, unknown>)[key])) return true
    }
  }
  return false
}

function validateReviewItem(raw: unknown): raw is ReviewBundleItem {
  if (!isPlainRecord(raw)) return false
  if (typeof raw.id !== 'string' || raw.id.length === 0) return false
  if (typeof raw.author !== 'string' || raw.author.length === 0) return false
  if (typeof raw.colorSemantic !== 'string' || !VALID_COLORS.has(raw.colorSemantic as ReviewColorSemantic)) {
    return false
  }
  if (typeof raw.lineStart !== 'number' || typeof raw.lineEnd !== 'number') return false
  if (typeof raw.quote !== 'string' || typeof raw.comment !== 'string') return false
  if (raw.suggestionText !== undefined && typeof raw.suggestionText !== 'string') return false
  if (raw.status !== 'open' && raw.status !== 'resolved') return false
  if (typeof raw.createdAt !== 'number') return false
  return true
}

function validateReviewBundle(raw: unknown): raw is InkivaReviewBundleV1 {
  if (!isPlainRecord(raw)) return false
  if (raw.schemaVersion !== 1) return false
  if (typeof raw.documentPath !== 'string') return false
  if (typeof raw.baselineSha256 !== 'string' || raw.baselineSha256.length === 0) return false
  if (typeof raw.exportedAt !== 'number') return false
  if (!Array.isArray(raw.authors) || raw.authors.some((a) => typeof a !== 'string')) return false
  if (!Array.isArray(raw.items) || raw.items.some((item) => !validateReviewItem(item))) return false
  return true
}

/**
 * Export an offline `.inkiva-review.json` collaboration bundle while refusing BL-075 encrypted plaintext.
 */
export function exportReviewBundle(input: {
  documentPath: string
  documentMarkdown: string
  items: ReviewBundleItem[]
  exportedAt?: number
  isEncrypted?: boolean
}): ReviewBundleResult<InkivaReviewBundleV1> {
  if (input.isEncrypted || isEncryptedDocumentContent(input.documentMarkdown)) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      error: 'Encrypted documents (BL-075) cannot be exported into plaintext review bundles.'
    }
  }

  const normalized = normalizeLf(input.documentMarkdown)
  const baselineSha256 = sha256HexPure(normalized)
  const authorSet = new Set<string>()
  const sanitizedItems: ReviewBundleItem[] = input.items.map((item) => {
    authorSet.add(item.author)
    return {
      id: item.id,
      author: item.author,
      colorSemantic: item.colorSemantic,
      lineStart: item.lineStart,
      lineEnd: item.lineEnd,
      quote: item.quote,
      comment: item.comment,
      ...(item.suggestionText !== undefined ? { suggestionText: item.suggestionText } : {}),
      status: item.status,
      createdAt: item.createdAt
    }
  })

  return {
    ok: true,
    value: {
      schemaVersion: 1,
      documentPath: input.documentPath,
      baselineSha256,
      exportedAt: input.exportedAt ?? Date.now(),
      authors: Array.from(authorSet),
      items: sanitizedItems
    }
  }
}

/**
 * Serialize a validated review bundle to stable formatted JSON.
 */
export function serializeReviewBundle(bundle: InkivaReviewBundleV1): string {
  return JSON.stringify(bundle, null, 2)
}

/**
 * Import and validate a `.inkiva-review.json` bundle, blocking oversized inputs,
 * prototype pollution keys, malformed schemas, and BL-075 encrypted targets.
 */
export function importReviewBundle(
  rawJson: string,
  options?: { currentMarkdown?: string; isEncrypted?: boolean; maxBytes?: number }
): ReviewBundleResult<InkivaReviewBundleV1> {
  if (
    options?.isEncrypted ||
    (options?.currentMarkdown !== undefined && isEncryptedDocumentContent(options.currentMarkdown))
  ) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      error: 'Review bundles cannot be imported into BL-075 encrypted documents.'
    }
  }

  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BUNDLE_BYTES
  const byteLen = new TextEncoder().encode(rawJson).length
  if (byteLen > maxBytes) {
    return {
      ok: false,
      code: 'BUNDLE_TOO_LARGE',
      error: `Review bundle exceeds maximum allowed size (${byteLen} > ${maxBytes} bytes).`
    }
  }

  let protoPolluted = false
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) {
        protoPolluted = true
        return undefined
      }
      return value
    })
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_JSON',
      error: err instanceof Error ? err.message : 'Invalid JSON syntax in review bundle.'
    }
  }

  if (protoPolluted || hasForbiddenKeys(parsed)) {
    return {
      ok: false,
      code: 'PROTOTYPE_POLLUTION_BLOCKED',
      error: 'Blocked unsafe property key (__proto__, constructor, or prototype) in review bundle.'
    }
  }

  if (!validateReviewBundle(parsed)) {
    return {
      ok: false,
      code: 'SCHEMA_INVALID',
      error: 'Review bundle does not match InkivaReviewBundleV1 schema.'
    }
  }

  const baselineMatched =
    options?.currentMarkdown !== undefined
      ? parsed.baselineSha256 === sha256HexPure(normalizeLf(options.currentMarkdown))
      : undefined

  return {
    ok: true,
    value: parsed,
    ...(baselineMatched !== undefined ? { baselineMatched } : {})
  }
}
