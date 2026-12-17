import path from 'node:path'
import type { ClipboardHtmlConvertResult, NotebookConvertResult } from '../types/preflightExt'

export const DEFAULT_IPYNB_MAX_BYTES = 10 * 1024 * 1024
const MAX_OUTPUT_LINES_PER_CELL = 30
const MAX_OUTPUT_CHARS_PER_CELL = 2000

const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g

const TRACKING_PARAM_NAMES = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'spm',
  'igshid',
  'mc_cid',
  'mc_eid',
  'ref_src'
])

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

function stripTags(html: string): string {
  return decodeBasicEntities(html.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanTrackingUrl(rawUrl: string): { url: string; strippedCount: number } {
  const trimmed = rawUrl.trim()
  if (!trimmed) return { url: '', strippedCount: 0 }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: '', strippedCount: 0 }
    }
    let strippedCount = 0
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase()
      if (lower.startsWith('utm_') || TRACKING_PARAM_NAMES.has(lower)) {
        parsed.searchParams.delete(key)
        strippedCount += 1
      }
    }
    return { url: parsed.toString(), strippedCount }
  } catch {
    // Allow relative links when they do not carry javascript:/data:
    const lower = trimmed.toLowerCase()
    if (lower.startsWith('javascript:') || lower.startsWith('data:')) {
      return { url: '', strippedCount: 0 }
    }
    return { url: trimmed, strippedCount: 0 }
  }
}

function convertTableToGfm(tableHtml: string): string {
  const rowMatches = tableHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)
  if (!rowMatches || rowMatches.length === 0) return ''

  const rows: string[][] = []
  for (const rowHtml of rowMatches) {
    const cells = rowHtml.match(/<(?:th|td)\b[^>]*>[\s\S]*?<\/(?:th|td)>/gi) ?? []
    const parsedCells = cells.map((cell) => stripTags(cell).replace(/\|/g, '\\|'))
    if (parsedCells.length > 0) {
      rows.push(parsedCells)
    }
  }
  if (rows.length === 0) return ''

  const colCount = Math.max(...rows.map((r) => r.length))
  const padRow = (cells: string[]): string => {
    const normalized = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '')
    return `| ${normalized.join(' | ')} |`
  }

  const lines: string[] = [
    padRow(rows[0] ?? []),
    `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
  ]
  for (const row of rows.slice(1)) {
    lines.push(padRow(row))
  }
  return `\n${lines.join('\n')}\n\n`
}

export function cleanClipboardHtmlToGfm(html: string): ClipboardHtmlConvertResult {
  if (typeof html !== 'string' || !html.trim()) {
    return { markdown: '', strippedElements: 0, strippedTrackingParams: 0 }
  }

  let strippedElements = 0
  let strippedTrackingParams = 0
  let work = html

  // Strip dangerous or styling-only tags and comments completely
  const dangerousRe = /<(script|style|noscript|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi
  work = work.replace(dangerousRe, () => {
    strippedElements += 1
    return ''
  })
  work = work.replace(/<!--[\s\S]*?-->/g, () => {
    strippedElements += 1
    return ''
  })

  // Convert fenced pre/code blocks first so inner HTML tags stay untouched
  const codePlaceholders: string[] = []
  work = work.replace(
    /<pre\b[^>]*>\s*(?:<code\b([^>]*)>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi,
    (_m, attrs = '', inner = '') => {
      const langMatch = String(attrs).match(/(?:language-|lang-)([a-z0-9_+-]+)/i)
      const lang = langMatch ? langMatch[1].toLowerCase() : ''
      const codeText = decodeBasicEntities(String(inner).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
        .replace(/^\n+|\n+$/g, '')
      const token = `@@INKIVA_CODE_BLOCK_${codePlaceholders.length}@@`
      codePlaceholders.push(`\n\`\`\`${lang}\n${codeText}\n\`\`\`\n`)
      return token
    }
  )

  // Convert HTML tables to GFM pipe tables
  work = work.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (tableHtml) => convertTableToGfm(tableHtml))

  // Inline code
  work = work.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner) => {
    const content = decodeBasicEntities(String(inner).replace(/<[^>]+>/g, '')).trim()
    return content ? `\`${content}\`` : ''
  })

  // Links and images with tracking parameter cleanup
  work = work.replace(
    /<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href, label) => {
      const cleaned = cleanTrackingUrl(String(href))
      strippedTrackingParams += cleaned.strippedCount
      const text = stripTags(String(label)) || cleaned.url
      return cleaned.url ? `[${text}](${cleaned.url})` : text
    }
  )

  work = work.replace(/<img\b[^>]*>/gi, (tag) => {
    const srcMatch = tag.match(/src=["']([^"']*)["']/i)
    if (!srcMatch) return ''
    const altMatch = tag.match(/alt=["']([^"']*)["']/i)
    const cleaned = cleanTrackingUrl(srcMatch[1])
    strippedTrackingParams += cleaned.strippedCount
    if (!cleaned.url) return ''
    return `![${decodeBasicEntities(altMatch?.[1] ?? '')}](${cleaned.url})`
  })

  // Headings h1-h6
  for (let level = 1; level <= 6; level += 1) {
    const headingRe = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi')
    work = work.replace(headingRe, (_m, inner) => `\n${'#'.repeat(level)} ${stripTags(String(inner))}\n\n`)
  }

  // Inline emphasis & strikethrough
  work = work.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner) => `**${stripTags(String(inner))}**`)
  work = work.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner) => `*${stripTags(String(inner))}*`)
  work = work.replace(/<(?:del|s)\b[^>]*>([\s\S]*?)<\/(?:del|s)>/gi, (_m, inner) => `~~${stripTags(String(inner))}~~`)

  // Lists & blockquotes & paragraphs
  work = work.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner) => {
    const lines = stripTags(String(inner))
      .split('\n')
      .map((line) => `> ${line.trim()}`)
    return `\n${lines.join('\n')}\n\n`
  })
  work = work.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner) => {
    let index = 0
    const items = String(inner).replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_li, body) => {
      index += 1
      return `${index}. ${stripTags(String(body))}\n`
    })
    return `\n${items}\n`
  })
  work = work.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_m, inner) => {
    const items = String(inner).replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_li, body) => {
      return `- ${stripTags(String(body))}\n`
    })
    return `\n${items}\n`
  })
  work = work.replace(/<hr\s*\/?>/gi, '\n---\n')
  work = work.replace(/<br\s*\/?>/gi, '\n')
  work = work.replace(/<(?:p|div|section|article|header|footer)\b[^>]*>([\s\S]*?)<\/(?:p|div|section|article|header|footer)>/gi, '$1\n\n')
  work = work.replace(/<[^>]+>/g, '')
  work = decodeBasicEntities(work)

  // Restore code block placeholders
  work = work.replace(/@@INKIVA_CODE_BLOCK_(\d+)@@/g, (_m, idx) => codePlaceholders[Number(idx)] ?? '')

  const normalized = work
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    markdown: normalized,
    strippedElements,
    strippedTrackingParams
  }
}

function isStructuralMarkdownLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  return (
    /^(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|\|.*\||---+$|\*\*\*+$)/.test(trimmed)
  )
}

export function stripAnsiAndFixPdfPaste(text: string): {
  markdown: string
  hadAnsi: boolean
  fixedLineBreaks: boolean
} {
  if (typeof text !== 'string' || !text) {
    return { markdown: '', hadAnsi: false, fixedLineBreaks: false }
  }

  let hadAnsi = false
  const stripped = text.replace(ANSI_ESCAPE_RE, () => {
    hadAnsi = true
    return ''
  })

  const rawLines = stripped.replace(/\r\n?/g, '\n').split('\n')
  const outLines: string[] = []
  let fixedLineBreaks = false
  let inFence = false

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? ''
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence
      outLines.push(line)
      continue
    }
    if (inFence || outLines.length === 0) {
      outLines.push(line)
      continue
    }

    const prev = outLines[outLines.length - 1] ?? ''
    if (
      prev.trim().length > 0 &&
      line.trim().length > 0 &&
      !isStructuralMarkdownLine(prev) &&
      !isStructuralMarkdownLine(line)
    ) {
      fixedLineBreaks = true
      if (/[A-Za-z]-$/.test(prev.trimEnd()) && /^[a-z]/.test(line.trimStart())) {
        outLines[outLines.length - 1] = `${prev.trimEnd().slice(0, -1)}${line.trimStart()}`
      } else {
        outLines[outLines.length - 1] = `${prev.trimEnd()} ${line.trimStart()}`
      }
      continue
    }

    outLines.push(line)
  }

  return {
    markdown: outLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    hadAnsi,
    fixedLineBreaks
  }
}

function joinNotebookSource(source: unknown): string {
  if (typeof source === 'string') return source
  if (Array.isArray(source)) {
    return source.map((part) => (typeof part === 'string' ? part : '')).join('')
  }
  return ''
}

