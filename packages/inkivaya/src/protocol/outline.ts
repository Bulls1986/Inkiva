/**
 * Headless single-source-of-truth outline & section reader for Inkivaya M3
 * AI Bridge Protocol (v1.1-freeze-final, P0-6 / P0-8 / Setext guard).
 */
import { PieceBTree } from '../core/buffer/pieceTree'
import { sharedTextDecoder, sharedTextEncoder } from '../core/buffer/utf8'
import { BlockKind, type BlockIndexTree } from '../core/index/blockTree'
import {
  OutlineIndex,
  isSetextUnderlineCompanion,
  slugifyHeading
} from '../core/index/outlineIndex'
import { LazyBlockScanner } from '../core/parser/blockScanner'
import {
  AI_BRIDGE_DEFAULT_MAX_BLOCKS,
  AI_BRIDGE_HARD_MAX_BLOCKS,
  type AnchoredBlockDescriptor,
  type AnchoredOutlineSection,
  type GetOutlineResponse,
  type ReadSectionInput,
  type ReadSectionResponse
} from './aiBridge'
import {
  blockKindToName,
  computeBlockFingerprint,
  computeDocFingerprint,
  computeHeadingFingerprint
} from './sha256'

export interface HeadingRawSpan {
  readonly blockIndex: number
  readonly headingEndBlockExclusive: number
  readonly byteStart: number
  readonly byteEnd: number
  readonly isSetext: boolean
}

export function escapeHeadingPathSegment(title: string): string {
  return title.replace(/\\/g, '\\\\').replace(/#/g, '\\#')
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(sharedTextEncoder.encode(text).byteLength / 4))
}

export function scanDocumentForProtocol(tree: PieceBTree): {
  index: BlockIndexTree
  scanner: LazyBlockScanner
} {
  const scanner = new LazyBlockScanner()
  if (tree.byteLength > 0) {
    scanner.scanInitialSync(tree, tree.byteLength + 1)
  }
  return { index: scanner.index, scanner }
}

/**
 * Returns the byte span of a heading including its Setext underline companion
 * block when present, so `headingFingerprint` and `preserveHeading: true` stay
 * consistent across ATX and Setext headings.
 */
export function getHeadingRawSpan(
  index: BlockIndexTree,
  tree: PieceBTree,
  headingBlockIndex: number
): HeadingRawSpan {
  const headBlk = index.getBlock(headingBlockIndex)
  const hasCompanion =
    headingBlockIndex + 1 < index.count &&
    isSetextUnderlineCompanion(index, tree, headingBlockIndex + 1)

  if (hasCompanion) {
    const underlineBlk = index.getBlock(headingBlockIndex + 1)
    return {
      blockIndex: headingBlockIndex,
      headingEndBlockExclusive: headingBlockIndex + 2,
      byteStart: headBlk.byteStart,
      byteEnd: underlineBlk.byteEnd,
      isSetext: true
    }
  }

  return {
    blockIndex: headingBlockIndex,
    headingEndBlockExclusive: headingBlockIndex + 1,
    byteStart: headBlk.byteStart,
    byteEnd: headBlk.byteEnd,
    isSetext: false
  }
}

function buildBlockLineStarts(index: BlockIndexTree, tree: PieceBTree): Uint32Array {
  const count = index.count
  const lineStarts = new Uint32Array(count + 1)
  let currentLine = 1
  lineStarts[0] = 1

  for (let i = 0; i < count; i++) {
    const blk = index.getBlock(i)
    const slice = tree.readSlice(blk.byteStart, blk.byteEnd)
    let lfCount = 0
    for (let j = 0; j < slice.byteLength; j++) {
      if (slice[j] === 0x0a) lfCount++
    }
    currentLine += lfCount > 0 ? lfCount : (i < count - 1 ? 1 : 0)
    lineStarts[i + 1] = currentLine
  }

  return lineStarts
}

