import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { normalizeLf, sha256HexPure } from './sha256Pure'
import type {
  ReviewSignoffCreateResult,
  ReviewSignoffSeal,
  ReviewSignoffVerifyResult
} from '@shared/types/inlineReviewExt'

/**
 * Compute LF-normalized SHA-256 digest of a Markdown document for signoff verification.
 */
export function computeDocumentSignoffDigest(markdown: string): string {
  return sha256HexPure(normalizeLf(markdown))
}

/**
 * Create a SHA-256 signoff seal over plaintext Markdown, refusing BL-075 encrypted payloads.
 */
export function createReviewSignoffSeal(input: {
  markdown: string
  reviewer: string
  note?: string
  signedAt?: number
  isEncrypted?: boolean
}): ReviewSignoffCreateResult {
  if (input.isEncrypted || isEncryptedDocumentContent(input.markdown)) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      error: 'Encrypted documents (BL-075) cannot be sealed with plaintext signoff metadata.'
    }
  }

  const reviewer = input.reviewer.trim()
  if (!reviewer) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: 'Reviewer identifier is required to issue a signoff seal.'
    }
  }

  const normalized = normalizeLf(input.markdown)
  const contentSha256 = sha256HexPure(normalized)
  const byteLength = new TextEncoder().encode(normalized).length
  const lineCount = normalized.length === 0 ? 0 : normalized.split('\n').length
  const signedAt = input.signedAt ?? Date.now()
  const note = input.note?.trim()

  return {
    ok: true,
    seal: {
      schemaVersion: 1,
      sealId: `seal-${contentSha256.slice(0, 12)}-${signedAt}`,
      reviewer,
      ...(note ? { note } : {}),
      signedAt,
      contentSha256,
      byteLength,
      lineCount
    }
  }
}

/**
 * Verify a Markdown document against an existing SHA-256 signoff seal.
 */
export function verifyReviewSignoff(
  markdown: string,
  seal: ReviewSignoffSeal | null | undefined,
  options?: { isEncrypted?: boolean }
): ReviewSignoffVerifyResult {
  if (options?.isEncrypted || isEncryptedDocumentContent(markdown)) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      error: 'Cannot verify plaintext review signoff on a BL-075 encrypted document.'
    }
  }

  const currentSha256 = computeDocumentSignoffDigest(markdown)
  if (!seal) {
    return {
      ok: true,
      status: 'unsigned',
      currentSha256,
      expectedSha256: null
    }
  }

  return {
    ok: true,
    status: currentSha256 === seal.contentSha256 ? 'signed-valid' : 'drifted',
    currentSha256,
    expectedSha256: seal.contentSha256
  }
}

/**
 * Format an auditable signoff verification receipt in JSON or Markdown.
 */
export function formatSignoffAuditReceipt(
  markdown: string,
  seal: ReviewSignoffSeal,
  format: 'json' | 'markdown'
): string {
  const verification = verifyReviewSignoff(markdown, seal)
  const status = verification.ok ? verification.status : verification.code
  const currentSha256 = verification.ok ? verification.currentSha256 : ''
  const expectedSha256 = verification.ok ? verification.expectedSha256 : seal.contentSha256

  if (format === 'json') {
    return JSON.stringify(
      {
        schemaVersion: 1,
        status,
        currentSha256,
        expectedSha256,
        seal
      },
      null,
      2
    )
  }

  const lines = [
    '# Inkiva Review Signoff Receipt',
    `- Status: \`${status}\``,
    `- Seal ID: \`${seal.sealId}\``,
    `- Reviewer: ${seal.reviewer}`,
    `- Signed At: ${new Date(seal.signedAt).toISOString()}`,
    `- Expected SHA-256: \`${expectedSha256 ?? 'none'}\``,
    `- Current SHA-256: \`${currentSha256}\``
  ]
  if (seal.note) {
    lines.push(`- Note: ${seal.note}`)
  }
  return lines.join('\n')
}
