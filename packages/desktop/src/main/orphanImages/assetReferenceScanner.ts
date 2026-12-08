export interface ExtractedAssetReferences {
  staticDestinations: string[]
  hasDynamicPath: boolean
  dynamicHints: string[]
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const REF_DEF_RE = /^ {0,3}\[([^\]]+)\]:\s*(<[^>\r\n]+>|[^\s\r\n]+)/
const HTML_MEDIA_TAG_RE = /<(img|source|video)\b([^>]*)>/gi
const HTML_ATTR_RE = /\b(src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
const DYNAMIC_EXPR_RE = /\$\{([^}]+)\}|\{\{([^}]+)\}\}|<%=([\s\S]+?)%>/g
const DYNAMIC_JSX_ATTR_RE = /<(?:img|source|video)\b[^>]*\b(?:src|srcset|poster)\s*=\s*\{([^}]+)\}/gi

const isEscaped = (value: string, offset: number): boolean => {
  let slashes = 0
  for (let index = offset - 1; index >= 0 && value[index] === '\\'; index -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}

const maskRange = (chars: string[], start: number, end: number): void => {
  for (let index = start; index < end; index += 1) {
    if (chars[index] !== '\n' && chars[index] !== '\r') chars[index] = ' '
  }
}

const lineEnd = (source: string, start: number): number => {
  const end = source.indexOf('\n', start)
  return end === -1 ? source.length : end
}

const scanDelimitedFrontMatter = (source: string, start: number, delimiter: string): number => {
  let cursor = start
  while (cursor <= source.length) {
    const end = lineEnd(source, cursor)
    const line = source.slice(cursor, end).replace(/\r$/, '')
    if (line === delimiter) return end < source.length ? end + 1 : end
    if (end === source.length) break
    cursor = end + 1
  }
  return 0
}

const getFrontMatterRange = (source: string): { contentStart: number; blockEnd: number } | null => {
  const opener = /^(?:\uFEFF)?(---|\+\+\+|;;;)\r?\n/.exec(source)
  if (opener) {
    const blockEnd = scanDelimitedFrontMatter(source, opener[0].length, opener[1])
    if (blockEnd > 0) {
      return { contentStart: opener[0].length, blockEnd }
    }
  }
  const jsonOpener = /^(?:\uFEFF)?\{\r?\n/.exec(source)
  if (jsonOpener) {
    const blockEnd = scanDelimitedFrontMatter(source, jsonOpener[0].length, '}')
    if (blockEnd > 0) {
      return { contentStart: jsonOpener[0].length, blockEnd }
    }
  }
  return null
}

const extractFrontMatterValues = (frontMatterBody: string, out: string[], dynamicHints: string[]): boolean => {
  let hasDynamic = false
  const lines = frontMatterBody.split(/\r?\n/)
  const addCandidate = (rawValue: string): void => {
    const trimmed = rawValue.trim()
    if (!trimmed) return
    const unquoted =
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
        ? trimmed.slice(1, -1).trim()
        : trimmed
    if (!unquoted) return
    if (/\$\{[^}]+\}|\{\{[^}]+\}\}/.test(unquoted)) {
      hasDynamic = true
      dynamicHints.push(unquoted)
      return
    }
    if (
      unquoted.includes('/') ||
      unquoted.includes('\\') ||
      /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)(?:[?#]|$)/i.test(unquoted)
    ) {
      out.push(unquoted)
    }
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '+++') {
      continue
    }
    // YAML sequence element: `- ./path.png`
    if (trimmed.startsWith('-')) {
      const itemVal = trimmed.slice(1).trim()
      if (itemVal.startsWith('[')) {
        for (const part of itemVal.slice(1, -1).split(',')) {
          addCandidate(part)
        }
      } else {
        const kvMatch = /^[A-Za-z0-9_-]+\s*:\s*(.+)$/.exec(itemVal)
        addCandidate(kvMatch ? kvMatch[1] : itemVal)
      }
      continue
    }
    // Key: value line
    const colonIdx = trimmed.indexOf(':')
    if (colonIdx !== -1) {
      const valuePart = trimmed.slice(colonIdx + 1).trim()
      if (valuePart.startsWith('[') && valuePart.endsWith(']')) {
        for (const part of valuePart.slice(1, -1).split(',')) {
          addCandidate(part)
        }
      } else {
        addCandidate(valuePart)
      }
    }
  }
  return hasDynamic
}