function getBlockEndLineInclusive(
  lineStarts: Uint32Array,
  blockIndex: number,
  blockCount: number,
  raw: string
): number {
  const start = lineStarts[blockIndex]
  if (raw.length === 0) return start
  const trimmed = raw.endsWith('\n') ? raw.slice(0, -1) : raw
  let extraLines = 0
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed.charCodeAt(i) === 10) extraLines++
  }
  const end = start + extraLines
  if (blockIndex < blockCount - 1) {
    return Math.min(end, Math.max(start, lineStarts[blockIndex + 1] - 1))
  }
  return end
}

export function buildAnchoredSections(
  index: BlockIndexTree,
  tree: PieceBTree,
  docVersion = tree.version
): AnchoredOutlineSection[] {
  const outline = new OutlineIndex()
  outline.rebuild(index, tree, docVersion)
  const entries = outline.getSnapshot()
  if (entries.length === 0) return []

  const lineStarts = buildBlockLineStarts(index, tree)
  const blockCount = index.count
  const totalBytes = tree.byteLength

  // Hierarchical stack tracking parent heading path and sibling duplicate counts per parent scope
  const stack: Array<{ level: number; segment: string }> = []
  const siblingCountsByScope = new Map<string, Map<string, number>>()
  const sections: AnchoredOutlineSection[] = []

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const level = Math.min(6, Math.max(1, entry.lvl)) as 1 | 2 | 3 | 4 | 5 | 6

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop()
    }

    const parentKey = stack.map((s) => s.segment).join('\0')
    let scopeCounts = siblingCountsByScope.get(parentKey)
    if (!scopeCounts) {
      scopeCounts = new Map<string, number>()
      siblingCountsByScope.set(parentKey, scopeCounts)
    }

    const escaped = escapeHeadingPathSegment(entry.content)
    const seen = (scopeCounts.get(escaped) ?? 0) + 1
    scopeCounts.set(escaped, seen)
    const segment = seen === 1 ? escaped : `${escaped}#${seen}`
    stack.push({ level, segment })
    const headingPath = stack.map((s) => s.segment)

    // Section ends before the next heading with level <= current level
    let endBlockExclusive = blockCount
    for (let j = i + 1; j < entries.length; j++) {
      if (entries[j].lvl <= level) {
        endBlockExclusive = entries[j].blockIndex
        break
      }
    }

    // Own content ends before the very next heading of any level
    const ownEndBlockExclusive = i + 1 < entries.length ? entries[i + 1].blockIndex : blockCount

    const startBlock = entry.blockIndex
    const startBlk = index.getBlock(startBlock)
    const headRaw = sharedTextDecoder.decode(tree.readSlice(startBlk.byteStart, startBlk.byteEnd))
    const headingSpan = getHeadingRawSpan(index, tree, startBlock)
    const headingRaw = sharedTextDecoder.decode(tree.readSlice(headingSpan.byteStart, headingSpan.byteEnd))
    const sectionEndByte = endBlockExclusive < blockCount
      ? index.getBlock(endBlockExclusive).byteStart
      : totalBytes
    const ownEndByte = ownEndBlockExclusive < blockCount
      ? index.getBlock(ownEndBlockExclusive).byteStart
      : totalBytes

    const sectionRaw = sharedTextDecoder.decode(tree.readSlice(startBlk.byteStart, sectionEndByte))
    const ownRaw = sharedTextDecoder.decode(tree.readSlice(startBlk.byteStart, ownEndByte))
    const startLine = lineStarts[startBlock]
    const lastSecIdx = Math.max(startBlock, endBlockExclusive - 1)
    const lastSecBlk = index.getBlock(lastSecIdx)
    const lastSecRaw = sharedTextDecoder.decode(tree.readSlice(lastSecBlk.byteStart, lastSecBlk.byteEnd))
    const endLine = getBlockEndLineInclusive(lineStarts, lastSecIdx, blockCount, lastSecRaw)

    const lastOwnIdx = Math.max(startBlock, ownEndBlockExclusive - 1)
    const lastOwnBlk = index.getBlock(lastOwnIdx)
    const lastOwnRaw = sharedTextDecoder.decode(tree.readSlice(lastOwnBlk.byteStart, lastOwnBlk.byteEnd))
    const ownContentEndLine = getBlockEndLineInclusive(lineStarts, lastOwnIdx, blockCount, lastOwnRaw)

    const slug = entry.slug || slugifyHeading(entry.content) || `heading-${startBlock}`
    sections.push({
      id: `L${level}:${slug}:${startBlock}`,
      level,
      title: entry.content,
      slug,
      startLine,
      endLine,
      ownContentEndLine,
      tokenEstimate: estimateTokens(ownRaw || sectionRaw),
      headingPath,
      blockIndex: startBlock,
      blockFingerprint: computeBlockFingerprint(BlockKind.Heading, headRaw),
      headingFingerprint: computeHeadingFingerprint(level, headingRaw),
      sectionBlockRange: [startBlock, endBlockExclusive]
    })
  }

  return sections
}

