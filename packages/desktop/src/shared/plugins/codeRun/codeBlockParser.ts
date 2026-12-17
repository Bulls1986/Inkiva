import type { CodeRunLanguage, ExecutableCodeBlock } from '@shared/types/codeRun'
import type { CodeExecutionOutputEntry } from '@shared/types/contracts'

const LANGUAGE_ALIASES: Record<string, CodeRunLanguage> = {
  python: 'python',
  python3: 'python',
  py: 'python',
  bash: 'bash',
  sh: 'sh',
  js: 'node',
  javascript: 'node',
  node: 'node'
}

export function normalizeExecutableLanguage(rawLang: string): CodeRunLanguage | null {
  const token = rawLang.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  return LANGUAGE_ALIASES[token] ?? null
}

function extractExplicitBlockId(infoString: string): string | null {
  const braceMatch = /\{#([A-Za-z0-9_-]+)\}/.exec(infoString)
  if (braceMatch?.[1]) return braceMatch[1]
  const attrMatch = /(?:^|\s)id=([A-Za-z0-9_-]+)(?:\s|$)/.exec(infoString)
  if (attrMatch?.[1]) return attrMatch[1]
  return null
}

/**
 * Parses fenced code blocks supporting BL-072 execution (`python`, `bash`, `sh`,
 * `js`/`javascript`/`node`) while keeping top-level CommonMark block indices
 * aligned with Muya's `.mu-container` / `.mu-virtual-segment` children.
 */
export function parseExecutableCodeBlocks(markdown: string): ExecutableCodeBlock[] {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const totalLines = lines.length
  const results: ExecutableCodeBlock[] = []

  let blockIndex = 0
  let execOrdinal = 0
  let i = 0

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
      blockIndex += 1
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
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0]
      const fenceLen = fenceMatch[1].length
      const infoString = fenceMatch[2].trim()
      let j = i + 1
      let closed = false
      while (j < totalLines) {
        if (new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`).test(lines[j])) {
          closed = true
          j += 1
          break
        }
        j += 1
      }

      const rawLang = infoString.split(/\s+/)[0] ?? ''
      const language = normalizeExecutableLanguage(rawLang)
      if (language) {
        const bodyEndIndex = closed ? j - 1 : j
        const code = lines.slice(i + 1, bodyEndIndex).join('\n')
        const explicitId = extractExplicitBlockId(infoString)
        const blockId = explicitId ?? `exec-${execOrdinal}`
        execOrdinal += 1
        results.push({
          blockId,
          language,
          rawLanguage: rawLang,
          blockIndex,
          startLine,
          endLine: j,
          code
        })
      }

      blockIndex += 1
      i = j
      continue
    }

    if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
      blockIndex += 1
      i += 1
      continue
    }

    if (/^ {0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
      blockIndex += 1
      i += 1
      continue
    }

    if (/^ {0,3}>/.test(line)) {
      let j = i + 1
      while (j < totalLines && lines[j].trim() !== '' && /^ {0,3}>/.test(lines[j])) {
        j += 1
      }
      blockIndex += 1
      i = j
      continue
    }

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
      blockIndex += 1
      i = j
      continue
    }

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
    blockIndex += 1
    i = j
  }

  return results
}

function chooseSafeBacktickFence(text: string): string {
  let maxRun = 2
  const matches = text.match(/`+/g)
  if (matches) {
    for (const run of matches) {
      if (run.length > maxRun) {
        maxRun = run.length
      }
    }
  }
  return '`'.repeat(maxRun + 1)
}

export function formatCodeExecutionOutputText(
  entry: CodeExecutionOutputEntry,
  noOutputText = '(No output)'
): string {
  const parts: string[] = []
  const out = entry.stdout.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  const err = entry.stderr.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  if (out) parts.push(out)
  if (err) {
    parts.push(out ? `[stderr]\n${err}` : err)
  }
  if (parts.length === 0) {
    return noOutputText
  }
  return parts.join('\n')
}

export function insertCodeExecutionOutputBlock(
  markdown: string,
  targetBlock: Pick<ExecutableCodeBlock, 'endLine'>,
  entry: CodeExecutionOutputEntry,
  noOutputText = '(No output)'
): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const insertAfterIndex = Math.max(0, Math.min(lines.length, targetBlock.endLine))
  const body = formatCodeExecutionOutputText(entry, noOutputText)
  const fence = chooseSafeBacktickFence(body)
  const insertedLines = [`${fence}text`, ...body.split('\n'), fence]

  const before = lines.slice(0, insertAfterIndex)
  const after = lines.slice(insertAfterIndex)
  const needLeadingBlank = before.length > 0 && before[before.length - 1] !== ''
  const needTrailingBlank = after.length > 0 && after[0] !== ''

  const merged = [
    ...before,
    ...(needLeadingBlank ? [''] : []),
    ...insertedLines,
    ...(needTrailingBlank ? [''] : []),
    ...after
  ]

  return merged.join(eol)
}
