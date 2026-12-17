import type { CitationEntry } from './types'

const TEX_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\\&/g, '&'],
  [/%/g, '%'],
  [/\\%/g, '%'],
  [/\\_/g, '_'],
  [/\\#/g, '#'],
  [/\\--/g, '--'],
  [/---/g, '—'],
  [/--/g, '–'],
  [/\\['"`^~=.uvHc]\{?([A-Za-z])\}?/g, '$1'],
  [/\\(?:textit|textbf|emph|textsc|textrm|texttt)\{([^}]*)\}/g, '$1']
]

const cleanBibValue = (raw: string): string => {
  let value = raw.replace(/\s+/g, ' ').trim()
  for (const [pattern, replacement] of TEX_REPLACEMENTS) {
    value = value.replace(pattern, replacement)
  }
  // Remove protective single braces left over from BibTeX capitalization guards
  value = value.replace(/[{}]/g, '')
  return value.replace(/\s+/g, ' ').trim()
}

const formatSingleAuthor = (rawAuthor: string): string => {
  const cleaned = cleanBibValue(rawAuthor)
  if (!cleaned) return ''
  if (cleaned.includes(',')) {
    const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) {
      return `${parts.slice(1).join(' ')} ${parts[0]}`.trim()
    }
  }
  return cleaned
}

const splitBibAuthors = (raw: string): string[] => {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const parts: string[] = []
  let current = ''
  let braceDepth = 0

  const lower = normalized.toLowerCase()
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (ch === '{') braceDepth += 1
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1

    if (braceDepth === 0 && lower.startsWith(' and ', i)) {
      parts.push(current)
      current = ''
      i += 4
      continue
    }
    current += ch
  }
  if (current) parts.push(current)

  return parts.map(formatSingleAuthor).filter(Boolean)
}

export const buildAuthorSummary = (authors: string[]): string => {
  if (authors.length === 0) return ''
  if (authors.length === 1) return authors[0]
  if (authors.length === 2) return `${authors[0]} & ${authors[1]}`
  return `${authors[0]} et al.`
}

export const normalizeDoi = (raw?: string): string | undefined => {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  return trimmed.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim() || undefined
}

const formatCitationLine = (entry: Omit<CitationEntry, 'formattedCitation'>): string => {
  const parts: string[] = []
  if (entry.authors.length > 0) parts.push(`${entry.authors.join(', ')}`)
  if (entry.year) parts.push(`(${entry.year})`)
  if (entry.title) parts.push(`${entry.title}.`)
  if (entry.venue) parts.push(`${entry.venue}.`)
  if (entry.doi) parts.push(`https://doi.org/${entry.doi}`)
  return parts.join(' ').trim()
}

interface LexerState {
  src: string
  pos: number
  strings: Map<string, string>
}

const skipWhitespaceAndComments = (state: LexerState): void => {
  while (state.pos < state.src.length) {
    const ch = state.src[state.pos]
    if (/\s/.test(ch)) {
      state.pos += 1
      continue
    }
    if (ch === '%') {
      while (state.pos < state.src.length && state.src[state.pos] !== '\n') {
        state.pos += 1
      }
      continue
    }
    break
  }
}

const readBraced = (state: LexerState, closeChar: string): string => {
  // Assumes opening delimiter was just consumed
  let depth = 1
  let out = ''
  while (state.pos < state.src.length && depth > 0) {
    const ch = state.src[state.pos]
    if (ch === '\\' && state.pos + 1 < state.src.length) {
      out += ch + state.src[state.pos + 1]
      state.pos += 2
      continue
    }
    if (ch === '{' && closeChar === '}') depth += 1
    else if (ch === '(' && closeChar === ')') depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) {
        state.pos += 1
        return out
      }
    }
    out += ch
    state.pos += 1
  }
  return out
}

