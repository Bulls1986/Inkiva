import type {
  BilingualAlignmentEntry,
  BilingualSegment,
  BilingualSyncMap,
  PairedBilingualAlignmentEntry
} from '@shared/types/outlineExt'

function hashTextPure(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0xcbf29ce4
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

function slugifyHeading(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'section'
}

/**
 * Extract aligned heading and prose segments from a Markdown document while skipping
 * leading YAML frontmatter and fenced code blocks.
 */
export function extractBilingualSegments(markdown: string): BilingualSegment[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const segments: BilingualSegment[] = []

  let i = 0
  if (lines[0]?.trim() === '---') {
    let endFm = -1
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].trim()
      if (t === '---' || t === '...') {
        endFm = j
        break
      }
    }
    if (endFm !== -1) {
      i = endFm + 1
    }
  }

  let sectionIndex = 0
  let headingAnchor = 'root'
  let headingLevel = 0
  let fenceMarker: string | null = null
  let paraLines: string[] = []
  let paraStart = 0

  const flushParagraph = (endLine: number): void => {
    if (paraLines.length === 0) return
    const joined = paraLines.join('\n').trim()
    paraLines = []
    if (!joined) return
    segments.push({
      index: segments.length,
      sectionIndex,
      headingAnchor,
      headingLevel,
      kind: 'paragraph',
      startLine: paraStart,
      endLine,
      text: joined,
      contentHash: hashTextPure(joined)
    })
  }

  for (; i < lines.length; i++) {
    const lineNum = i + 1
    const raw = lines[i]
    const trimmed = raw.trim()

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMarker !== null) {
      if (trimmed.startsWith(fenceMarker[0]) && trimmed.length >= fenceMarker.length && /^[`~]+\s*$/.test(trimmed)) {
        fenceMarker = null
      }
      continue
    }
    if (fenceMatch) {
      flushParagraph(lineNum - 1)
      fenceMarker = fenceMatch[1]
      continue
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
    if (headingMatch) {
      flushParagraph(lineNum - 1)
      sectionIndex++
      headingLevel = headingMatch[1].length
      headingAnchor = slugifyHeading(headingMatch[2])
      const text = headingMatch[2].trim()
      segments.push({
        index: segments.length,
        sectionIndex,
        headingAnchor,
        headingLevel,
        kind: 'heading',
        startLine: lineNum,
        endLine: lineNum,
        text,
        contentHash: hashTextPure(text)
      })
      continue
    }

    if (trimmed === '') {
      flushParagraph(lineNum - 1)
      continue
    }

    if (paraLines.length === 0) {
      paraStart = lineNum
    }
    paraLines.push(raw)
  }

  flushParagraph(lines.length)
  return segments
}

function groupBySection(segments: readonly BilingualSegment[]): Map<number, BilingualSegment[]> {
  const map = new Map<number, BilingualSegment[]>()
  for (const seg of segments) {
    const list = map.get(seg.sectionIndex)
    if (list) list.push(seg)
    else map.set(seg.sectionIndex, [seg])
  }
  return map
}

/**
 * Build deterministic paragraph-level bidirectional alignment map between source (`leftMarkdown`)
 * and translation (`rightMarkdown`), optionally detecting stale source edits against previous hashes.
 */
export function buildBilingualSyncMap(
  leftMarkdown: string,
  rightMarkdown: string,
  options?: { previousLeftHashes?: Readonly<Record<number, string>> }
): BilingualSyncMap {
  const leftSegs = extractBilingualSegments(leftMarkdown)
  const rightSegs = extractBilingualSegments(rightMarkdown)
  const leftGroups = groupBySection(leftSegs)
  const rightGroups = groupBySection(rightSegs)
  const maxSection = Math.max(
    leftSegs.reduce((m, s) => Math.max(m, s.sectionIndex), 0),
    rightSegs.reduce((m, s) => Math.max(m, s.sectionIndex), 0)
  )

  const alignments: BilingualAlignmentEntry[] = []
  const paired: PairedBilingualAlignmentEntry[] = []
  let alignedCount = 0
  let untranslatedCount = 0
  let staleCount = 0

  for (let sec = 0; sec <= maxSection; sec++) {
    const lList = leftGroups.get(sec) ?? []
    const rList = rightGroups.get(sec) ?? []
    const pairTotal = Math.max(lList.length, rList.length)

    for (let k = 0; k < pairTotal; k++) {
      const left = lList[k] ?? null
      const right = rList[k] ?? null

      if (left && right) {
        const prevHash = options?.previousLeftHashes?.[left.index]
        const isStale = prevHash !== undefined && prevHash !== left.contentHash
        if (isStale) {
          staleCount++
        } else {
          alignedCount++
        }
        const entry: PairedBilingualAlignmentEntry = {
          pairIndex: alignments.length,
          left,
          right,
          status: isStale ? 'stale-source' : 'aligned',
          ratio: 1
        }
        alignments.push(entry)
        paired.push(entry)
      } else if (left && !right) {
        untranslatedCount++
        alignments.push({
          pairIndex: alignments.length,
          left,
          right: null,
          status: 'untranslated-right',
          ratio: 0
        })
      } else if (!left && right) {
        alignments.push({
          pairIndex: alignments.length,
          left: null,
          right,
          status: 'orphan-right',
          ratio: 0
        })
      }
    }
  }

  const totalSource = leftSegs.length
  const progressPct = totalSource === 0
    ? 100
    : Math.round(((alignedCount + staleCount) / totalSource) * 100)

  return {
    leftSegmentCount: leftSegs.length,
    rightSegmentCount: rightSegs.length,
    alignments,
    paired,
    alignedCount,
    untranslatedCount,
    staleCount,
    progressPct
  }
}

function interpolateMappedLine(fromSeg: BilingualSegment, toSeg: BilingualSegment, line: number): number {
  const fromSpan = Math.max(1, fromSeg.endLine - fromSeg.startLine)
  const toSpan = Math.max(1, toSeg.endLine - toSeg.startLine)
  const offset = Math.max(0, Math.min(1, (line - fromSeg.startLine) / fromSpan))
  if (fromSeg.endLine === fromSeg.startLine) return toSeg.startLine
  return Math.round(toSeg.startLine + offset * toSpan)
}

const fallbackPairedCache = new WeakMap<
  BilingualAlignmentEntry[],
  { length: number; paired: PairedBilingualAlignmentEntry[] }
>()

function getPairedAlignments(syncMap: BilingualSyncMap): readonly PairedBilingualAlignmentEntry[] {
  if (syncMap.paired) return syncMap.paired
  const cached = fallbackPairedCache.get(syncMap.alignments)
  if (cached && cached.length === syncMap.alignments.length) {
    return cached.paired
  }
  const paired = syncMap.alignments.filter(
    (a): a is PairedBilingualAlignmentEntry => a.left !== null && a.right !== null
  )
  fallbackPairedCache.set(syncMap.alignments, { length: syncMap.alignments.length, paired })
  return paired
}

function mapLineUsingPaired(
  paired: readonly PairedBilingualAlignmentEntry[],
  line: number,
  getFrom: (entry: PairedBilingualAlignmentEntry) => BilingualSegment,
  getTo: (entry: PairedBilingualAlignmentEntry) => BilingualSegment
): number {
  if (paired.length === 0) return Math.max(1, line)

  // Binary search for largest index where fromSeg.startLine <= line
  let lo = 0
  let hi = paired.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (getFrom(paired[mid]!).startLine <= line) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  const idx = lo - 1

  if (idx >= 0) {
    const cand = paired[idx]!
    const fromSeg = getFrom(cand)
    if (line <= fromSeg.endLine) {
      return interpolateMappedLine(fromSeg, getTo(cand), line)
    }
  }

  if (idx < 0) {
    return getTo(paired[0]!).startLine
  }
  if (idx >= paired.length - 1) {
    return getTo(paired[paired.length - 1]!).startLine
  }

  const prev = paired[idx]!
  const next = paired[idx + 1]!
  const distPrev = line - getFrom(prev).endLine
  const distNext = getFrom(next).startLine - line
  const nearest = distPrev <= distNext ? prev : next
  return getTo(nearest).startLine
}

/**
 * Map a 1-based source line number in the left editor to the corresponding target line in the right editor.
 */
export function mapLeftLineToRight(syncMap: BilingualSyncMap, leftLine: number): number {
  return mapLineUsingPaired(
    getPairedAlignments(syncMap),
    leftLine,
    (a) => a.left,
    (a) => a.right
  )
}

/**
 * Map a 1-based target line number in the right editor back to the corresponding source line in the left editor.
 */
export function mapRightLineToLeft(syncMap: BilingualSyncMap, rightLine: number): number {
  return mapLineUsingPaired(
    getPairedAlignments(syncMap),
    rightLine,
    (a) => a.right,
    (a) => a.left
  )
}
