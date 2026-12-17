import type {
  AuthorshipExportReportRequest,
  AuthorshipSaveInput,
  AuthorshipSegment,
  AuthorshipSource,
  AuthorshipSummary
} from '../types/authorship'

export const toPlainAuthorshipSegments = (
  segments: readonly AuthorshipSegment[]
): AuthorshipSegment[] =>
  Array.from(segments, (seg) => ({
    id: String(seg.id),
    source: seg.source,
    startLine: Number(seg.startLine),
    endLine: Number(seg.endLine),
    charCount: Number(seg.charCount),
    lineHashes: Array.isArray(seg.lineHashes) ? Array.from(seg.lineHashes, (h) => String(h)) : [],
    updatedAt: Number(seg.updatedAt),
    ...(seg.note ? { note: String(seg.note) } : {})
  }))

export const toPlainAuthorshipSaveInput = (input: AuthorshipSaveInput): AuthorshipSaveInput => ({
  segments: toPlainAuthorshipSegments(input.segments ?? []),
  ...(input.companionEnabled !== undefined
    ? { companionEnabled: Boolean(input.companionEnabled) }
    : {})
})

export const toPlainAuthorshipExportRequest = (
  request: AuthorshipExportReportRequest
): AuthorshipExportReportRequest => ({
  filePath: request.filePath ? String(request.filePath) : null,
  markdown: String(request.markdown ?? ''),
  segments: toPlainAuthorshipSegments(request.segments ?? []),
  format: request.format,
  ...(request.saveToFile !== undefined ? { saveToFile: Boolean(request.saveToFile) } : {})
})

export const splitMarkdownLines = (markdown: string): string[] => {
  if (!markdown) return []
  return markdown.replace(/\r\n?/g, '\n').split('\n')
}

