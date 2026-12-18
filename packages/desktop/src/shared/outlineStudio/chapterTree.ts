import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import type {
  OutlineChapterNode,
  OutlineMutationGuard,
  OutlineMutationResult,
  OutlineParseResult,
  OutlineReorderRequest
} from '../types/outlineStudio'

const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g
const ASCII_WORD_RE = /[A-Za-z0-9_'-]+/g

export interface WordMetrics {
  wordCount: number
  cjkCount: number
  readingMinutes: number
}

export function countSectionWords(text: string): WordMetrics {
  if (!text || !text.trim()) {
    return { wordCount: 0, cjkCount: 0, readingMinutes: 0 }
  }
  const cjkMatches = text.match(CJK_CHAR_RE)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const stripped = text.replace(CJK_CHAR_RE, ' ')
  const asciiMatches = stripped.match(ASCII_WORD_RE)
  const asciiCount = asciiMatches ? asciiMatches.length : 0
  const wordCount = cjkCount + asciiCount
  const readingMinutes = wordCount > 0 ? Math.max(1, Math.ceil(wordCount / 250)) : 0
  return { wordCount, cjkCount, readingMinutes }
}

interface InternalSection extends OutlineChapterNode {
  subtreeEndLine: number
  ownCjkCount: number
}

function scanRawSections(
  markdown: string,
  options: { computeTreeAndWords?: boolean } = {}
): {
  flat: InternalSection[]
  roots: OutlineChapterNode[]
  totalWords: number
  eol: '\n' | '\r\n'
  bom: string
  lines: string[]
} {
  const computeTreeAndWords = options.computeTreeAndWords !== false
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : ''
  const eol: '\n' | '\r\n' = markdown.includes('\r\n') ? '\r\n' : '\n'
  const raw = bom ? markdown.slice(1) : markdown
  const lines = raw.split(/\r\n|\n|\r/)

  const fmEnd = detectFrontmatterEnd(lines)
  const startIdx = fmEnd >= 0 ? fmEnd + 1 : 0

  const flat: InternalSection[] = []
  let fence: { char: string; len: number } | null = null

  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (!fence) {
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        continue
      }
    } else {
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null
      }
      continue
    }

    const headingMatch = ATX_HEADING_RE.exec(line)
    if (headingMatch?.[1]) {
      const level = headingMatch[1].length
      const title = (headingMatch[2] ?? '').replace(/[ \t]+#+$/, '').trim() || 'Untitled'
      const lineNum = i + 1
      flat.push({
        id: `ch-${lineNum}-${flat.length + 1}`,
        level,
        title,
        startLine: lineNum,
        endLine: lines.length,
        subtreeEndLine: lines.length,
        ownWordCount: 0,
        ownCjkCount: 0,
        wordCount: 0,
        cjkCount: 0,
        readingMinutes: 0,
        children: []
      })
    }
  }

  const roots: OutlineChapterNode[] = []
  const stack: InternalSection[] = []

  const finalizeTop = (endLineLimit: number): void => {
    const popped = stack.pop()!
    popped.subtreeEndLine = endLineLimit
    popped.endLine = endLineLimit
    popped.readingMinutes =
      popped.wordCount > 0 ? Math.max(1, Math.ceil(popped.wordCount / 250)) : 0
    const parent = stack[stack.length - 1]
    if (parent) {
      parent.wordCount += popped.wordCount
      parent.cjkCount += popped.cjkCount
    }
  }

  for (let idx = 0; idx < flat.length; idx += 1) {
    const curr = flat[idx]!
    const nextHeading = flat[idx + 1]
    const ownEndLine = nextHeading ? nextHeading.startLine - 1 : lines.length

    if (computeTreeAndWords) {
      const ownSlice = lines.slice(curr.startLine - 1, ownEndLine).join('\n')
      const ownMetrics = countSectionWords(ownSlice)
      curr.ownWordCount = ownMetrics.wordCount
      curr.ownCjkCount = ownMetrics.cjkCount
      curr.wordCount = ownMetrics.wordCount
      curr.cjkCount = ownMetrics.cjkCount
    }

    while (stack.length > 0 && stack[stack.length - 1]!.level >= curr.level) {
      finalizeTop(curr.startLine - 1)
    }

    const parent = stack[stack.length - 1]
    if (parent) {
      parent.children.push(curr)
    } else {
      roots.push(curr)
    }
    stack.push(curr)
  }

  while (stack.length > 0) {
    finalizeTop(lines.length)
  }

  let totalWords = 0
  if (computeTreeAndWords) {
    if (flat.length === 0) {
      totalWords = countSectionWords(lines.slice(startIdx).join('\n')).wordCount
    } else {
      const preambleEnd = flat[0]!.startLine - 1
      const preambleWords =
        preambleEnd > startIdx
          ? countSectionWords(lines.slice(startIdx, preambleEnd).join('\n')).wordCount
          : 0
      let rootsWords = 0
      for (const r of roots) {
        rootsWords += r.wordCount
      }
      totalWords = preambleWords + rootsWords
    }
  }

  return {
    flat,
    roots,
    totalWords,
    eol,
    bom,
    lines
  }
}

