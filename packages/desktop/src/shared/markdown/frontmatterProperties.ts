export type FrontmatterValueType = 'string' | 'number' | 'boolean' | 'list' | 'date'

export interface FrontmatterProperty {
  key: string
  value: string
  type: FrontmatterValueType
  rawLineIndex: number
  quoteStyle: 'double' | 'single' | 'none'
}

export interface ParsedFrontmatter {
  hasFrontmatter: boolean
  supported: boolean
  unsupportedReason?: string
  properties: FrontmatterProperty[]
  lines: string[]
  openLineIndex: number
  closeLineIndex: number
  eol: '\n' | '\r\n'
  bom: string
}

const SAFE_KEY_RE = /^[A-Za-z0-9_.-]+$/
const KEY_VALUE_RE = /^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/
const UNSUPPORTED_SCALAR_RE = /^(?:\||>|\*|&)/
const AMBIGUOUS_UNQUOTED_VALUE_RE = /^(?:$|[|>*&!%@`#"']|.*(?::\s|\s#))/

const detectQuoteAndUnquote = (
  rawValue: string
): { value: string; quoteStyle: 'double' | 'single' | 'none' } => {
  const trimmed = rawValue.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return {
      value: trimmed.slice(1, -1).replace(/\\"/g, '"'),
      quoteStyle: 'double'
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return {
      value: trimmed.slice(1, -1).replace(/''/g, "'"),
      quoteStyle: 'single'
    }
  }
  return { value: trimmed, quoteStyle: 'none' }
}

const inferValueType = (value: string, quoteStyle: 'double' | 'single' | 'none'): FrontmatterValueType => {
  if (quoteStyle === 'none') {
    if (value === 'true' || value === 'false') return 'boolean'
    if (NUMBER_RE.test(value)) return 'number'
    if (value.startsWith('[') && value.endsWith(']')) return 'list'
    if (DATE_RE.test(value)) return 'date'
  }
  return 'string'
}

const sanitizeScalarValue = (rawValue: string): string =>
  rawValue.replace(/[\r\n]+/g, ' ').trim()

const formatValueWithQuote = (
  nextValue: string,
  quoteStyle: 'double' | 'single' | 'none'
): string => {
  const safeValue = sanitizeScalarValue(nextValue)
  if (quoteStyle === 'double') {
    return `"${safeValue.replace(/"/g, '\\"')}"`
  }
  if (quoteStyle === 'single') {
    return `'${safeValue.replace(/'/g, "''")}'`
  }
  if (AMBIGUOUS_UNQUOTED_VALUE_RE.test(safeValue)) {
    return `"${safeValue.replace(/"/g, '\\"')}"`
  }
  return safeValue
}

/**
 * Parse top-level YAML Frontmatter properties without rewriting untouched lines
 * or comments. Complex nested YAML degrades safely to `supported: false`.
 */
export const parseFrontmatterProperties = (markdown: string): ParsedFrontmatter => {
  const eol: '\n' | '\r\n' = markdown.includes('\r\n') ? '\r\n' : '\n'
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : ''
  const raw = bom ? markdown.slice(1) : markdown
  const lines = raw.split(/\r\n|\n|\r/)

  if (lines.length < 2 || lines[0].trim() !== '---') {
    return {
      hasFrontmatter: false,
      supported: true,
      properties: [],
      lines,
      openLineIndex: -1,
      closeLineIndex: -1,
      eol,
      bom
    }
  }

  let closeLineIndex = -1
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') {
      closeLineIndex = i
      break
    }
  }

  if (closeLineIndex === -1) {
    return {
      hasFrontmatter: false,
      supported: true,
      properties: [],
      lines,
      openLineIndex: -1,
      closeLineIndex: -1,
      eol,
      bom
    }
  }

  const properties: FrontmatterProperty[] = []
  for (let i = 1; i < closeLineIndex; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    // Indented lines indicate nested objects or multi-line structures.
    if (/^[ \t]+/.test(line)) {
      return {
        hasFrontmatter: true,
        supported: false,
        unsupportedReason: 'nested-yaml',
        properties: [],
        lines,
        openLineIndex: 0,
        closeLineIndex,
        eol,
        bom
      }
    }

    const match = KEY_VALUE_RE.exec(line)
    if (!match) {
      return {
        hasFrontmatter: true,
        supported: false,
        unsupportedReason: 'invalid-yaml-line',
        properties: [],
        lines,
        openLineIndex: 0,
        closeLineIndex,
        eol,
        bom
      }
    }

    const [, key, rawVal] = match
    const trimmedVal = rawVal.trim()
    if (trimmedVal === '' || UNSUPPORTED_SCALAR_RE.test(trimmedVal)) {
      return {
        hasFrontmatter: true,
        supported: false,
        unsupportedReason: 'complex-scalar-or-block',
        properties: [],
        lines,
        openLineIndex: 0,
        closeLineIndex,
        eol,
        bom
      }
    }

    const { value, quoteStyle } = detectQuoteAndUnquote(trimmedVal)
    properties.push({
      key,
      value,
      type: inferValueType(value, quoteStyle),
      rawLineIndex: i,
      quoteStyle
    })
  }

  return {
    hasFrontmatter: true,
    supported: true,
    properties,
    lines,
    openLineIndex: 0,
    closeLineIndex,
    eol,
    bom
  }
}

