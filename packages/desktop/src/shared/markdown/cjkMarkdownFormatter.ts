export interface CjkFormatResult {
  markdown: string
  changed: boolean
}

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/
const ASCII_ALNUM_RE = /[A-Za-z0-9]/

function isCjk(ch: string): boolean {
  return CJK_CHAR_RE.test(ch)
}

function isAsciiAlnum(ch: string): boolean {
  return ASCII_ALNUM_RE.test(ch)
}

function formatProseSegment(segment: string): string {
  // Collapse multiple horizontal spaces inside prose (preserving leading/trailing single space if any)
  const text = segment.replace(/ {2,}/g, ' ')

  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const prev = out.length > 0 ? out[out.length - 1] : ''
    if (prev && ((isCjk(prev) && isAsciiAlnum(ch)) || (isAsciiAlnum(prev) && isCjk(ch)))) {
      out += ' '
    }
    out += ch
  }
  return out
}

function formatInlineLine(line: string): string {
  // Preserve leading indentation + heading/list/blockquote prefix
  const prefixMatch = line.match(/^(\s*(?:>\s*)*(?:#{1,6}(?=\S|\s)|[-*+]|\d+\.)?\s*)(.*)$/)
  let prefix = prefixMatch ? prefixMatch[1] : ''
  const rest = prefixMatch ? prefixMatch[2] : line

  // Normalize `#Heading` -> `# Heading` (excluding `#tag` without space? Standard ATX `#Heading` if `#` at start)
  if (/^\s*#{1,6}$/.test(prefix) && rest.length > 0) {
    prefix = `${prefix} `
  } else if (/^\s*(?:[-*+]|\d+\.)$/.test(prefix) && rest.length > 0) {
    prefix = `${prefix} `
  }

  // Preserve trailing 2-space Markdown hard break if present
  const trailingHardBreak = / {2}$/.test(rest)
  const body = trailingHardBreak ? rest.slice(0, -2) : rest

  let out = ''
  let proseBuf = ''
  let i = 0

  const flushProse = () => {
    if (proseBuf.length > 0) {
      out += formatProseSegment(proseBuf)
      proseBuf = ''
    }
  }

  while (i < body.length) {
    const ch = body[i]

    // 1. Inline code span (`...`)
    if (ch === '`') {
      let tickLen = 1
      while (i + tickLen < body.length && body[i + tickLen] === '`') tickLen++
      const opener = '`'.repeat(tickLen)
      let closeIdx = body.indexOf(opener, i + tickLen)
      while (closeIdx !== -1) {
        const beforeOk = body[closeIdx - 1] !== '`'
        const afterOk = body[closeIdx + tickLen] !== '`'
        if (beforeOk && afterOk) break
        closeIdx = body.indexOf(opener, closeIdx + 1)
      }
      if (closeIdx !== -1) {
        flushProse()
        out += body.slice(i, closeIdx + tickLen)
        i = closeIdx + tickLen
        continue
      }
    }

    // 2. Inline LaTeX ($...$ or $$...$$)
    if (ch === '$' && body[i - 1] !== '\\') {
      const isDouble = body[i + 1] === '$'
      const delimLen = isDouble ? 2 : 1
      const delim = isDouble ? '$$' : '$'
      let closeIdx = body.indexOf(delim, i + delimLen)
      while (closeIdx !== -1 && body[closeIdx - 1] === '\\') {
        closeIdx = body.indexOf(delim, closeIdx + delimLen)
      }
      if (closeIdx !== -1 && closeIdx > i + delimLen) {
        const inner = body.slice(i + delimLen, closeIdx)
        // Avoid treating "$100 ... $200" currency as math when single $ has spaces near edges
        const looksLikeCurrency = !isDouble && (/^\d/.test(inner) && /\s/.test(inner))
        if (!looksLikeCurrency) {
          flushProse()
          out += body.slice(i, closeIdx + delimLen)
          i = closeIdx + delimLen
          continue
        }
      }
    }

    // 3. Markdown link/image destination `](url)` — preserve URL verbatim
    if (ch === ']' && body[i + 1] === '(') {
      let depth = 1
      let j = i + 2
      while (j < body.length && depth > 0) {
        if (body[j] === '\\') {
          j += 2
          continue
        }
        if (body[j] === '(') depth++
        else if (body[j] === ')') depth--
        j++
      }
      if (depth === 0) {
        flushProse()
        out += body.slice(i, j)
        i = j
        continue
      }
    }

    // 4. Autolink `<https://...>` or `<mailto:...>`
    if (ch === '<') {
      const closeGt = body.indexOf('>', i + 1)
      if (closeGt !== -1) {
        const inner = body.slice(i + 1, closeGt)
        if (/^(?:https?:\/\/|mailto:)/i.test(inner)) {
          flushProse()
          out += body.slice(i, closeGt + 1)
          i = closeGt + 1
          continue
        }
      }
    }

    proseBuf += ch
    i++
  }

  flushProse()
  return `${prefix}${out}${trailingHardBreak ? '  ' : ''}`
}

export function formatCjkMarkdown(rawMarkdown: string): CjkFormatResult {
  const eol = rawMarkdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = rawMarkdown.split(/\r?\n/)
  const resultLines: string[] = []

  let i = 0

  // 1. Skip YAML Frontmatter at start of document
  if (lines.length > 0 && lines[0].trim() === '---') {
    resultLines.push(lines[0])
    i = 1
    while (i < lines.length) {
      resultLines.push(lines[i])
      if (lines[i].trim() === '---' || lines[i].trim() === '...') {
        i++
        break
      }
      i++
    }
  }

  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let inMathBlock = false
  let consecutiveBlankLines = 0

  while (i < lines.length) {
    const line = lines[i]

    // 2. Fenced code block tracking
    if (activeFenceChar) {
      resultLines.push(line)
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
      if (closeMatch && closeMatch[1][0] === activeFenceChar && closeMatch[1].length >= activeFenceLen) {
        activeFenceChar = null
        activeFenceLen = 0
      }
      consecutiveBlankLines = 0
      i++
      continue
    }

    const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/)
    if (openMatch) {
      const fence = openMatch[1]
      const info = openMatch[2]
      if (fence[0] !== '`' || !info.includes('`')) {
        activeFenceChar = fence[0] as '`' | '~'
        activeFenceLen = fence.length
        resultLines.push(line)
        consecutiveBlankLines = 0
        i++
        continue
      }
    }

    // 3. Multi-line $$ math block tracking
    if (inMathBlock) {
      resultLines.push(line)
      if (line.trim() === '$$') {
        inMathBlock = false
      }
      consecutiveBlankLines = 0
      i++
      continue
    }
    if (line.trim() === '$$') {
      inMathBlock = true
      resultLines.push(line)
      consecutiveBlankLines = 0
      i++
      continue
    }

    // 4. Collapse excessive blank lines (max 1 blank line between blocks)
    if (line.trim() === '') {
      consecutiveBlankLines++
      if (consecutiveBlankLines <= 1) {
        resultLines.push('')
      }
      i++
      continue
    }

    consecutiveBlankLines = 0
    resultLines.push(formatInlineLine(line))
    i++
  }

  const nextMarkdown = resultLines.join(eol)
  return {
    markdown: nextMarkdown,
    changed: nextMarkdown !== rawMarkdown
  }
}