export function getOutlineFromDocument(input: {
  readonly path: string
  readonly source: 'live-editor' | 'disk-cold'
  readonly docRevision: number
  readonly tree: PieceBTree
  readonly index?: BlockIndexTree
}): GetOutlineResponse {
  const index = input.index ?? scanDocumentForProtocol(input.tree).index
  const rawDoc = input.tree.toText()
  const sections = buildAnchoredSections(index, input.tree, input.docRevision)
  const totalTokens = estimateTokens(rawDoc)

  return {
    path: input.path,
    source: input.source,
    docRevision: input.docRevision,
    docFingerprint: computeDocFingerprint(rawDoc),
    totalTokens,
    sections
  }
}

export function getOutlineFromMarkdown(input: {
  readonly path: string
  readonly markdown: string
  readonly source?: 'live-editor' | 'disk-cold'
  readonly docRevision?: number
}): GetOutlineResponse {
  const tree = PieceBTree.fromText(input.markdown)
  return getOutlineFromDocument({
    path: input.path,
    source: input.source ?? 'disk-cold',
    docRevision: input.docRevision ?? 0,
    tree
  })
}

export function headingPathsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function resolveHeadingSection(
  sections: readonly AnchoredOutlineSection[],
  query: { readonly headingPath?: readonly string[]; readonly heading?: string }
):
  | { readonly ok: true; readonly section: AnchoredOutlineSection }
  | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'AMBIGUOUS' } {
  if (query.headingPath && query.headingPath.length > 0) {
    const targetPath = query.headingPath
    const matches = sections.filter((s) => headingPathsEqual(s.headingPath, targetPath))
    if (matches.length === 1) return { ok: true, section: matches[0] }
    if (matches.length > 1) return { ok: false, reason: 'AMBIGUOUS' }
    return { ok: false, reason: 'NOT_FOUND' }
  }

  if (query.heading !== undefined) {
    const needle = query.heading.trim()
    const slugNeedle = slugifyHeading(needle)
    const exact = sections.filter(
      (s) => s.title === needle || s.id === needle || (slugNeedle.length > 0 && s.slug === slugNeedle)
    )
    if (exact.length === 1) return { ok: true, section: exact[0] }
    if (exact.length > 1) return { ok: false, reason: 'AMBIGUOUS' }
    return { ok: false, reason: 'NOT_FOUND' }
  }

  return { ok: false, reason: 'NOT_FOUND' }
}

