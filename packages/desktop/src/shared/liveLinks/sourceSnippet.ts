import type { SourceLineExtractResult, SourceLineReference } from '@shared/types/liveLinks'

const SOURCE_LINK_RE = /(?<!!)\[([^\]]+)\]\(([^()\s]+)#L(\d+)(?:-L?(\d+))?\)/g
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/

const inferLanguageFromPath = (relPath: string): string => {
  const dot = relPath.lastIndexOf('.')
  if (dot === -1) return 'text'
  return relPath.slice(dot + 1).toLowerCase() || 'text'
}

/**
 * BL-087: Parses standard Markdown source-line links `[name](./src/a.ts#L10-L35)`
 * while strictly ignoring `![[...]]` wiki syntax and fenced code blocks.
 */
export const parseSourceLineLinks = (markdown: string): SourceLineReference[] => {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const refs: SourceLineReference[] = []
  let activeFence: { char: '`' | '~'; len: number } | null = null

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!activeFence) {
      const m = trimmed.match(FENCE_OPEN_RE)
      if (m?.[1]) {
        activeFence = { char: m[1][0] as '`' | '~', len: m[1].length }
        continue
      }
    } else {
      const closeRe = activeFence.char === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/
      const closeMatch = trimmed.match(closeRe)
      if (closeMatch?.[1] && closeMatch[1].length >= activeFence.len) {
        activeFence = null
      }
      continue
    }

    // Strip wiki-style `![[...]]` embeds before scanning standard links
    const sanitizedLine = line.replace(/!\[\[[^\]]*\]\]/g, '')
    SOURCE_LINK_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = SOURCE_LINK_RE.exec(sanitizedLine)) !== null) {
      const label = match[1]?.trim() ?? ''
      const relativePath = match[2]?.trim() ?? ''
      const startLine = Number.parseInt(match[3] ?? '0', 10)
      const rawEnd = match[4] ? Number.parseInt(match[4], 10) : startLine
      if (!relativePath || startLine < 1 || rawEnd < startLine) continue
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(relativePath)) continue

      refs.push({
        label,
        relativePath,
        startLine,
        endLine: rawEnd,
        raw: match[0]
      })
    }
  }

  return refs
}

/**
 * BL-087: Extracts `[startLine..endLine]` from a source file and degrades cleanly
 * if line bounds exceed the file's actual line count.
 */
export const extractSourceLines = (
  sourceContent: string,
  ref: Pick<SourceLineReference, 'relativePath' | 'startLine' | 'endLine'>
): SourceLineExtractResult => {
  if (ref.startLine < 1 || ref.endLine < ref.startLine) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_REFERENCE',
      reason: `Invalid line range L${ref.startLine}-L${ref.endLine}.`
    }
  }

  const normalized = sourceContent.replace(/\r\n?/g, '\n')
  const allLines = normalized.split('\n')
  if (allLines.length > 1 && allLines[allLines.length - 1] === '') {
    allLines.pop()
  }

  if (ref.startLine > allLines.length || ref.endLine > allLines.length) {
    return {
      ok: false,
      degraded: true,
      code: 'RANGE_OUT_OF_BOUNDS',
      reason: `Requested lines L${ref.startLine}-L${ref.endLine} exceed file length (${allLines.length} lines).`
    }
  }

  const slice: Array<{ lineNumber: number; text: string }> = []
  for (let ln = ref.startLine; ln <= ref.endLine; ln += 1) {
    slice.push({
      lineNumber: ln,
      text: allLines[ln - 1] ?? ''
    })
  }

  return {
    ok: true,
    degraded: false,
    relativePath: ref.relativePath,
    language: inferLanguageFromPath(ref.relativePath),
    startLine: ref.startLine,
    endLine: ref.endLine,
    totalLines: allLines.length,
    lines: slice,
    text: slice.map((l) => l.text).join('\n')
  }
}