export interface FrontmatterMutationResult {
  markdown: string
  changed: boolean
  supported: boolean
}

export const updateFrontmatterProperty = (
  markdown: string,
  key: string,
  nextValue: string,
  options?: { readOnly?: boolean }
): FrontmatterMutationResult => {
  const safeKey = key.trim()
  if (!safeKey || !SAFE_KEY_RE.test(safeKey) || options?.readOnly) {
    return { markdown, changed: false, supported: true }
  }
  const parsed = parseFrontmatterProperties(markdown)
  if (!parsed.hasFrontmatter || !parsed.supported) {
    return { markdown, changed: false, supported: parsed.supported }
  }

  const nextLines = [...parsed.lines]
  const existing = parsed.properties.find((p) => p.key === safeKey)
  if (existing) {
    const formatted = formatValueWithQuote(nextValue, existing.quoteStyle)
    const nextLine = `${safeKey}: ${formatted}`
    if (nextLines[existing.rawLineIndex] === nextLine) {
      return { markdown, changed: false, supported: true }
    }
    nextLines[existing.rawLineIndex] = nextLine
  } else {
    const formatted = formatValueWithQuote(nextValue, 'none')
    nextLines.splice(parsed.closeLineIndex, 0, `${safeKey}: ${formatted}`)
  }

  return {
    markdown: `${parsed.bom}${nextLines.join(parsed.eol)}`,
    changed: true,
    supported: true
  }
}

export const deleteFrontmatterProperty = (
  markdown: string,
  key: string,
  options?: { readOnly?: boolean }
): FrontmatterMutationResult => {
  const safeKey = key.trim()
  if (!safeKey || !SAFE_KEY_RE.test(safeKey) || options?.readOnly) {
    return { markdown, changed: false, supported: true }
  }
  const parsed = parseFrontmatterProperties(markdown)
  if (!parsed.hasFrontmatter || !parsed.supported) {
    return { markdown, changed: false, supported: parsed.supported }
  }

  const existing = parsed.properties.find((p) => p.key === safeKey)
  if (!existing) {
    return { markdown, changed: false, supported: true }
  }

  const nextLines = [...parsed.lines]
  nextLines.splice(existing.rawLineIndex, 1)

  return {
    markdown: `${parsed.bom}${nextLines.join(parsed.eol)}`,
    changed: true,
    supported: true
  }
}

export const addFrontmatterHeader = (
  markdown: string,
  initialProps: Record<string, string> = { title: 'Untitled', date: '{{date}}' },
  options?: { readOnly?: boolean }
): FrontmatterMutationResult => {
  if (options?.readOnly) {
    return { markdown, changed: false, supported: true }
  }
  const parsed = parseFrontmatterProperties(markdown)
  if (parsed.hasFrontmatter) {
    return { markdown, changed: false, supported: parsed.supported }
  }

  const today = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const dateStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  const entries = Object.entries(initialProps).map(
    ([k, v]) => `${k}: ${v === '{{date}}' ? dateStr : v}`
  )
  const header = ['---', ...entries, '---', ''].join(parsed.eol)
  const body = parsed.bom ? markdown.slice(1) : markdown
  return {
    markdown: `${parsed.bom}${header}${body}`,
    changed: true,
    supported: true
  }
}