const maskNonMarkdownBodyRegions = (source: string, matterEnd: number): string => {
  const chars = Array.from({ length: source.length }, (_, index) => source[index])
  if (matterEnd > 0) maskRange(chars, 0, matterEnd)

  let inFence: { marker: string; length: number } | null = null
  let start = matterEnd
  while (start < source.length) {
    const end = lineEnd(source, start)
    const line = source.slice(start, end)
    const fence = FENCE_RE.exec(line)

    if (!inFence && fence) {
      inFence = { marker: fence[1][0], length: fence[1].length }
      maskRange(chars, start, end)
    } else if (inFence) {
      maskRange(chars, start, end)
      const closing = new RegExp(`^ {0,3}${inFence.marker}{${inFence.length},}\\s*$`).test(line)
      if (closing) inFence = null
    } else if (/^(?: {4}|\t)/.test(line)) {
      maskRange(chars, start, end)
    }

    if (end === source.length) break
    start = end + 1
  }

  const masked = chars.join('')
  let index = matterEnd
  while (index < source.length) {
    if (masked[index] !== '`' || isEscaped(source, index)) {
      index += 1
      continue
    }

    let length = 1
    while (masked[index + length] === '`') length += 1
    let close = index + length
    while (close < source.length) {
      if (
        masked[close] === '`' &&
        source.slice(close, close + length) === '`'.repeat(length) &&
        !isEscaped(source, close)
      ) {
        close += length
        break
      }
      close += 1
    }
    maskRange(chars, index, Math.min(close, source.length))
    index = Math.max(close, index + length)
  }

  return chars.join('')
}

const findLabelEnd = (source: string, start: number): number => {
  let nested = 0
  for (let index = start + 1; index < source.length; index += 1) {
    if (isEscaped(source, index)) continue
    if (source[index] === '[') nested += 1
    if (source[index] !== ']') continue
    if (nested === 0) return index
    nested -= 1
  }
  return -1
}

const findAngleDestination = (
  source: string,
  start: number
): { destination: string; after: number } | null => {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === '\n' || source[index] === '\r') return null
    if (source[index] === '<' && !isEscaped(source, index)) return null
    if (source[index] === '>' && !isEscaped(source, index)) {
      return { destination: source.slice(start + 1, index), after: index + 1 }
    }
  }
  return null
}

const findDestinationEnd = (source: string, start: number): number => {
  let parens = 0
  let index = start
  while (index < source.length) {
    const ch = source[index]
    if (ch === '\\') {
      index += 2
      continue
    }
    if (ch === '\n' || ch === '\r' || /\s/.test(ch)) break
    if (ch === '(') {
      parens += 1
    } else if (ch === ')') {
      if (parens === 0) break
      parens -= 1
    }
    index += 1
  }
  return index
}

const skipOptionalTitle = (source: string, start: number): number => {
  let cursor = start
  while (cursor < source.length && /[ \t]/.test(source[cursor])) cursor += 1
  const quote = source[cursor]
  if (quote !== '"' && quote !== "'" && quote !== '(') return cursor
  const close = quote === '(' ? ')' : quote
  for (let index = cursor + 1; index < source.length; index += 1) {
    if (source[index] === '\\') {
      index += 1
      continue
    }
    if (source[index] === close) return index + 1
  }
  return -1
}