const readQuoted = (state: LexerState): string => {
  // Assumes opening '"' was just consumed
  let braceDepth = 0
  let out = ''
  while (state.pos < state.src.length) {
    const ch = state.src[state.pos]
    if (ch === '\\' && state.pos + 1 < state.src.length) {
      out += ch + state.src[state.pos + 1]
      state.pos += 2
      continue
    }
    if (ch === '{') braceDepth += 1
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1
    else if (ch === '"' && braceDepth === 0) {
      state.pos += 1
      return out
    }
    out += ch
    state.pos += 1
  }
  return out
}

const readValueExpr = (state: LexerState, entryCloseChar: string): string => {
  let result = ''
  while (state.pos < state.src.length) {
    skipWhitespaceAndComments(state)
    if (state.pos >= state.src.length) break
    const ch = state.src[state.pos]
    if (ch === ',' || ch === entryCloseChar) break

    if (ch === '{') {
      state.pos += 1
      result += readBraced(state, '}')
    } else if (ch === '"') {
      state.pos += 1
      result += readQuoted(state)
    } else {
      let token = ''
      while (state.pos < state.src.length) {
        const c = state.src[state.pos]
        if (c === '#' || c === ',' || c === entryCloseChar || /\s/.test(c)) break
        token += c
        state.pos += 1
      }
      const macro = state.strings.get(token.toLowerCase())
      result += macro !== undefined ? macro : token
    }

    skipWhitespaceAndComments(state)
    if (state.src[state.pos] === '#') {
      state.pos += 1
      continue
    }
    break
  }
  return result
}

const readIdentifier = (state: LexerState): string => {
  skipWhitespaceAndComments(state)
  let out = ''
  while (state.pos < state.src.length) {
    const ch = state.src[state.pos]
    if (/[,\s=}()]/.test(ch)) break
    out += ch
    state.pos += 1
  }
  return out
}

const parseFields = (state: LexerState, entryCloseChar: string): Record<string, string> => {
  const fields: Record<string, string> = {}
  while (state.pos < state.src.length) {
    skipWhitespaceAndComments(state)
    if (state.pos >= state.src.length) break
    if (state.src[state.pos] === entryCloseChar) {
      state.pos += 1
      break
    }
    if (state.src[state.pos] === ',') {
      state.pos += 1
      continue
    }

    const name = readIdentifier(state).toLowerCase()
    if (!name) {
      state.pos += 1
      continue
    }

    skipWhitespaceAndComments(state)
    if (state.src[state.pos] === '=') {
      state.pos += 1
      fields[name] = readValueExpr(state, entryCloseChar)
    }
  }
  return fields
}

export const parseBibtex = (source: string): CitationEntry[] => {
  const state: LexerState = {
    src: String(source || ''),
    pos: 0,
    strings: new Map()
  }
  const entries: CitationEntry[] = []

  while (state.pos < state.src.length) {
    const atIndex = state.src.indexOf('@', state.pos)
    if (atIndex === -1) break
    state.pos = atIndex + 1

    let entryType = ''
    while (state.pos < state.src.length && /[A-Za-z]/.test(state.src[state.pos])) {
      entryType += state.src[state.pos]
      state.pos += 1
    }
    const normalizedType = entryType.toLowerCase()
    if (!normalizedType) continue

    skipWhitespaceAndComments(state)
    const openChar = state.src[state.pos]
    if (openChar !== '{' && openChar !== '(') continue
    const closeChar = openChar === '{' ? '}' : ')'
    state.pos += 1

    if (normalizedType === 'comment' || normalizedType === 'preamble') {
      readBraced(state, closeChar)
      continue
    }

    if (normalizedType === 'string') {
      const fields = parseFields(state, closeChar)
      for (const [macroName, macroValue] of Object.entries(fields)) {
        state.strings.set(macroName.toLowerCase(), macroValue)
      }
      continue
    }

    const key = readIdentifier(state)
    if (!key) {
      readBraced(state, closeChar)
      continue
    }

    const fields = parseFields(state, closeChar)
    const title = cleanBibValue(fields.title ?? '')
    const authors = splitBibAuthors(fields.author ?? fields.editor ?? '')
    const yearMatch = (fields.year ?? fields.date ?? '').match(/\d{4}/)
    const year = yearMatch ? yearMatch[0] : ''
    const venue = cleanBibValue(
      fields.journal ?? fields.booktitle ?? fields.publisher ?? fields.institution ?? ''
    )
    const doi = normalizeDoi(fields.doi)
    const url = fields.url ? fields.url.trim() : undefined

    const base: Omit<CitationEntry, 'formattedCitation'> = {
      key,
      type: normalizedType,
      title,
      authors,
      authorSummary: buildAuthorSummary(authors),
      year,
      venue,
      ...(doi ? { doi } : {}),
      ...(url ? { url } : {})
    }

    entries.push({
      ...base,
      formattedCitation: formatCitationLine(base)
    })
  }

  return entries
}

