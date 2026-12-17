export interface ProtectedSpan {
  from: number
  to: number
  kind: 'frontmatter' | 'code-fence' | 'inline-code' | 'url'
}

export interface CollectProtectedSpansOptions {
  includeFrontmatter?: boolean
  includeCodeFences?: boolean
  includeInlineCode?: boolean
  includeUrls?: boolean
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/
const MD_LINK_DEST_RE = /!?\[[^\]]*\]\(([^)\n]+)\)/g
const ANGLE_URL_RE = /<(https?:\/\/[^>\s]+)>/gi
const BARE_URL_RE = /\bhttps?:\/\/[^\s)>\]"'`]+/gi

/**
 * Collect sorted offset spans (UTF-16 indices) that should be skipped by text scanners/transforms.
 */
export function collectProtectedSpans(
  markdown: string,
  options: CollectProtectedSpansOptions = {}
): ProtectedSpan[] {
  const {
    includeFrontmatter = true,
    includeCodeFences = true,
    includeInlineCode = true,
    includeUrls = true
  } = options

  const spans: ProtectedSpan[] = []
  const text = markdown ?? ''
  if (!text) return spans

  let pos = 0
  const lines = text.split('\n')
  const lineOffsets: Array<{ from: number; to: number; line: string }> = []
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? ''
    const from = pos
    const to = from + rawLine.length
    lineOffsets.push({ from, to, line: rawLine.replace(/\r$/, '') })
    pos = to + 1
  }

  let idx = 0
  if (includeFrontmatter && lineOffsets.length >= 3 && lineOffsets[0]?.line.trim() === '---') {
    for (let i = 1; i < lineOffsets.length; i += 1) {
      const t = lineOffsets[i]?.line.trim()
      if (t === '---' || t === '...') {
        spans.push({
          from: 0,
          to: lineOffsets[i]!.to,
          kind: 'frontmatter'
        })
        idx = i + 1
        break
      }
    }
  }

  let activeFence: { char: string; len: number; from: number } | null = null
  const codeLineIndices = new Set<number>()

  if (includeCodeFences) {
    for (let i = idx; i < lineOffsets.length; i += 1) {
      const entry = lineOffsets[i]!
      const match = FENCE_OPEN_RE.exec(entry.line)
      if (!activeFence) {
        if (match) {
          const fence = match[1] ?? '```'
          activeFence = { char: fence[0]!, len: fence.length, from: entry.from }
          codeLineIndices.add(i)
        }
      } else {
        codeLineIndices.add(i)
        const trimmed = entry.line.trim()
        if (
          trimmed.startsWith(activeFence.char.repeat(activeFence.len)) &&
          trimmed.replace(new RegExp(`^\\${activeFence.char}+`), '').trim() === ''
        ) {
          spans.push({ from: activeFence.from, to: entry.to, kind: 'code-fence' })
          activeFence = null
        }
      }
    }
    if (activeFence) {
      spans.push({ from: activeFence.from, to: text.length, kind: 'code-fence' })
    }
  }

  if (includeInlineCode) {
    for (let i = idx; i < lineOffsets.length; i += 1) {
      if (codeLineIndices.has(i)) continue
      const entry = lineOffsets[i]!
      const inlineRe = /(`+)([^`]*?)\1/g
      let m: RegExpExecArray | null
      while ((m = inlineRe.exec(entry.line)) !== null) {
        spans.push({
          from: entry.from + m.index,
          to: entry.from + m.index + m[0].length,
          kind: 'inline-code'
        })
      }
    }
  }

  if (includeUrls) {
    for (let i = idx; i < lineOffsets.length; i += 1) {
      if (codeLineIndices.has(i)) continue
      const entry = lineOffsets[i]!
      MD_LINK_DEST_RE.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = MD_LINK_DEST_RE.exec(entry.line)) !== null) {
        const dest = m[1] ?? ''
        const destOffset = m[0].lastIndexOf(dest)
        if (destOffset >= 0) {
          const absFrom = entry.from + m.index + destOffset
          spans.push({ from: absFrom, to: absFrom + dest.length, kind: 'url' })
        }
      }
      ANGLE_URL_RE.lastIndex = 0
      while ((m = ANGLE_URL_RE.exec(entry.line)) !== null) {
        spans.push({
          from: entry.from + m.index,
          to: entry.from + m.index + m[0].length,
          kind: 'url'
        })
      }
      BARE_URL_RE.lastIndex = 0
      while ((m = BARE_URL_RE.exec(entry.line)) !== null) {
        spans.push({
          from: entry.from + m.index,
          to: entry.from + m.index + m[0].length,
          kind: 'url'
        })
      }
    }
  }

  spans.sort((a, b) => a.from - b.from || b.to - a.to)
  return mergeOverlappingSpans(spans)
}

function mergeOverlappingSpans(sorted: ProtectedSpan[]): ProtectedSpan[] {
  if (sorted.length <= 1) return sorted
  const merged: ProtectedSpan[] = [sorted[0]!]
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!
    const prev = merged[merged.length - 1]!
    if (curr.from <= prev.to) {
      if (curr.to > prev.to) {
        prev.to = curr.to
      }
    } else {
      merged.push(curr)
    }
  }
  return merged
}

export function isOffsetProtected(
  from: number,
  to: number,
  spans: readonly ProtectedSpan[]
): boolean {
  let lo = 0
  let hi = spans.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const span = spans[mid]!
    if (to <= span.from) {
      hi = mid - 1
    } else if (from >= span.to) {
      lo = mid + 1
    } else {
      return true
    }
  }
  return false
}

export function buildLineStartOffsets(text: string): number[] {
  const starts: number[] = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1)
    }
  }
  return starts
}

export function offsetToLineNumber(offset: number, lineStarts: readonly number[]): number {
  let lo = 0
  let hi = lineStarts.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lineStarts[mid]! <= offset) {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return Math.max(1, hi + 1)
}
