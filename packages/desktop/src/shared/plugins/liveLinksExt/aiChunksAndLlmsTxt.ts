import {
  estimateTokensHeuristic,
  parseOutlineWithLines,
  stripFrontmatterAndComments
} from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type {
  AiDocumentChunk,
  AiSliceChunksResult,
  LlmsTxtDocInput,
  LlmsTxtGenerateOptions,
  LlmsTxtGenerateResult
} from '@shared/types/liveLinksExt'

export interface AiSliceChunksOptions {
  maxTokensPerChunk?: number
  warnTokenLimit?: number
}

const DEFAULT_MAX_TOKENS_PER_CHUNK = 512
const DEFAULT_WARN_TOKEN_LIMIT = 450

const sanitizeRelativeMdPath = (raw: string): string | null => {
  const slashNormalized = (raw ?? '').trim().replace(/\\/g, '/')
  if (!slashNormalized || slashNormalized.includes('\0')) return null
  if (
    slashNormalized.startsWith('/') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(slashNormalized) ||
    /^[a-zA-Z]:/.test(slashNormalized)
  ) {
    return null
  }
  const parts: string[] = []
  for (const seg of slashNormalized.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') return null
    parts.push(seg)
  }
  return parts.length > 0 ? parts.join('/') : null
}

/**
 * BL-119: Slices a Markdown document semantically along heading & paragraph boundaries,
 * reusing `@inkiva/doc-core` outline parsing & token estimation while rejecting BL-075 encrypted docs.
 */
export function sliceDocumentChunks(
  markdown: string,
  options: AiSliceChunksOptions = {}
): AiSliceChunksResult {
  if (isEncryptedDocumentContent(markdown)) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      reason: 'Encrypted BL-075 documents cannot be sliced for AI chunk preview.'
    }
  }

  const maxTokens = Math.max(20, Math.trunc(options.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK))
  const warnLimit = Math.max(10, Math.trunc(options.warnTokenLimit ?? DEFAULT_WARN_TOKEN_LIMIT))
  const normalized = markdown.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const outline = parseOutlineWithLines(normalized)

  // Partition document into non-overlapping leaf/section ranges ordered by line number.
  const sectionSpans: Array<{
    headingTitle: string | null
    headingPath: string[]
    startLine: number
    endLine: number
  }> = []

  if (outline.length === 0) {
    sectionSpans.push({
      headingTitle: null,
      headingPath: [],
      startLine: 1,
      endLine: Math.max(1, lines.length)
    })
  } else {
    const firstStart = outline[0]!.startLine
    if (firstStart > 1) {
      const leadText = lines.slice(0, firstStart - 1).join('\n').trim()
      if (leadText.length > 0) {
        sectionSpans.push({
          headingTitle: null,
          headingPath: [],
          startLine: 1,
          endLine: firstStart - 1
        })
      }
    }
    for (const sec of outline) {
      sectionSpans.push({
        headingTitle: sec.title,
        headingPath: sec.headingPath,
        startLine: sec.startLine,
        endLine: Math.max(sec.startLine, sec.ownContentEndLine)
      })
    }
  }

  const chunks: AiDocumentChunk[] = []
  let seq = 0

  for (const span of sectionSpans) {
    const sliceLines = lines.slice(span.startLine - 1, span.endLine)
    const sectionContent = sliceLines.join('\n')
    const sectionTokens = estimateTokensHeuristic(sectionContent).tokens

    if (sectionTokens <= maxTokens || sliceLines.length <= 1) {
      chunks.push({
        index: seq++,
        headingTitle: span.headingTitle,
        headingPath: span.headingPath,
        startLine: span.startLine,
        endLine: span.endLine,
        content: sectionContent,
        estimatedTokens: sectionTokens,
        overBudget: sectionTokens > warnLimit
      })
      continue
    }

    // Sub-split oversized sections along blank-line paragraph boundaries cleanly.
    let buf: string[] = []
    let bufStartLine = span.startLine

    const flushBuf = (endLine: number): void => {
      const content = buf.join('\n')
      if (!content.trim()) return
      const estimatedTokens = estimateTokensHeuristic(content).tokens
      chunks.push({
        index: seq++,
        headingTitle: span.headingTitle,
        headingPath: span.headingPath,
        startLine: bufStartLine,
        endLine,
        content,
        estimatedTokens,
        overBudget: estimatedTokens > warnLimit
      })
      buf = []
    }

    for (let i = 0; i < sliceLines.length; i += 1) {
      const line = sliceLines[i] ?? ''
      const absLine = span.startLine + i
      if (buf.length === 0) {
        bufStartLine = absLine
      }
      buf.push(line)

      if (line.trim() === '' || i === sliceLines.length - 1) {
        const currentTokens = estimateTokensHeuristic(buf.join('\n')).tokens
        if (currentTokens >= maxTokens || i === sliceLines.length - 1) {
          flushBuf(absLine)
        }
      }
    }
    if (buf.length > 0) {
      flushBuf(span.endLine)
    }
  }

  const totalTokens = chunks.reduce((sum, c) => sum + c.estimatedTokens, 0)
  const overBudgetCount = chunks.filter((c) => c.overBudget).length

  return {
    ok: true,
    chunks,
    totalTokens,
    overBudgetCount
  }
}

