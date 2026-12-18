import { parseCodeFenceMetadata } from '@shared/liveLinks/codeFenceMeta'
import { parseMetricPointerLinks } from '@shared/liveLinks/metricBinding'
import { parseSourceLineLinks } from '@shared/liveLinks/sourceSnippet'
import { parseMediaAnchorHref } from '@shared/plugins/liveLinksExt/mediaAnchor'
import { extractPromptVariables } from '@shared/plugins/liveLinksExt/promptRunner'
import type {
  CodeFenceMetadata,
  MetricPointerReference,
  SourceLineReference
} from '@shared/types/liveLinks'
import type {
  MediaAnchorParseResult,
  PromptVariableDescriptor
} from '@shared/types/liveLinksExt'

export interface MarkdownCsvLinkRef {
  id: string
  label: string
  relativePath: string
  line: number
}

export interface MarkdownInlineTableBlock {
  id: string
  line: number
  headers: string[]
  rows: string[][]
}

export interface MarkdownCodeFenceBlock {
  id: string
  line: number
  endLine: number
  infoString: string
  language: string
  code: string
  meta: CodeFenceMetadata
}

export interface MarkdownMediaLinkRef {
  id: string
  label: string
  rawHref: string
  line: number
  parsed: MediaAnchorParseResult
}

export interface MarkdownWhiteboardLinkRef {
  id: string
  label: string
  relativePath: string
  line: number
}

export interface ParsedEngine2DocumentInventory {
  csvLinks: MarkdownCsvLinkRef[]
  inlineTables: MarkdownInlineTableBlock[]
  codeFences: MarkdownCodeFenceBlock[]
  sourceLinks: SourceLineReference[]
  metricLinks: MetricPointerReference[]
  mediaLinks: MarkdownMediaLinkRef[]
  whiteboardLinks: MarkdownWhiteboardLinkRef[]
  promptVariables: PromptVariableDescriptor[]
}

