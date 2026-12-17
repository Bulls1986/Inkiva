import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type { DocumentMutationGuard } from '@shared/types/inlineReview'

export type DetectedLineEnding = '\r\n' | '\n'

export const detectLineEnding = (text: string): DetectedLineEnding =>
  text.includes('\r\n') ? '\r\n' : '\n'

export const normalizeLf = (text: string): string =>
  text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

export const splitLinesPreserveFinal = (text: string): {
  lines: string[]
  hasTrailingNewline: boolean
  lineEnding: DetectedLineEnding
} => {
  const lineEnding = detectLineEnding(text)
  if (!text) {
    return { lines: [], hasTrailingNewline: false, lineEnding }
  }
  const normalized = normalizeLf(text)
  const hasTrailingNewline = normalized.endsWith('\n')
  const lines = normalized.split('\n')
  if (hasTrailingNewline && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return { lines, hasTrailingNewline, lineEnding }
}

export const joinLinesWithEnding = (
  lines: readonly string[],
  lineEnding: DetectedLineEnding,
  hasTrailingNewline: boolean
): string => {
  if (lines.length === 0) {
    return ''
  }
  const joined = lines.join(lineEnding)
  return hasTrailingNewline ? `${joined}${lineEnding}` : joined
}

/**
 * Returns 0-based line indices that belong to fenced code blocks (` ``` ` or `~~~`),
 * including opening and closing fence lines.
 */
export const computeFencedCodeLineSet = (lines: readonly string[]): Set<number> => {
  const fenced = new Set<number>()
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    const trimmed = line.trimStart()
    if (!activeFenceChar) {
      const openMatch = trimmed.match(/^(`{3,}|~{3,})/)
      if (openMatch?.[1]) {
        activeFenceChar = openMatch[1][0] as '`' | '~'
        activeFenceLen = openMatch[1].length
        fenced.add(i)
      }
      continue
    }

    fenced.add(i)
    const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/)
    if (
      closeMatch?.[1] &&
      closeMatch[1][0] === activeFenceChar &&
      closeMatch[1].length >= activeFenceLen
    ) {
      activeFenceChar = null
      activeFenceLen = 0
    }
  }

  return fenced
}

export interface MarkdownHeadingInfo {
  /** 1-based line number */
  line: number
  level: number
  title: string
}

export const extractMarkdownHeadings = (
  lines: readonly string[],
  fencedLines: ReadonlySet<number> = computeFencedCodeLineSet(lines)
): MarkdownHeadingInfo[] => {
  const headings: MarkdownHeadingInfo[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (fencedLines.has(i)) continue
    const match = (lines[i] ?? '').match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (!match?.[1] || !match[2]) continue
    headings.push({
      line: i + 1,
      level: match[1].length,
      title: match[2].trim()
    })
  }
  return headings
}

export const checkDocumentMutationGuard = (
  markdown: string,
  guard?: DocumentMutationGuard
): { ok: true } | { ok: false; code: 'ENCRYPTED_GUARD' | 'READONLY_GUARD'; reason: string } => {
  if (guard?.isLockedEncrypted || guard?.isEncrypted || isEncryptedDocumentContent(markdown)) {
    return {
      ok: false,
      code: 'ENCRYPTED_GUARD',
      reason: 'Document is encrypted; plaintext inline review mutation or sidecar write is blocked.'
    }
  }
  if (guard?.isReadOnly) {
    return {
      ok: false,
      code: 'READONLY_GUARD',
      reason: 'Document is in read-only mode; inline review mutation is blocked.'
    }
  }
  return { ok: true }
}

/**
 * Deterministic 64-bit FNV-1a hex digest usable in both browser/renderer and Node main process
 * with zero runtime dependencies.
 */
export const digestText = (text: string): string => {
  const normalized = normalizeLf(text)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 ^= (ch + i) & 0xffff
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}
