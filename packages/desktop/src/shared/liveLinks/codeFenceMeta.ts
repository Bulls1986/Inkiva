import type { CodeFenceLineAnnotation, CodeFenceMetadata } from '@shared/types/liveLinks'

const parseHighlightRanges = (rawSet: string): number[] => {
  const result = new Set<number>()
  for (const part of rawSet.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const rangeMatch = trimmed.match(/^(\d+)\s*-\s*(\d+)$/)
    if (rangeMatch?.[1] && rangeMatch[2]) {
      const a = Number.parseInt(rangeMatch[1], 10)
      const b = Number.parseInt(rangeMatch[2], 10)
      if (a >= 1 && b >= a && b - a <= 500) {
        for (let ln = a; ln <= b; ln += 1) result.add(ln)
      }
      continue
    }
    const single = Number.parseInt(trimmed, 10)
    if (Number.isInteger(single) && single >= 1) {
      result.add(single)
    }
  }
  return Array.from(result).sort((x, y) => x - y)
}

/**
 * BL-089: Parses VitePress / Pandoc fenced code info strings including:
 * - `{2,4-6}` highlighted lines
 * - `diff` line marker mode
 * - `title="app.ts"` / `[app.ts]` filename metadata
 * - `showLineNumbers` / `showLineNumbers=N` / `.numberLines` / `startFrom="N"`
 */
export const parseCodeFenceMetadata = (infoString: string): CodeFenceMetadata => {
  const rawMeta = (infoString ?? '').trim()
  if (!rawMeta) {
    return {
      language: '',
      rawMeta: '',
      highlightedLines: [],
      diffMode: false,
      showLineNumbers: false,
      startLineNumber: 1
    }
  }

  const tokens = rawMeta.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
  const firstToken = tokens[0] ?? ''
  const language = firstToken.replace(/^[.{]/, '').toLowerCase()

  let title: string | undefined
  const highlighted = new Set<number>()
  let diffMode = language === 'diff'
  let showLineNumbers = false
  let startLineNumber = 1

  const titleAttr = rawMeta.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s}]+))/i)
  if (titleAttr) {
    title = (titleAttr[1] ?? titleAttr[2] ?? titleAttr[3] ?? '').trim() || undefined
  } else {
    const bracketMatch = rawMeta.match(/\[([^\]\s][^\]]*)\]/)
    if (bracketMatch?.[1]) {
      title = bracketMatch[1].trim()
    }
  }

  for (const braceMatch of rawMeta.matchAll(/\{([0-9,\s-]+)\}/g)) {
    if (braceMatch[1]) {
      for (const ln of parseHighlightRanges(braceMatch[1])) {
        highlighted.add(ln)
      }
    }
  }

  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (lower === 'diff' || lower === ':diff') {
      diffMode = true
    } else if (lower === 'showlinenumbers' || lower === '.numberlines' || lower === 'numberlines') {
      showLineNumbers = true
    } else {
      const startEq = token.match(/^(?:showlinenumbers|startfrom)\s*=\s*["']?(\d+)["']?$/i)
      if (startEq?.[1]) {
        const start = Number.parseInt(startEq[1], 10)
        if (start >= 1) {
          showLineNumbers = true
          startLineNumber = start
        }
      }
    }
  }

  return {
    language,
    rawMeta,
    ...(title ? { title } : {}),
    highlightedLines: Array.from(highlighted).sort((a, b) => a - b),
    diffMode,
    showLineNumbers,
    startLineNumber
  }
}

export const annotateCodeFenceLines = (
  lines: readonly string[],
  meta: CodeFenceMetadata
): CodeFenceLineAnnotation[] => {
  const highlightSet = new Set(meta.highlightedLines)
  return lines.map((line, index) => {
    const lineNumber = meta.startLineNumber + index
    const highlighted = highlightSet.has(lineNumber)

    if (!meta.diffMode) {
      return { lineNumber, text: line, highlighted }
    }

    if (line.startsWith('+')) {
      return { lineNumber, text: line.slice(1), highlighted, diffKind: 'add' }
    }
    if (line.startsWith('-')) {
      return { lineNumber, text: line.slice(1), highlighted, diffKind: 'del' }
    }
    return { lineNumber, text: line, highlighted, diffKind: 'neutral' }
  })
}