const CSV_LINK_RE = /(?<!!)\[([^\]]*)\]\(([^()\s]+\.csv)(?:\s+"[^"]*")?\)/gi
const SVG_LINK_RE = /!?\[([^\]]*)\]\(([^()\s]+\.svg)(?:[?#][^()\s]*)?\)/gi
const GENERAL_MEDIA_LINK_RE = /(?<!!)\[([^\]]+)\]\(([^()\s]+)\)/g
const FENCE_RE = /^(\s*)(`{3,}|~{3,})(.*)$/

const MEDIA_EXT_RE = /\.(?:pdf|mp3|wav|m4a|ogg|flac|aac|mp4|webm|mov|mkv)(?:$|[#?])/i

const isSafeRelativePath = (href: string): boolean => {
  const trimmed = href.trim()
  if (!trimmed) return false
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !trimmed.startsWith('//')
}

const parsePipeRow = (line: string): string[] => {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map((cell) => cell.trim())
}

const isSeparatorRow = (line: string, expectedCols: number): boolean => {
  const cells = parsePipeRow(line)
  if (cells.length !== expectedCols || cells.length === 0) return false
  return cells.every((c) => /^:?-{3,}:?$/.test(c))
}

/**
 * Single-pass lightweight extractor for Engine 2 Live Links inventory in a Markdown document.
 * Strictly ignores non-standard `![[...]]` wiki embeds and fenced code interiors when scanning prose links.
 */
export function scanEngine2DocumentInventory(markdown: string): ParsedEngine2DocumentInventory {
  if (!markdown) {
    return {
      csvLinks: [],
      inlineTables: [],
      codeFences: [],
      sourceLinks: [],
      metricLinks: [],
      mediaLinks: [],
      whiteboardLinks: [],
      promptVariables: []
    }
  }

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const csvLinks: MarkdownCsvLinkRef[] = []
  const inlineTables: MarkdownInlineTableBlock[] = []
  const codeFences: MarkdownCodeFenceBlock[] = []
  const mediaLinks: MarkdownMediaLinkRef[] = []
  const whiteboardLinks: MarkdownWhiteboardLinkRef[] = []

  let activeFence: {
    char: '`' | '~'
    len: number
    startLine: number
    infoString: string
    bodyLines: string[]
  } | null = null

  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const lineNum = i + 1

    if (!activeFence) {
      const fMatch = line.match(FENCE_RE)
      if (fMatch?.[2]) {
        activeFence = {
          char: fMatch[2][0] as '`' | '~',
          len: fMatch[2].length,
          startLine: lineNum,
          infoString: (fMatch[3] ?? '').trim(),
          bodyLines: []
        }
        i += 1
        continue
      }
    } else {
      const trimmed = line.trimStart()
      const closeRe = activeFence.char === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/
      const closeMatch = trimmed.match(closeRe)
      if (closeMatch?.[1] && closeMatch[1].length >= activeFence.len) {
        const meta = parseCodeFenceMetadata(activeFence.infoString)
        codeFences.push({
          id: `fence-${activeFence.startLine}`,
          line: activeFence.startLine,
          endLine: lineNum,
          infoString: activeFence.infoString,
          language: meta.language,
          code: activeFence.bodyLines.join('\n'),
          meta
        })
        activeFence = null
      } else {
        activeFence.bodyLines.push(line)
      }
      i += 1
      continue
    }

    // Inline Markdown pipe table detection (header + separator + >=1 row)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      (lines[i + 1] ?? '').includes('-')
    ) {
      const headers = parsePipeRow(line)
      if (headers.length >= 2 && isSeparatorRow(lines[i + 1] ?? '', headers.length)) {
        const rows: string[][] = []
        let rIdx = i + 2
        while (rIdx < lines.length) {
          const rowLine = lines[rIdx] ?? ''
          if (!rowLine.includes('|') || rowLine.trim() === '') break
          const parsedCells = parsePipeRow(rowLine)
          const normalizedRow = headers.map((_, ci) => parsedCells[ci] ?? '')
          rows.push(normalizedRow)
          rIdx += 1
        }
        inlineTables.push({
          id: `table-${lineNum}`,
          line: lineNum,
          headers,
          rows
        })
        i = rIdx
        continue
      }
    }

    const sanitizedLine = line.replace(/!\[\[[^\]]*\]\]/g, '')

    CSV_LINK_RE.lastIndex = 0
    let csvMatch: RegExpExecArray | null
    while ((csvMatch = CSV_LINK_RE.exec(sanitizedLine)) !== null) {
      const rel = (csvMatch[2] ?? '').trim()
      if (!isSafeRelativePath(rel)) continue
      csvLinks.push({
        id: `csv-${lineNum}-${csvMatch.index}`,
        label: (csvMatch[1] ?? rel).trim() || rel,
        relativePath: rel,
        line: lineNum
      })
    }

    SVG_LINK_RE.lastIndex = 0
    let svgMatch: RegExpExecArray | null
    while ((svgMatch = SVG_LINK_RE.exec(sanitizedLine)) !== null) {
      const rel = (svgMatch[2] ?? '').trim()
      if (!isSafeRelativePath(rel)) continue
      whiteboardLinks.push({
        id: `svg-${lineNum}-${svgMatch.index}`,
        label: (svgMatch[1] ?? rel).trim() || rel,
        relativePath: rel,
        line: lineNum
      })
    }

    GENERAL_MEDIA_LINK_RE.lastIndex = 0
    let medMatch: RegExpExecArray | null
    while ((medMatch = GENERAL_MEDIA_LINK_RE.exec(sanitizedLine)) !== null) {
      const href = (medMatch[2] ?? '').trim()
      if (!MEDIA_EXT_RE.test(href)) continue
      const label = (medMatch[1] ?? href).trim()
      mediaLinks.push({
        id: `media-${lineNum}-${medMatch.index}`,
        label,
        rawHref: href,
        line: lineNum,
        parsed: parseMediaAnchorHref(href, label)
      })
    }

    i += 1
  }

  return {
    csvLinks,
    inlineTables,
    codeFences,
    sourceLinks: parseSourceLineLinks(markdown),
    metricLinks: parseMetricPointerLinks(markdown),
    mediaLinks,
    whiteboardLinks,
    promptVariables: extractPromptVariables(markdown)
  }
}
