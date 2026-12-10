export interface TopLevelBlockRange {
  blockIndex: number
  startLine: number
  endLine: number
}

export interface BlockLineTarget extends TopLevelBlockRange {
  line: number
  intraBlockLineOffset: number
}

export function clampLineNumber(line: number, totalLines: number): number {
  if (!Number.isFinite(line) || totalLines <= 0) return 1
  const normalized = Math.trunc(line)
  if (normalized < 1) return 1
  if (normalized > totalLines) return totalLines
  return normalized
}

/**
 * Indexes top-level Markdown block line ranges (`1`-based inclusive) so a CLI
 * `:line` target can deterministically resolve `sourceLineStart -> blockIndex`
 * before materializing a windowed virtual segment via `revealBlock`.
 */
export function indexTopLevelMarkdownBlocks(markdown: string): {
  totalLines: number
  blocks: TopLevelBlockRange[]
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const totalLines = lines.length
  const blocks: TopLevelBlockRange[] = []

  let i = 0
  // Optional YAML frontmatter at line 1
  if (lines[0]?.trim() === '---') {
    let end = -1
    for (let j = 1; j < totalLines; j += 1) {
      const trimmed = lines[j].trim()
      if (trimmed === '---' || trimmed === '...') {
        end = j
        break
      }
    }
    if (end !== -1) {
      blocks.push({ blockIndex: blocks.length, startLine: 1, endLine: end + 1 })
      i = end + 1
    }
  }

  while (i < totalLines) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      i += 1
      continue
    }

    const startLine = i + 1

    // Fenced code block (``` or ~~~)
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0]
      const fenceLen = fenceMatch[1].length
      let j = i + 1
      while (j < totalLines) {
        const closeMatch = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`).exec(lines[j])
        if (closeMatch) {
          j += 1
          break
        }
        j += 1
      }
      blocks.push({ blockIndex: blocks.length, startLine, endLine: j })
      i = j
      continue
    }

    // ATX heading (# ...)
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
      blocks.push({ blockIndex: blocks.length, startLine, endLine: startLine })
      i += 1
      continue
    }

    // Thematic break (---, ***, ___)
    if (/^ {0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
      blocks.push({ blockIndex: blocks.length, startLine, endLine: startLine })
      i += 1
      continue
    }

    // Blockquote (> ...)
    if (/^ {0,3}>/.test(line)) {
      let j = i + 1
      while (j < totalLines && lines[j].trim() !== '' && /^ {0,3}>/.test(lines[j])) {
        j += 1
      }
      blocks.push({ blockIndex: blocks.length, startLine, endLine: j })
      i = j
      continue
    }

    // List (-, *, +, 1.)
    if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+/.test(line)) {
      let j = i + 1
      while (j < totalLines) {
        if (lines[j].trim() === '') {
          if (
            j + 1 < totalLines &&
            (/^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+/.test(lines[j + 1]) || /^ {2,}/.test(lines[j + 1]))
          ) {
            j += 1
            continue
          }
          break
        }
        if (/^ {0,3}#{1,6}(?:\s|$)/.test(lines[j]) || /^ {0,3}(`{3,}|~{3,})/.test(lines[j])) {
          break
        }
        j += 1
      }
      blocks.push({ blockIndex: blocks.length, startLine, endLine: j })
      i = j
      continue
    }

    // Paragraph / Setext heading / GFM table: consume until blank line or block starter
    let j = i + 1
    while (j < totalLines) {
      const next = lines[j]
      if (next.trim() === '') break
      if (
        /^ {0,3}#{1,6}(?:\s|$)/.test(next) ||
        /^ {0,3}(`{3,}|~{3,})/.test(next) ||
        /^ {0,3}>/.test(next)
      ) {
        break
      }
      j += 1
    }
    blocks.push({ blockIndex: blocks.length, startLine, endLine: j })
    i = j
  }

  return { totalLines, blocks }
}

export function resolveBlockTargetForLine(
  markdown: string,
  targetLine: number
): BlockLineTarget | null {
  if (!Number.isInteger(targetLine) || targetLine <= 0) return null
  const { totalLines, blocks } = indexTopLevelMarkdownBlocks(markdown)
  if (blocks.length === 0) return null

  const clamped = clampLineNumber(targetLine, totalLines)
  let matched = blocks[blocks.length - 1]
  for (const block of blocks) {
    if (clamped <= block.endLine) {
      matched = block
      break
    }
  }

  return {
    ...matched,
    line: clamped,
    intraBlockLineOffset: Math.max(0, clamped - matched.startLine)
  }
}