export function readSectionFromDocument(
  input: ReadSectionInput & {
    readonly source: 'live-editor' | 'disk-cold'
    readonly docRevision: number
    readonly tree: PieceBTree
    readonly index?: BlockIndexTree
  }
): ReadSectionResponse {
  const index = input.index ?? scanDocumentForProtocol(input.tree).index
  const rawDoc = input.tree.toText()
  const docFingerprint = computeDocFingerprint(rawDoc)
  const sections = buildAnchoredSections(index, input.tree, input.docRevision)
  const resolved = resolveHeadingSection(sections, {
    headingPath: input.headingPath,
    heading: input.heading
  })

  if (!resolved.ok) {
    const label = input.headingPath?.join(' > ') ?? input.heading ?? '(empty)'
    throw new Error(
      resolved.reason === 'AMBIGUOUS'
        ? `Heading is ambiguous: ${label}`
        : `Heading not found: ${label}`
    )
  }

  const section = resolved.section
  const includeSubsections = input.includeSubsections ?? true
  const rangeStart = section.sectionBlockRange[0]
  let rangeEnd = section.sectionBlockRange[1]

  if (!includeSubsections) {
    const nextIdx = sections.findIndex((s) => s.blockIndex > section.blockIndex)
    rangeEnd = nextIdx >= 0 ? sections[nextIdx].blockIndex : index.count
  }

  const blockCount = index.count
  const startByte = index.getBlock(rangeStart).byteStart
  const endByte = rangeEnd < blockCount ? index.getBlock(rangeEnd).byteStart : input.tree.byteLength
  const content = sharedTextDecoder.decode(input.tree.readSlice(startByte, endByte))
  const lineStarts = buildBlockLineStarts(index, input.tree)
  const lastBlockIdx = Math.max(rangeStart, rangeEnd - 1)
  const lastBlk = index.getBlock(lastBlockIdx)
  const lastRaw = sharedTextDecoder.decode(input.tree.readSlice(lastBlk.byteStart, lastBlk.byteEnd))
  const endLine = getBlockEndLineInclusive(lineStarts, lastBlockIdx, blockCount, lastRaw)

  let blocks: AnchoredBlockDescriptor[] | undefined
  let totalSectionBlocks: number | undefined
  let truncated: boolean | undefined

  if (input.includeBlocks) {
    totalSectionBlocks = Math.max(0, rangeEnd - rangeStart)
    const blockOffset = Math.max(0, Math.trunc(input.blockOffset ?? 0))
    const requestedMax = input.maxBlocks ?? AI_BRIDGE_DEFAULT_MAX_BLOCKS
    const maxBlocks = Math.max(1, Math.min(AI_BRIDGE_HARD_MAX_BLOCKS, Math.trunc(requestedMax)))
    const sliceStart = rangeStart + blockOffset
    const sliceEnd = Math.min(rangeEnd, sliceStart + maxBlocks)

    blocks = []
    for (let bi = sliceStart; bi < sliceEnd; bi++) {
      const blk = index.getBlock(bi)
      const blkRaw = sharedTextDecoder.decode(input.tree.readSlice(blk.byteStart, blk.byteEnd))
      blocks.push({
        blockIndex: bi,
        kind: blockKindToName(blk.kind),
        startLine: lineStarts[bi],
        endLine: getBlockEndLineInclusive(lineStarts, bi, blockCount, blkRaw),
        blockFingerprint: computeBlockFingerprint(blk.kind, blkRaw),
        content: blkRaw
      })
    }
    truncated = sliceEnd < rangeEnd
  }

  return {
    path: input.path,
    source: input.source,
    docRevision: input.docRevision,
    docFingerprint,
    section: {
      id: section.id,
      title: section.title,
      headingPath: section.headingPath,
      blockIndex: section.blockIndex,
      blockFingerprint: section.blockFingerprint,
      headingFingerprint: section.headingFingerprint,
      startLine: section.startLine,
      endLine,
      content,
      tokens: estimateTokens(content),
      ...(input.includeBlocks
        ? { blocks, totalSectionBlocks, truncated }
        : {})
    }
  }
}

export function readSectionFromMarkdown(
  input: ReadSectionInput & {
    readonly markdown: string
    readonly source?: 'live-editor' | 'disk-cold'
    readonly docRevision?: number
  }
): ReadSectionResponse {
  const tree = PieceBTree.fromText(input.markdown)
  return readSectionFromDocument({
    ...input,
    source: input.source ?? 'disk-cold',
    docRevision: input.docRevision ?? 0,
    tree
  })
}