const deriveDocSummary = (doc: LlmsTxtDocInput): { title: string; description: string } => {
  const clean = stripFrontmatterAndComments(doc.content, {
    stripFrontmatter: true,
    stripHtmlComments: true
  }).content
  const outline = parseOutlineWithLines(clean)
  const title =
    doc.title?.trim() ||
    outline[0]?.title ||
    sanitizeRelativeMdPath(doc.relativePath)?.split('/').pop() ||
    'Untitled'
  const firstProseLine = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('#'))
  const description = (doc.description?.trim() || firstProseLine || '').slice(0, 160)
  return { title, description }
}

/**
 * BL-119: Deterministic `llms.txt` index generator conforming to llms.txt layout.
 * Strictly omits BL-075 encrypted docs and invalid/escaped relative paths.
 */
export function generateLlmsTxt(
  projectTitle: string,
  projectSummary: string,
  docs: readonly LlmsTxtDocInput[],
  options: LlmsTxtGenerateOptions = {}
): LlmsTxtGenerateResult {
  const maxDocs = Math.max(1, Math.trunc(options.maxDocs ?? 500))
  const skippedEncryptedPaths: string[] = []
  const skippedInvalidPaths: string[] = []
  const grouped = new Map<string, Array<{ path: string; title: string; description: string }>>()
  let includedCount = 0

  for (const doc of docs) {
    if (doc.isEncrypted || isEncryptedDocumentContent(doc.content)) {
      skippedEncryptedPaths.push(doc.relativePath)
      continue
    }
    const safeRel = sanitizeRelativeMdPath(doc.relativePath)
    if (!safeRel) {
      skippedInvalidPaths.push(doc.relativePath)
      continue
    }
    if (includedCount >= maxDocs) break

    const section = (doc.section ?? '').trim() || 'Docs'
    const { title, description } = deriveDocSummary(doc)
    const bucket = grouped.get(section) ?? []
    bucket.push({ path: safeRel, title, description })
    grouped.set(section, bucket)
    includedCount += 1
  }

  const out: string[] = [
    `# ${projectTitle.trim() || 'Documentation'}`,
    ''
  ]
  if (projectSummary.trim()) {
    out.push(`> ${projectSummary.trim()}`, '')
  }

  const sortedSections = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b))
  for (const sec of sortedSections) {
    out.push(`## ${sec}`, '')
    const items = [...(grouped.get(sec) ?? [])].sort((a, b) => a.path.localeCompare(b.path))
    for (const item of items) {
      const desc = item.description ? `: ${item.description}` : ''
      out.push(`- [${item.title}](${item.path})${desc}`)
    }
    out.push('')
  }

  return {
    content: out.join('\n').trimEnd() + '\n',
    includedCount,
    skippedEncryptedPaths,
    skippedInvalidPaths
  }
}