function summarizeNotebookOutputs(outputs: unknown): { text: string; truncatedCount: number } {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    return { text: '', truncatedCount: 0 }
  }

  const snippets: string[] = []
  let truncatedCount = 0

  for (const rawOut of outputs) {
    if (!rawOut || typeof rawOut !== 'object') continue
    const out = rawOut as Record<string, unknown>
    const outputType = typeof out.output_type === 'string' ? out.output_type : ''

    let text = ''
    if (outputType === 'stream') {
      text = joinNotebookSource(out.text)
    } else if (outputType === 'execute_result' || outputType === 'display_data') {
      const data = out.data && typeof out.data === 'object' ? (out.data as Record<string, unknown>) : null
      if (data && data['text/plain'] !== undefined) {
        text = joinNotebookSource(data['text/plain'])
      }
    } else if (outputType === 'error') {
      const ename = typeof out.ename === 'string' ? out.ename : 'Error'
      const evalue = typeof out.evalue === 'string' ? out.evalue : ''
      text = `${ename}${evalue ? `: ${evalue}` : ''}`
    }

    const cleaned = text.replace(ANSI_ESCAPE_RE, '').trim()
    if (!cleaned) continue
    const lines = cleaned.split('\n')
    let sliced = lines.slice(0, MAX_OUTPUT_LINES_PER_CELL).join('\n')
    if (lines.length > MAX_OUTPUT_LINES_PER_CELL || sliced.length > MAX_OUTPUT_CHARS_PER_CELL) {
      sliced = `${sliced.slice(0, MAX_OUTPUT_CHARS_PER_CELL)}\n... [truncated]`
      truncatedCount += 1
    }
    snippets.push(`> Output:\n>\n> \`\`\`text\n> ${sliced.replace(/\n/g, '\n> ')}\n> \`\`\``)
  }

  return { text: snippets.join('\n\n'), truncatedCount }
}

export function convertIpynbJsonToMarkdown(
  rawJson: string,
  options: { maxBytes?: number } = {}
): NotebookConvertResult {
  const maxBytes =
    typeof options.maxBytes === 'number' && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_IPYNB_MAX_BYTES

  if (typeof rawJson !== 'string') {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'invalid-json',
      message: 'Notebook content must be a string'
    }
  }

  if (Buffer.byteLength(rawJson, 'utf8') > maxBytes) {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'size-limit',
      message: `Notebook exceeds max size (${maxBytes} bytes)`
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'invalid-json',
      message: 'Malformed Jupyter notebook JSON'
    }
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { cells?: unknown }).cells)) {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'invalid-json',
      message: 'Jupyter notebook must contain a cells array'
    }
  }

  const nb = parsed as {
    metadata?: { language_info?: { name?: unknown }; kernelspec?: { language?: unknown } }
    cells: Array<Record<string, unknown>>
  }
  const langRaw =
    typeof nb.metadata?.language_info?.name === 'string'
      ? nb.metadata.language_info.name
      : typeof nb.metadata?.kernelspec?.language === 'string'
        ? nb.metadata.kernelspec.language
        : 'python'
  const language = langRaw.trim().toLowerCase() || 'python'

  const blocks: string[] = []
  let truncatedOutputs = 0

  for (const cell of nb.cells) {
    if (!cell || typeof cell !== 'object') continue
    const cellType = typeof cell.cell_type === 'string' ? cell.cell_type : ''
    const source = joinNotebookSource(cell.source).replace(/\r\n?/g, '\n').trimEnd()
    if (!source && cellType !== 'code') continue

    if (cellType === 'markdown' || cellType === 'raw') {
      if (source) blocks.push(source)
    } else if (cellType === 'code') {
      blocks.push(`\`\`\`${language}\n${source}\n\`\`\``)
      const outSummary = summarizeNotebookOutputs(cell.outputs)
      if (outSummary.text) {
        blocks.push(outSummary.text)
      }
      truncatedOutputs += outSummary.truncatedCount
    }
  }

  return {
    ok: true,
    markdown: blocks.join('\n\n'),
    language,
    cellCount: nb.cells.length,
    truncatedOutputs
  }
}

export type StructuredImportFormat = 'ipynb' | 'docx' | 'epub' | 'unsupported'

export function detectStructuredImportFormat(filePath: string): StructuredImportFormat {
  const ext = path.extname(filePath || '').toLowerCase()
  if (ext === '.ipynb') return 'ipynb'
  if (ext === '.docx') return 'docx'
  if (ext === '.epub') return 'epub'
  return 'unsupported'
}