export function parseOutlineChapters(markdown: string): OutlineParseResult {
  const { flat, roots, totalWords } = scanRawSections(markdown ?? '')

  return {
    chapters: roots,
    flatChapters: flat,
    totalWords,
    totalReadingMinutes: totalWords > 0 ? Math.max(1, Math.ceil(totalWords / 250)) : 0
  }
}

function shiftHeadingLevelsInSlice(sectionLines: string[], delta: -1 | 1): string[] {
  let fence: { char: string; len: number } | null = null
  return sectionLines.map((line) => {
    if (!fence) {
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        return line
      }
    } else {
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null
      }
      return line
    }

    const m = ATX_HEADING_RE.exec(line)
    if (!m?.[1]) return line
    const nextLevel = Math.max(1, Math.min(6, m[1].length + delta))
    const rest = m[2] ?? ''
    const hashes = '#'.repeat(nextLevel)
    return rest ? `${hashes} ${rest}` : hashes
  })
}

export function mutateChapterOutline(
  markdown: string,
  request: OutlineReorderRequest,
  guard: OutlineMutationGuard = {}
): OutlineMutationResult {
  if (guard.isReadOnly) {
    return { ok: false, reason: 'read-only', markdown }
  }
  if (guard.isEncryptedDocument) {
    return { ok: false, reason: 'encrypted-blocked', markdown }
  }

  const { flat, eol, bom, lines } = scanRawSections(markdown ?? '', { computeTreeAndWords: false })
  const sourceSec = flat.find((s) => s.id === request.chapterId)
  if (!sourceSec) {
    return { ok: false, reason: 'not-found', markdown }
  }

  const nextLines = [...lines]
  const srcStartIdx = sourceSec.startLine - 1
  const srcEndIdx = sourceSec.subtreeEndLine

  if (request.action === 'promote' || request.action === 'demote') {
    const delta = request.action === 'promote' ? -1 : 1
    if ((delta === -1 && sourceSec.level <= 1) || (delta === 1 && sourceSec.level >= 6)) {
      return { ok: false, reason: 'no-changes', markdown }
    }
    const updatedSlice = shiftHeadingLevelsInSlice(nextLines.slice(srcStartIdx, srcEndIdx), delta)
    nextLines.splice(srcStartIdx, srcEndIdx - srcStartIdx, ...updatedSlice)
    return { ok: true, markdown: `${bom}${nextLines.join(eol)}` }
  }

  const targetSec = flat.find((s) => s.id === request.targetChapterId)
  if (!targetSec || targetSec.id === sourceSec.id) {
    return { ok: false, reason: 'invalid-move', markdown }
  }

  // Prevent moving a parent section into its own subtree
  if (
    targetSec.startLine >= sourceSec.startLine &&
    targetSec.startLine <= sourceSec.subtreeEndLine
  ) {
    return { ok: false, reason: 'invalid-move', markdown }
  }

  const extracted = nextLines.splice(srcStartIdx, srcEndIdx - srcStartIdx)
  const extractedCount = extracted.length

  const adjustedTargetStart =
    targetSec.startLine - 1 > srcStartIdx
      ? targetSec.startLine - 1 - extractedCount
      : targetSec.startLine - 1
  const adjustedTargetEnd =
    targetSec.subtreeEndLine > srcStartIdx
      ? targetSec.subtreeEndLine - extractedCount
      : targetSec.subtreeEndLine

  const insertAt = request.action === 'move-before' ? adjustedTargetStart : adjustedTargetEnd
  if (insertAt < 0 || insertAt > nextLines.length) {
    return { ok: false, reason: 'invalid-move', markdown }
  }

  nextLines.splice(insertAt, 0, ...extracted)
  const resultMarkdown = `${bom}${nextLines.join(eol)}`
  if (resultMarkdown === markdown) {
    return { ok: false, reason: 'no-changes', markdown }
  }

  return { ok: true, markdown: resultMarkdown }
}
