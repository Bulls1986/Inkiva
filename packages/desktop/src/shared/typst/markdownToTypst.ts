import type {
  TypstMarginPreset,
  TypstPaperSize,
  TypstTemplateId
} from '../types/typstExport'

export interface TypstDocumentOptions {
  template: TypstTemplateId
  paperSize: TypstPaperSize
  margin: TypstMarginPreset
  title?: string | null
  fontSizePt?: number
  fontFamily?: string
}

interface FrontmatterMeta {
  title?: string
  author?: string
  date?: string
}

const DEFAULT_SANS_FONTS =
  '("PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", "Inter", "Helvetica Neue", "Arial")'
const DEFAULT_SERIF_FONTS =
  '("Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "Georgia", "Times New Roman")'
const DEFAULT_MONO_FONTS =
  '("JetBrains Mono", "SF Mono", "Menlo", "Consolas", "Noto Sans Mono CJK SC")'

export function escapeTypstString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
}

export function escapeTypstText(value: string): string {
  return value
    .replace(/([\\#$*_`<>@[\]~])/g, '\\$1')
    .replace(/\/(?=[/*])/g, '\\/')
}

function extractFrontmatter(markdown: string): { meta: FrontmatterMeta; body: string } {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized)
  if (!match) {
    return { meta: {}, body: normalized }
  }
  const meta: FrontmatterMeta = {}
  for (const line of match[1].split('\n')) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+?)\s*$/.exec(line)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const rawVal = kv[2].replace(/^['"]|['"]$/g, '').trim()
    if (!rawVal) continue
    if (key === 'title') meta.title = rawVal
    if (key === 'author') meta.author = rawVal
    if (key === 'date') meta.date = rawVal
  }
  return { meta, body: normalized.slice(match[0].length) }
}

function replaceLatexCommandBraces(
  input: string,
  command: string,
  argCount: number,
  formatter: (args: string[]) => string
): string {
  const needle = `\\${command}`
  let out = ''
  let i = 0
  while (i < input.length) {
    const idx = input.indexOf(needle, i)
    if (idx === -1) {
      out += input.slice(i)
      break
    }
    const nextChar = input[idx + needle.length]
    if (nextChar && /[A-Za-z]/.test(nextChar)) {
      out += input.slice(i, idx + needle.length)
      i = idx + needle.length
      continue
    }
    out += input.slice(i, idx)
    let cursor = idx + needle.length
    const args: string[] = []
    let parsedAll = true
    for (let a = 0; a < argCount; a += 1) {
      while (cursor < input.length && /\s/.test(input[cursor])) {
        cursor += 1
      }
      if (input[cursor] !== '{') {
        parsedAll = false
        break
      }
      let depth = 1
      const start = cursor + 1
      cursor += 1
      while (cursor < input.length && depth > 0) {
        if (input[cursor] === '{' && input[cursor - 1] !== '\\') depth += 1
        else if (input[cursor] === '}' && input[cursor - 1] !== '\\') depth -= 1
        cursor += 1
      }
      if (depth !== 0) {
        parsedAll = false
        break
      }
      args.push(input.slice(start, cursor - 1))
    }
    if (!parsedAll) {
      out += needle
      i = idx + needle.length
      continue
    }
    out += formatter(args)
    i = cursor
  }
  return out
}

export function convertLatexMathToTypst(latex: string, display: boolean): string {
  let expr = latex.trim()
  // Iteratively expand common nested LaTeX commands before symbol replacement.
  for (let pass = 0; pass < 4; pass += 1) {
    const before = expr
    expr = replaceLatexCommandBraces(expr, 'frac', 2, ([a, b]) => `frac(${a}, ${b})`)
    expr = replaceLatexCommandBraces(expr, 'dfrac', 2, ([a, b]) => `frac(${a}, ${b})`)
    expr = replaceLatexCommandBraces(expr, 'tfrac', 2, ([a, b]) => `frac(${a}, ${b})`)
    expr = replaceLatexCommandBraces(expr, 'sqrt', 1, ([a]) => `sqrt(${a})`)
    expr = replaceLatexCommandBraces(expr, 'text', 1, ([a]) => `"${escapeTypstString(a)}"`)
    expr = replaceLatexCommandBraces(expr, 'mathrm', 1, ([a]) => `upright(${a})`)
    expr = replaceLatexCommandBraces(expr, 'mathbf', 1, ([a]) => `bold(${a})`)
    expr = replaceLatexCommandBraces(expr, 'vec', 1, ([a]) => `arrow(${a})`)
    expr = replaceLatexCommandBraces(expr, 'hat', 1, ([a]) => `hat(${a})`)
    expr = replaceLatexCommandBraces(expr, 'bar', 1, ([a]) => `overline(${a})`)
    if (expr === before) break
  }

  expr = expr
    .replace(/\\left\s*([([{|.])/g, (_m, ch: string) => (ch === '.' ? '' : ch))
    .replace(/\\right\s*([\])}|.])/g, (_m, ch: string) => (ch === '.' ? '' : ch))
    .replace(/\\(cdot|times|div|pm|mp|leq|geq|neq|approx|equiv|infty|partial|nabla|forall|exists|in|notin|subset|subseteq|cup|cap|to|rightarrow|leftarrow|Rightarrow|Leftrightarrow|sum|prod|int|oint|lim|sin|cos|tan|log|ln|exp|alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega)\b/g, '$1')
    .replace(/\^\{([^{}]+)\}/g, '^($1)')
    .replace(/_\{([^{}]+)\}/g, '_($1)')
    .replace(/\\,/g, ' thin ')
    .replace(/\\;/g, ' med ')
    .replace(/\\quad\b/g, ' quad ')
    .replace(/\\qquad\b/g, ' wide ')
    .replace(/\$/g, '\\$')

  if (display) {
    return `$ ${expr} $`
  }
  return `$${expr}$`
}

function normalizeImageSrc(rawSrc: string): { kind: 'local' | 'remote'; value: string } {
  const trimmed = rawSrc.trim().replace(/^<|>$/g, '')
  if (/^(https?:|data:)/i.test(trimmed)) {
    return { kind: 'remote', value: trimmed }
  }
  let cleaned = trimmed
  if (cleaned.toLowerCase().startsWith('file://')) {
    try {
      const parsed = new URL(cleaned)
      cleaned = decodeURIComponent(parsed.pathname)
    } catch {
      cleaned = cleaned.replace(/^file:\/\//i, '')
    }
  }
  cleaned = cleaned.replace(/\\/g, '/').replace(/^\.\//, '')
  return { kind: 'local', value: cleaned }
}

function findClosingDelimiter(text: string, from: number, delimiter: string): number {
  let i = from
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text.startsWith(delimiter, i)) {
      return i
    }
    i += 1
  }
  return -1
}

function findMatchingParen(text: string, openParenIdx: number): number {
  let depth = 1
  let i = openParenIdx + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === '(') depth += 1
    else if (text[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

function isBoundaryChar(ch: string | undefined): boolean {
  return !ch || /[\s.,;:!?()[\]{}"'<>/-]/.test(ch)
}

export function convertInlineMarkdownToTypst(text: string): string {
  let out = ''
  let i = 0

  while (i < text.length) {
    const ch = text[i]

    // Hard backslash escape
    if (ch === '\\' && i + 1 < text.length && /[\\`*_~#[\]()<>@$!+-=.|]/.test(text[i + 1])) {
      out += escapeTypstText(text[i + 1])
      i += 2
      continue
    }

    // Inline code span (variable backtick count)
    if (ch === '`') {
      let tickCount = 0
      while (text[i + tickCount] === '`') tickCount += 1
      const fence = '`'.repeat(tickCount)
      const closeIdx = text.indexOf(fence, i + tickCount)
      if (closeIdx !== -1) {
        let code = text.slice(i + tickCount, closeIdx)
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) {
          code = code.slice(1, -1)
        }
        out += `#raw("${escapeTypstString(code)}")`
        i = closeIdx + tickCount
        continue
      }
    }

    // Inline math $...$
    if (ch === '$' && text[i + 1] !== '$' && text[i + 1] && !/\s/.test(text[i + 1])) {
      const closeIdx = findClosingDelimiter(text, i + 1, '$')
      if (closeIdx > i + 1 && !/\s/.test(text[closeIdx - 1])) {
        const expr = text.slice(i + 1, closeIdx)
        out += convertLatexMathToTypst(expr, false)
        i = closeIdx + 1
        continue
      }
    }

    // Image ![alt](src "title")
    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = findClosingDelimiter(text, i + 2, ']')
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(text, closeBracket + 1)
        if (closeParen !== -1) {
          const alt = text.slice(i + 2, closeBracket).trim()
          const targetRaw = text.slice(closeBracket + 2, closeParen).trim()
          const targetMatch = /^([^\s]+)(?:\s+["']([^"']*)["'])?$/.exec(targetRaw)
          const rawSrc = targetMatch ? targetMatch[1] : targetRaw
          const titleText = targetMatch?.[2]?.trim() || ''
          const normalized = normalizeImageSrc(rawSrc)
          if (normalized.kind === 'remote') {
            const label = alt || titleText || normalized.value
            out += `#link("${escapeTypstString(normalized.value)}")[${escapeTypstText(label)}]`
          } else if (normalized.value) {
            const caption = titleText || alt
            if (caption) {
              out += `#figure(image("${escapeTypstString(normalized.value)}"), caption: [${escapeTypstText(caption)}])`
            } else {
              out += `#image("${escapeTypstString(normalized.value)}")`
            }
          }
          i = closeParen + 1
          continue
        }
      }
    }

    // Link [label](url "title")
    if (ch === '[') {
      const closeBracket = findClosingDelimiter(text, i + 1, ']')
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(text, closeBracket + 1)
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket)
          const targetRaw = text.slice(closeBracket + 2, closeParen).trim()
          const urlMatch = /^<?([^\s>]+)>?(?:\s+["'][^"']*["'])?$/.exec(targetRaw)
          const url = urlMatch ? urlMatch[1] : targetRaw
          out += `#link("${escapeTypstString(url)}")[${convertInlineMarkdownToTypst(label)}]`
          i = closeParen + 1
          continue
        }
      }
    }

    // Autolink <https://...>
    if (ch === '<') {
      const autoMatch = /^<(https?:\/\/[^\s>]+)>/.exec(text.slice(i))
      if (autoMatch) {
        out += `#link("${escapeTypstString(autoMatch[1])}")`
        i += autoMatch[0].length
        continue
      }
    }

    // Strong **...** or __...__
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const delim = text.slice(i, i + 2)
      const closeIdx = findClosingDelimiter(text, i + 2, delim)
      if (closeIdx > i + 2) {
        const inner = convertInlineMarkdownToTypst(text.slice(i + 2, closeIdx))
        const safeStar =
          delim === '**' &&
          isBoundaryChar(text[i - 1]) &&
          isBoundaryChar(text[closeIdx + 2]) &&
          !/^\s|\s$/.test(inner)
        out += safeStar ? `*${inner}*` : `#strong[${inner}]`
        i = closeIdx + 2
        continue
      }
    }

    // Strikethrough ~~...~~
    if (text.startsWith('~~', i)) {
      const closeIdx = findClosingDelimiter(text, i + 2, '~~')
      if (closeIdx > i + 2) {
        const inner = convertInlineMarkdownToTypst(text.slice(i + 2, closeIdx))
        out += `#strike[${inner}]`
        i = closeIdx + 2
        continue
      }
    }

    // Highlight ==...==
    if (text.startsWith('==', i)) {
      const closeIdx = findClosingDelimiter(text, i + 2, '==')
      if (closeIdx > i + 2) {
        const inner = convertInlineMarkdownToTypst(text.slice(i + 2, closeIdx))
        out += `#highlight[${inner}]`
        i = closeIdx + 2
        continue
      }
    }

    // Emphasis *...* or _..._
    if ((ch === '*' || ch === '_') && text[i + 1] !== ch && text[i + 1] && !/\s/.test(text[i + 1])) {
      const closeIdx = findClosingDelimiter(text, i + 1, ch)
      if (closeIdx > i + 1 && !/\s/.test(text[closeIdx - 1])) {
        const inner = convertInlineMarkdownToTypst(text.slice(i + 1, closeIdx))
        const safeUnderscore =
          isBoundaryChar(text[i - 1]) && isBoundaryChar(text[closeIdx + 1])
        out += safeUnderscore ? `_${inner}_` : `#emph[${inner}]`
        i = closeIdx + 1
        continue
      }
    }

    out += escapeTypstText(ch)
    i += 1
  }

  return out
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += trimmed[i]
  }
  cells.push(current.trim())
  return cells
}

function parseTableAlignments(delimiterLine: string): Array<'left' | 'center' | 'right'> | null {
  const cells = splitTableRow(delimiterLine)
  if (cells.length === 0) return null
  const aligns: Array<'left' | 'center' | 'right'> = []
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null
    if (cell.startsWith(':') && cell.endsWith(':')) aligns.push('center')
    else if (cell.endsWith(':')) aligns.push('right')
    else aligns.push('left')
  }
  return aligns
}

function convertBlocksToTypst(lines: string[]): string {
  const chunks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`~]*).*$/.exec(trimmed)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0]
      const fenceLen = fenceMatch[1].length
      const lang = fenceMatch[2].trim()
      const codeLines: string[] = []
      i += 1
      while (i < lines.length) {
        const closeMatch = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`)
        if (closeMatch.test(lines[i])) {
          i += 1
          break
        }
        codeLines.push(lines[i])
        i += 1
      }
      const codeBody = codeLines.join('\n')
      if (lang.toLowerCase() === 'math') {
        chunks.push(convertLatexMathToTypst(codeBody, true))
      } else if (lang) {
        chunks.push(
          `#raw(block: true, lang: "${escapeTypstString(lang)}", "${escapeTypstString(codeBody)}")`
        )
      } else {
        chunks.push(`#raw(block: true, "${escapeTypstString(codeBody)}")`)
      }
      continue
    }

    // Display math $$ ... $$
    if (trimmed.startsWith('$$')) {
      const rest = trimmed.slice(2)
      if (rest.endsWith('$$') && rest.length > 2) {
        chunks.push(convertLatexMathToTypst(rest.slice(0, -2), true))
        i += 1
        continue
      }
      const mathLines: string[] = []
      if (rest.trim()) mathLines.push(rest)
      i += 1
      while (i < lines.length) {
        if (lines[i].trim() === '$$') {
          i += 1
          break
        }
        mathLines.push(lines[i])
        i += 1
      }
      chunks.push(convertLatexMathToTypst(mathLines.join('\n'), true))
      continue
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      chunks.push('#line(length: 100%, stroke: 0.5pt + luma(200))')
      i += 1
      continue
    }

    // ATX Heading
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = convertInlineMarkdownToTypst(headingMatch[2])
      chunks.push(`${'='.repeat(level)} ${content}`)
      i += 1
      continue
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      const inner = convertBlocksToTypst(quoteLines)
      chunks.push(`#quote(block: true)[\n${inner}\n]`)
      continue
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length) {
      const aligns = parseTableAlignments(lines[i + 1].trim())
      if (aligns && aligns.length > 0) {
        const headers = splitTableRow(trimmed)
        const colCount = aligns.length
        const rows: string[][] = []
        i += 2
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          rows.push(splitTableRow(lines[i].trim()))
          i += 1
        }
        const padCells = (cells: string[]): string[] =>
          Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '')
        const headerArgs = padCells(headers)
          .map((cell) => `[#strong[${convertInlineMarkdownToTypst(cell)}]]`)
          .join(', ')
        const bodyArgs = rows
          .flatMap((row) => padCells(row).map((cell) => `[${convertInlineMarkdownToTypst(cell)}]`))
          .join(', ')
        const alignList = aligns.join(', ')
        chunks.push(
          `#table(\n  columns: ${colCount},\n  align: (${alignList}),\n  ${headerArgs}${bodyArgs ? `,\n  ${bodyArgs}` : ''}\n)`
        )
        continue
      }
    }

    // Lists (unordered / task / ordered)
    const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (listMatch) {
      const listLines: string[] = []
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
        if (!m) break
        const indentSpaces = Math.floor(m[1].length / 2)
        const prefix = '  '.repeat(indentSpaces)
        const marker = m[2]
        let body = m[3]
        const isOrdered = /^\d+[.)]$/.test(marker)
        if (!isOrdered) {
          const task = /^\[([ xX])\]\s+(.*)$/.exec(body)
          if (task) {
            const box = task[1].toLowerCase() === 'x' ? '☑' : '☐'
            body = `${box} ${task[2]}`
          }
          listLines.push(`${prefix}- ${convertInlineMarkdownToTypst(body)}`)
        } else {
          listLines.push(`${prefix}+ ${convertInlineMarkdownToTypst(body)}`)
        }
        i += 1
      }
      chunks.push(listLines.join('\n'))
      continue
    }

    // Paragraph (collect until blank line or block starter)
    const paraLines: string[] = []
    while (i < lines.length) {
      const current = lines[i]
      const currentTrim = current.trim()
      if (!currentTrim) break
      if (
        paraLines.length > 0 &&
        (/^(#{1,6}\s|>\s?|```|~~~|\$\$|[-*+]\s|\d+[.)]\s)/.test(currentTrim) ||
          /^(?:-{3,}|\*{3,}|_{3,})$/.test(currentTrim))
      ) {
        break
      }
      paraLines.push(current)
      i += 1
    }
    const joined = paraLines
      .map((l, idx) => {
        const isHardBreak = idx < paraLines.length - 1 && (/\s{2}$/.test(l) || /\\$/.test(l))
        const clean = l.replace(/\\$/, '').trim()
        const converted = convertInlineMarkdownToTypst(clean)
        return isHardBreak ? `${converted} \\` : converted
      })
      .join('\n')
    chunks.push(joined)
  }

  return chunks.join('\n\n')
}

export function buildTypstDocument(markdown: string, options: TypstDocumentOptions): string {
  const { meta, body } = extractFrontmatter(markdown)
  const docTitle = meta.title || options.title?.trim() || ''
  const paper = options.paperSize === 'us-letter' ? 'us-letter' : 'a4'
  const marginExpr =
    options.margin === 'compact' ? '(x: 1.4cm, y: 1.5cm)' : '(x: 2.2cm, y: 2.2cm)'
  const fontSize = options.fontSizePt ?? (options.template === 'academic' ? 10.5 : 11)
  const fontList =
    options.fontFamily?.trim()
      ? `("${escapeTypstString(options.fontFamily.trim())}", "PingFang SC", "Noto Sans CJK SC")`
      : options.template === 'academic'
        ? DEFAULT_SERIF_FONTS
        : DEFAULT_SANS_FONTS

  const preamble: string[] = []
  if (docTitle) {
    preamble.push(`#set document(title: "${escapeTypstString(docTitle)}")`)
  }
  preamble.push(
    `#set page(paper: "${paper}", margin: ${marginExpr}, numbering: "1")`
  )
  preamble.push(
    `#set text(font: ${fontList}, size: ${fontSize}pt, lang: "zh")`
  )
  preamble.push(`#show raw: set text(font: ${DEFAULT_MONO_FONTS}, size: 0.9em)`)
  preamble.push(`#set par(leading: 0.7em, justify: ${options.template === 'academic' ? 'true' : 'false'})`)

  if (options.template === 'academic') {
    preamble.push('#set heading(numbering: "1.1")')
    if (docTitle) {
      const metaBits = [meta.author, meta.date]
        .filter((v): v is string => Boolean(v))
        .map(escapeTypstText)
      preamble.push(
        `#align(center)[\n  #text(size: 18pt, weight: "bold")[${escapeTypstText(docTitle)}]${
          metaBits.length > 0 ? `\n  \\ #text(size: 10pt, fill: luma(90))[${metaBits.join(' · ')}]` : ''
        }\n]\n#v(0.8em)`
      )
    }
  } else if (options.template === 'whitepaper') {
    preamble.push('#set heading(numbering: "1.")')
    preamble.push('#show heading.where(level: 1): it => { v(0.8em); it; line(length: 100%, stroke: 0.6pt + luma(210)) }')
    if (docTitle) {
      preamble.push(
        `#block(width: 100%, inset: (bottom: 10pt), stroke: (bottom: 1.5pt + rgb("#0b63e5")))[\n  #text(size: 20pt, weight: "bold")[${escapeTypstText(docTitle)}]\n]\n#v(0.8em)`
      )
    }
  } else {
    preamble.push('#show heading: set block(above: 1.2em, below: 0.6em)')
  }

  preamble.push(
    '#set table(stroke: 0.5pt + luma(200), inset: 6pt)'
  )

  const bodyTypst = convertBlocksToTypst(body.split('\n'))
  return `${preamble.join('\n')}\n\n${bodyTypst}\n`
}
