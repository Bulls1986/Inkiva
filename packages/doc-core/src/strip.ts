import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from './outline'
import type { StripOptions, StripResult } from './types'

const stripComments = (lines: string[]): { lines: string[]; removedCount: number } => {
  let fence: { char: string; len: number } | null = null
  let inComment = false
  let removedCount = 0
  const out: string[] = []

  for (const line of lines) {
    if (!inComment) {
      if (fence) {
        if (isFenceClose(line, fence.char, fence.len)) fence = null
        out.push(line)
        continue
      }
      const open = matchFenceOpen(line)
      if (open) {
        fence = open
        out.push(line)
        continue
      }
    }
    let res = ''
    let i = 0
    let ticks = 0
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf('-->', i)
        if (end === -1) break
        inComment = false
        i = end + 3
        continue
      }
      if (line[i] === '`') {
        let count = 0
        while (i + count < line.length && line[i + count] === '`') count++
        ticks = ticks === 0 ? count : ticks === count ? 0 : ticks
        res += line.slice(i, i + count)
        i += count
        continue
      }
      if (ticks === 0 && line.startsWith('<!--', i)) {
        removedCount++
        const end = line.indexOf('-->', i + 4)
        if (end === -1) {
          inComment = true
          break
        }
        i = end + 3
        continue
      }
      res += line[i++]
    }
    if (!inComment || res.length > 0) out.push(res)
  }
  return { lines: out, removedCount }
}

export function stripFrontmatterAndComments(markdown: string, options?: StripOptions): StripResult {
  const stripFm = options?.stripFrontmatter ?? true
  const stripHtml = options?.stripHtmlComments ?? true
  let lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let removedFrontmatter = false
  let leadingRemovedLines = 0

  if (stripFm) {
    const fmEnd = detectFrontmatterEnd(lines)
    if (fmEnd !== -1) {
      removedFrontmatter = true
      leadingRemovedLines = fmEnd + 1
      lines = lines.slice(fmEnd + 1)
    }
  }

  const res = stripHtml ? stripComments(lines) : { lines, removedCount: 0 }
  return {
    content: res.lines.join('\n'),
    removedFrontmatter,
    removedCommentCount: res.removedCount,
    leadingRemovedLines
  }
}