export const hashLineFingerprint = (line: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < line.length; i += 1) {
    hash ^= line.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const buildSegment = (
  source: AuthorshipSource,
  startLine: number,
  linesSlice: readonly string[],
  updatedAt: number,
  note?: string
): AuthorshipSegment => ({
  id: `${source}:${startLine}:${startLine + linesSlice.length - 1}:${updatedAt}`,
  source,
  startLine,
  endLine: startLine + linesSlice.length - 1,
  charCount: linesSlice.reduce((sum, line) => sum + line.length, 0),
  lineHashes: linesSlice.map(hashLineFingerprint),
  updatedAt,
  ...(note ? { note } : {})
})

interface LineEntry {
  source: AuthorshipSource
  updatedAt: number
  note?: string
}

const expandSegmentsToLineEntries = (
  segments: readonly AuthorshipSegment[],
  lineCount: number,
  fallbackSource: AuthorshipSource = 'human',
  fallbackTime = 0
): LineEntry[] => {
  const entries: LineEntry[] = Array.from({ length: lineCount }, () => ({
    source: fallbackSource,
    updatedAt: fallbackTime
  }))
  for (const seg of segments) {
    const start = Math.max(1, seg.startLine)
    const end = Math.min(lineCount, seg.endLine)
    for (let line = start; line <= end; line += 1) {
      entries[line - 1] = {
        source: seg.source,
        updatedAt: seg.updatedAt,
        ...(seg.note ? { note: seg.note } : {})
      }
    }
  }
  return entries
}

const collapseLineEntriesToSegments = (
  lines: readonly string[],
  entries: readonly LineEntry[]
): AuthorshipSegment[] => {
  if (lines.length === 0 || entries.length === 0) return []
  const segments: AuthorshipSegment[] = []
  let runStartIdx = 0

  for (let i = 1; i <= lines.length; i += 1) {
    const prev = entries[runStartIdx]
    const curr = i < lines.length ? entries[i] : null
    if (curr && curr.source === prev.source) {
      continue
    }
    const slice = lines.slice(runStartIdx, i)
    let latestUpdated = prev.updatedAt
    let note = prev.note
    for (let k = runStartIdx; k < i; k += 1) {
      if (entries[k].updatedAt >= latestUpdated) {
        latestUpdated = entries[k].updatedAt
        if (entries[k].note) note = entries[k].note
      }
    }
    segments.push(buildSegment(prev.source, runStartIdx + 1, slice, latestUpdated, note))
    runStartIdx = i
  }

  return segments
}

export interface AttributionDiffOptions {
  now?: number
  note?: string
}

export const applyAttributionDiff = (
  prevSegments: readonly AuthorshipSegment[],
  beforeMarkdown: string,
  afterMarkdown: string,
  source: AuthorshipSource,
  options: AttributionDiffOptions = {}
): AuthorshipSegment[] => {
  const now = options.now ?? Date.now()
  const afterLines = splitMarkdownLines(afterMarkdown)
  if (afterLines.length === 0) return []

  const beforeLines = splitMarkdownLines(beforeMarkdown)
  if (beforeLines.length === 0) {
    return [buildSegment(source, 1, afterLines, now, options.note)]
  }

  const prevEntries = expandSegmentsToLineEntries(prevSegments, beforeLines.length, 'human', now)
  if (beforeMarkdown === afterMarkdown) {
    return prevSegments.length > 0
      ? collapseLineEntriesToSegments(afterLines, prevEntries)
      : []
  }

  let prefixLen = 0
  const minLen = Math.min(beforeLines.length, afterLines.length)
  while (prefixLen < minLen && beforeLines[prefixLen] === afterLines[prefixLen]) {
    prefixLen += 1
  }

  let suffixLen = 0
  while (
    suffixLen < beforeLines.length - prefixLen &&
    suffixLen < afterLines.length - prefixLen &&
    beforeLines[beforeLines.length - 1 - suffixLen] ===
      afterLines[afterLines.length - 1 - suffixLen]
  ) {
    suffixLen += 1
  }

  let insertStartIdx = prefixLen
  let insertEndIdx = afterLines.length - suffixLen

  const nextEntries: LineEntry[] = Array.from({ length: afterLines.length }, (_, idx) => {
    if (idx < prefixLen) {
      return prevEntries[idx]
    }
    const suffixOffset = afterLines.length - idx
    if (suffixOffset <= suffixLen) {
      return prevEntries[beforeLines.length - suffixOffset]
    }
    return {
      source,
      updatedAt: now,
      ...(options.note ? { note: options.note } : {})
    }
  })

  // Trim boundary blank spacer lines when they sit immediately beside an existing
  // different-source region so blank separator lines do not visually light up.
  if (insertEndIdx > insertStartIdx && prevSegments.length > 0) {
    while (
      insertEndIdx > insertStartIdx + 1 &&
      afterLines[insertEndIdx - 1].trim() === '' &&
      insertEndIdx < afterLines.length
    ) {
      nextEntries[insertEndIdx - 1] = { ...nextEntries[insertEndIdx] }
      insertEndIdx -= 1
    }
    while (
      insertStartIdx < insertEndIdx - 1 &&
      afterLines[insertStartIdx].trim() === '' &&
      insertStartIdx > 0
    ) {
      nextEntries[insertStartIdx] = { ...nextEntries[insertStartIdx - 1] }
      insertStartIdx += 1
    }
  }

  return collapseLineEntriesToSegments(afterLines, nextEntries)
}

export const reconcileAuthorshipWithMarkdown = (
  storedSegments: readonly AuthorshipSegment[],
  markdown: string,
  externalSource: AuthorshipSource = 'paste',
  now = Date.now()
): AuthorshipSegment[] => {
  const lines = splitMarkdownLines(markdown)
  if (lines.length === 0) return []
  if (storedSegments.length === 0) return []

  const storedLines: Array<{ hash: string; entry: LineEntry }> = []
  for (const seg of storedSegments) {
    for (let i = 0; i < seg.lineHashes.length; i += 1) {
      storedLines.push({
        hash: seg.lineHashes[i],
        entry: {
          source: seg.source,
          updatedAt: seg.updatedAt,
          ...(seg.note ? { note: seg.note } : {})
        }
      })
    }
  }

  if (storedLines.length === 0) return []

  const nextHashes = lines.map(hashLineFingerprint)
  // Greedy two-pointer + small lookahead alignment keeps runtime linear even on large docs.
  const entries: LineEntry[] = Array.from({ length: lines.length }, () => ({
    source: externalSource,
    updatedAt: now,
    note: 'external-reload'
  }))

  let storedCursor = 0
  for (let i = 0; i < nextHashes.length; i += 1) {
    const targetHash = nextHashes[i]
    let foundIdx = -1
    const scanLimit = Math.min(storedLines.length, storedCursor + 32)
    for (let j = storedCursor; j < scanLimit; j += 1) {
      if (storedLines[j].hash === targetHash) {
        foundIdx = j
        break
      }
    }
    if (foundIdx === -1) {
      for (let j = scanLimit; j < storedLines.length; j += 1) {
        if (storedLines[j].hash === targetHash) {
          foundIdx = j
          break
        }
      }
    }
    if (foundIdx !== -1) {
      entries[i] = storedLines[foundIdx].entry
      storedCursor = foundIdx + 1
    }
  }

  return collapseLineEntriesToSegments(lines, entries)
}

export const approveAllSegmentsAsHuman = (
  markdown: string,
  now = Date.now()
): AuthorshipSegment[] => {
  const lines = splitMarkdownLines(markdown)
  if (lines.length === 0) return []
  return [buildSegment('human', 1, lines, now, 'manual-review')]
}

export const computeAuthorshipSummary = (
  markdown: string,
  segments: readonly AuthorshipSegment[]
): AuthorshipSummary => {
  const lines = splitMarkdownLines(markdown)
  if (lines.length === 0) {
    return {
      hasTrackedEdits: segments.length > 0,
      totalChars: 0,
      humanChars: 0,
      pasteChars: 0,
      aiChars: 0,
      humanPct: 0,
      pastePct: 0,
      aiPct: 0,
      segmentCount: segments.length
    }
  }

  const totalChars = lines.reduce((sum, line) => sum + line.length, 0)
  if (totalChars === 0) {
    return {
      hasTrackedEdits: segments.length > 0,
      totalChars: 0,
      humanChars: 0,
      pasteChars: 0,
      aiChars: 0,
      humanPct: 0,
      pastePct: 0,
      aiPct: 0,
      segmentCount: segments.length
    }
  }

  if (segments.length === 0) {
    return {
      hasTrackedEdits: false,
      totalChars,
      humanChars: totalChars,
      pasteChars: 0,
      aiChars: 0,
      humanPct: 100,
      pastePct: 0,
      aiPct: 0,
      segmentCount: 0
    }
  }

  const entries = expandSegmentsToLineEntries(segments, lines.length, 'human', 0)
  let humanChars = 0
  let pasteChars = 0
  let aiChars = 0

  for (let i = 0; i < lines.length; i += 1) {
    const len = lines[i].length
    const src = entries[i].source
    if (src === 'ai') aiChars += len
    else if (src === 'paste') pasteChars += len
    else humanChars += len
  }

  const aiPct = Math.round((aiChars / totalChars) * 100)
  const pastePct = Math.round((pasteChars / totalChars) * 100)
  const humanPct = Math.max(0, 100 - aiPct - pastePct)

  return {
    hasTrackedEdits: true,
    totalChars,
    humanChars,
    pasteChars,
    aiChars,
    humanPct,
    pastePct,
    aiPct,
    segmentCount: segments.length
  }
}