const extractInlineDestinations = (masked: string, out: string[]): void => {
  for (let index = 0; index < masked.length; index += 1) {
    if (masked[index] !== '[' || isEscaped(masked, index)) continue
    const closeBracket = findLabelEnd(masked, index)
    if (closeBracket === -1 || masked[closeBracket + 1] !== '(') continue

    let cursor = closeBracket + 2
    while (cursor < masked.length && /[ \t]/.test(masked[cursor])) cursor += 1

    let destination: string
    let afterDest: number
    if (masked[cursor] === '<') {
      const parsed = findAngleDestination(masked, cursor)
      if (!parsed) continue
      destination = parsed.destination.trim()
      afterDest = parsed.after
    } else {
      afterDest = findDestinationEnd(masked, cursor)
      destination = masked.slice(cursor, afterDest).trim()
    }

    const afterTitle = skipOptionalTitle(masked, afterDest)
    if (afterTitle === -1) continue
    let closeParen = afterTitle
    while (closeParen < masked.length && /[ \t]/.test(masked[closeParen])) closeParen += 1
    if (masked[closeParen] !== ')') continue

    if (destination) out.push(destination)
  }
}

const parseSrcsetUrls = (value: string): string[] => {
  const urls: string[] = []
  for (const part of value.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const token = trimmed.split(/\s+/)[0]
    if (token) urls.push(token)
  }
  return urls
}

export const extractMarkdownAssetReferences = (markdown: string): ExtractedAssetReferences => {
  const staticDestinations: string[] = []
  const dynamicHints: string[] = []
  let hasDynamicPath = false

  const matter = getFrontMatterRange(markdown)
  if (matter) {
    const fmBody = markdown.slice(matter.contentStart, matter.blockEnd)
    if (extractFrontMatterValues(fmBody, staticDestinations, dynamicHints)) {
      hasDynamicPath = true
    }
  }

  const masked = maskNonMarkdownBodyRegions(markdown, matter ? matter.blockEnd : 0)

  // 1. Inline ![alt](dest) and [text](dest)
  extractInlineDestinations(masked, staticDestinations)

  // 2. Reference-style definitions `[id]: <dest>` or `[id]: dest`
  for (const line of masked.split(/\r?\n/)) {
    const defMatch = REF_DEF_RE.exec(line)
    if (!defMatch) continue
    let dest = defMatch[2].trim()
    if (dest.startsWith('<') && dest.endsWith('>')) {
      dest = dest.slice(1, -1).trim()
    }
    if (dest) staticDestinations.push(dest)
  }

  // 3. HTML <img src/srcset>, <source src/srcset>, <video poster/src>
  HTML_MEDIA_TAG_RE.lastIndex = 0
  let tagMatch: RegExpExecArray | null
  while ((tagMatch = HTML_MEDIA_TAG_RE.exec(masked)) !== null) {
    const attrs = tagMatch[2]
    HTML_ATTR_RE.lastIndex = 0
    let attrMatch: RegExpExecArray | null
    while ((attrMatch = HTML_ATTR_RE.exec(attrs)) !== null) {
      const attrName = attrMatch[1].toLowerCase()
      const attrValue = (attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '').trim()
      if (!attrValue) continue
      if (attrName === 'srcset') {
        staticDestinations.push(...parseSrcsetUrls(attrValue))
      } else {
        staticDestinations.push(attrValue)
      }
    }
  }

  // 4. Dynamic interpolation / JSX expressions (Fail-Closed guard)
  DYNAMIC_JSX_ATTR_RE.lastIndex = 0
  let jsxMatch: RegExpExecArray | null
  while ((jsxMatch = DYNAMIC_JSX_ATTR_RE.exec(masked)) !== null) {
    hasDynamicPath = true
    dynamicHints.push(jsxMatch[1].trim())
  }

  for (const dest of staticDestinations) {
    DYNAMIC_EXPR_RE.lastIndex = 0
    if (DYNAMIC_EXPR_RE.test(dest)) {
      hasDynamicPath = true
      dynamicHints.push(dest)
    }
  }

  return {
    staticDestinations: staticDestinations.filter((dest) => {
      DYNAMIC_EXPR_RE.lastIndex = 0
      return !DYNAMIC_EXPR_RE.test(dest)
    }),
    hasDynamicPath,
    dynamicHints
  }
}
