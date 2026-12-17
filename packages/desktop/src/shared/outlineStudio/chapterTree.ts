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
  parent: InternalSection | null
}

function scanRawSections(markdown: string): {
  flat: InternalSection[]
  totalWords: number
  eol: '\n' | '\r\n'
  bom: string
  lines: string[]
} {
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
        wordCount: 0,
        cjkCount: 0,
        readingMinutes: 0,
        children: [],
        parent: null
      })
    }
  }

  for (let idx = 0; idx < flat.length; idx += 1) {
    const curr = flat[idx]
    if (!curr) continue
    const nextHeading = flat[idx + 1]
    curr.endLine = nextHeading ? nextHeading.startLine - 1 : lines.length

    let subtreeEnd = lines.length
    for (let j = idx + 1; j < flat.length; j += 1) {
      const candidate = flat[j]
      if (candidate && candidate.level <= curr.level) {
        subtreeEnd = candidate.startLine - 1
        break
      }
    }
    curr.subtreeEndLine = subtreeEnd

    const ownSlice = lines.slice(curr.startLine - 1, curr.endLine).join('\n')
    const ownMetrics = countSectionWords(ownSlice)
    const subSlice = lines.slice(curr.startLine - 1, curr.subtreeEndLine).join('\n')
    const subMetrics = countSectionWords(subSlice)
    curr.ownWordCount = ownMetrics.wordCount
    curr.wordCount = subMetrics.wordCount
    curr.cjkCount = subMetrics.cjkCount
    curr.readingMinutes = subMetrics.readingMinutes
  }

  const bodyMetrics = countSectionWords(lines.slice(startIdx).join('\n'))
  return {
    flat,
    totalWords: bodyMetrics.wordCount,
    eol,
    bom,
    lines
  }
}

export function parseOutlineChapters(markdown: string): OutlineParseResult {
  const { flat, totalWords } = scanRawSections(markdown ?? '')
  const roots: OutlineChapterNode[] = []
  const stack: InternalSection[] = []

  const publicNodes = flat.map((sec) => {
    const node: OutlineChapterNode = {
      id: sec.id,
      level: sec.level,
      title: sec.title,
      startLine: sec.startLine,
      endLine: sec.subtreeEndLine,
      ownWordCount: sec.ownWordCount,
      wordCount: sec.wordCount,
      cjkCount: sec.cjkCount,
      readingMinutes: sec.readingMinutes,
      children: []
    }
    return { sec, node }
  })

  for (const item of publicNodes) {
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= item.sec.level) {
      stack.pop()
    }
    const parentSec = stack[stack.length - 1]
    if (parentSec) {
      const parentPublic = publicNodes.find((p) => p.sec.id === parentSec.id)
      if (parentPublic) {
        parentPublic.node.children.push(item.node)
      }
    } else {
      roots.push(item.node)
    }
    stack.push(item.sec)
  }

  return {
    chapters: roots,
    flatChapters: publicNodes.map((p) => p.node),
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

  const { flat, eol, bom, lines } = scanRawSections(markdown ?? '')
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
