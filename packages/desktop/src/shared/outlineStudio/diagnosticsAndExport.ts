import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import type { OutlineDiagnostic } from '../types/outlineStudio'
import { parseOutlineChapters } from './chapterTree'

const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([A-Za-z0-9_-]+)\]:/
const FOOTNOTE_REF_RE = /\[\^([A-Za-z0-9_-]+)\](?!:)/g
const INLINE_CODE_SPAN_RE = /(`+)([^`]*?)\1/g

function slugifyHeading(title: string): string {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section'
  )
}

/**
 * Analyze structural health (BL-097/098/108/109):
 * heading-level-skip, empty-section, duplicate-heading, orphaned-footnote.
 */
export function analyzeOutlineDiagnostics(markdown: string): OutlineDiagnostic[] {
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const fmEnd = detectFrontmatterEnd(lines)
  const startIdx = fmEnd >= 0 ? fmEnd + 1 : 0

  const diagnostics: OutlineDiagnostic[] = []
  const headings: Array<{ level: number; title: string; normalized: string; line: number }> = []
  const footnoteDefs = new Map<string, number>()
  const footnoteRefs = new Map<string, number>()

  let fence: { char: string; len: number } | null = null

  for (let i = startIdx; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? ''
    if (!fence) {
      const opened = matchFenceOpen(rawLine)
      if (opened) {
        fence = opened
        continue
      }
    } else {
      if (isFenceClose(rawLine, fence.char, fence.len)) {
        fence = null
      }
      continue
    }

    const lineNum = i + 1
    const headingMatch = ATX_HEADING_RE.exec(rawLine)
    if (headingMatch?.[1]) {
      const level = headingMatch[1].length
      const title = (headingMatch[2] ?? '').replace(/[ \t]+#+$/, '').trim() || 'Untitled'
      headings.push({
        level,
        title,
        normalized: title.toLowerCase(),
        line: lineNum
      })
      continue
    }

    const defMatch = FOOTNOTE_DEF_RE.exec(rawLine)
    if (defMatch?.[1] && !footnoteDefs.has(defMatch[1])) {
      footnoteDefs.set(defMatch[1], lineNum)
    }

    const cleanLine = rawLine.replace(INLINE_CODE_SPAN_RE, (full) => ' '.repeat(full.length))
    FOOTNOTE_REF_RE.lastIndex = 0
    let refMatch: RegExpExecArray | null
    while ((refMatch = FOOTNOTE_REF_RE.exec(cleanLine)) !== null) {
      const id = refMatch[1]
      if (id && !footnoteRefs.has(id)) {
        footnoteRefs.set(id, lineNum)
      }
    }
  }

  const seenHeadings = new Map<string, number>()
  for (let idx = 0; idx < headings.length; idx += 1) {
    const curr = headings[idx]
    if (!curr) continue

    const prev = idx > 0 ? headings[idx - 1] : undefined
    if (prev && curr.level > prev.level + 1) {
      diagnostics.push({
        id: `heading-level-skip:${curr.line}`,
        ruleId: 'heading-level-skip',
        severity: 'warning',
        line: curr.line,
        title: `Heading skip (H${prev.level} → H${curr.level})`,
        message: `"${curr.title}" jumps from H${prev.level} to H${curr.level}.`,
        target: curr.title
      })
    }

    const next = headings[idx + 1]
    const sliceStart = curr.line
    const sliceEnd = next ? next.line - 1 : lines.length
    const hasContent = lines.slice(sliceStart, sliceEnd).some((l) => l.trim().length > 0)
    if (!hasContent && (!next || next.level <= curr.level)) {
      diagnostics.push({
        id: `empty-section:${curr.line}`,
        ruleId: 'empty-section',
        severity: 'warning',
        line: curr.line,
        title: 'Empty section',
        message: `Section "${curr.title}" has no content before the next chapter.`,
        target: curr.title
      })
    }

    if (seenHeadings.has(curr.normalized)) {
      const firstLine = seenHeadings.get(curr.normalized)
      diagnostics.push({
        id: `duplicate-heading:${curr.line}`,
        ruleId: 'duplicate-heading',
        severity: 'warning',
        line: curr.line,
        title: 'Duplicate heading',
        message: `"${curr.title}" repeats an earlier heading at line ${firstLine ?? 1}.`,
        target: curr.title
      })
    } else {
      seenHeadings.set(curr.normalized, curr.line)
    }
  }

  for (const [fnId, refLine] of footnoteRefs.entries()) {
    if (!footnoteDefs.has(fnId)) {
      diagnostics.push({
        id: `orphaned-footnote:ref:${fnId}:${refLine}`,
        ruleId: 'orphaned-footnote',
        severity: 'error',
        line: refLine,
        title: 'Missing footnote definition',
        message: `Footnote reference [^${fnId}] has no matching [^${fnId}]: definition.`,
        target: fnId
      })
    }
  }

  for (const [fnId, defLine] of footnoteDefs.entries()) {
    if (!footnoteRefs.has(fnId)) {
      diagnostics.push({
        id: `orphaned-footnote:def:${fnId}:${defLine}`,
        ruleId: 'orphaned-footnote',
        severity: 'warning',
        line: defLine,
        title: 'Unused footnote definition',
        message: `Footnote definition [^${fnId}]: is not referenced in document body.`,
        target: fnId
      })
    }
  }

  diagnostics.sort((a, b) => a.line - b.line)
  return diagnostics
}

export function exportOutlineSummary(
  markdown: string,
  format: 'markdown' | 'text' = 'markdown'
): string {
  const parsed = parseOutlineChapters(markdown)
  if (parsed.flatChapters.length === 0) return ''

  const minLevel = parsed.flatChapters.reduce((min, ch) => Math.min(min, ch.level), 6)
  return parsed.flatChapters
    .map((ch) => {
      const indent = '  '.repeat(Math.max(0, ch.level - minLevel))
      if (format === 'text') {
        return `${indent}${ch.title} (${ch.wordCount} words)`
      }
      const slug = slugifyHeading(ch.title)
      return `${indent}- [${ch.title}](#${slug})`
    })
    .join('\n')
}