interface CslAuthorItem {
  family?: unknown
  given?: unknown
  literal?: unknown
}

interface CslJsonItem {
  id?: unknown
  type?: unknown
  title?: unknown
  author?: unknown
  issued?: { 'date-parts'?: unknown; literal?: unknown }
  'container-title'?: unknown
  publisher?: unknown
  DOI?: unknown
  doi?: unknown
  URL?: unknown
  url?: unknown
}

export const parseCslJson = (source: string): CitationEntry[] => {
  let parsed: unknown
  try {
    parsed = JSON.parse(String(source || ''))
  } catch {
    return []
  }

  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : []

  const results: CitationEntry[] = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as CslJsonItem
    const key = typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id).trim() : ''
    if (!key) continue

    const authors: string[] = Array.isArray(item.author)
      ? item.author
        .map((a) => {
          if (!a || typeof a !== 'object') return ''
          const author = a as CslAuthorItem
          if (typeof author.literal === 'string' && author.literal.trim()) {
            return author.literal.trim()
          }
          const given = typeof author.given === 'string' ? author.given.trim() : ''
          const family = typeof author.family === 'string' ? author.family.trim() : ''
          return [given, family].filter(Boolean).join(' ').trim()
        })
        .filter(Boolean)
      : []

    let year = ''
    const dateParts = item.issued?.['date-parts']
    if (Array.isArray(dateParts) && Array.isArray(dateParts[0]) && dateParts[0][0] != null) {
      year = String(dateParts[0][0])
    } else if (typeof item.issued?.literal === 'string') {
      const m = item.issued.literal.match(/\d{4}/)
      if (m) year = m[0]
    }

    const doi = normalizeDoi(
      typeof item.DOI === 'string' ? item.DOI : typeof item.doi === 'string' ? item.doi : undefined
    )
    const url = typeof item.URL === 'string'
      ? item.URL.trim()
      : typeof item.url === 'string'
        ? item.url.trim()
        : undefined

    const base: Omit<CitationEntry, 'formattedCitation'> = {
      key,
      type: typeof item.type === 'string' ? item.type : 'article',
      title: typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '',
      authors,
      authorSummary: buildAuthorSummary(authors),
      year,
      venue:
        typeof item['container-title'] === 'string'
          ? item['container-title']
          : typeof item.publisher === 'string'
            ? item.publisher
            : '',
      ...(doi ? { doi } : {}),
      ...(url ? { url } : {})
    }

    results.push({
      ...base,
      formattedCitation: formatCitationLine(base)
    })
  }

  return results
}

export const parseBibliographyContent = (
  content: string,
  filePath?: string | null
): CitationEntry[] => {
  const normalizedPath = (filePath ?? '').trim().toLowerCase()
  const trimmed = String(content || '').trim()
  if (normalizedPath.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return parseCslJson(content)
  }
  return parseBibtex(content)
}
