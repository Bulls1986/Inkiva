import { type BlockIndexTree } from '../index/blockTree'

export interface DocPosition {
  readonly blockIndex: number
  readonly utf16Offset: number
}

export interface DocSelectionRange {
  readonly anchor: DocPosition
  readonly focus: DocPosition
  readonly isCollapsed: boolean
  readonly affinity: 'leading' | 'trailing'
}

export interface MountedSegment<TNode = unknown> {
  readonly kind: 'text' | 'br'
  readonly text: string
  readonly logicalStart: number
  readonly logicalEnd: number
  readonly hidden?: boolean
  readonly node?: TNode
}

export interface SelectionMapperHost<TNode = unknown> {
  getBlockText(blockIndex: number): string
  getMountedSegments(blockIndex: number): readonly MountedSegment<TNode>[] | null
}

export interface LogicalToDomResult<TNode = unknown> {
  readonly node: TNode
  readonly offset: number
}

export interface SelectionMapper<TNode = unknown> {
  globalToDocPosition(globalUtf16: number): DocPosition
  docPositionToGlobal(pos: DocPosition): number
  logicalToDom(
    blockIndex: number,
    utf16Offset: number,
    affinity?: 'leading' | 'trailing'
  ): LogicalToDomResult<TNode> | null
  domToLogical(node: TNode, domOffset: number): DocPosition | null
}

export function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff
}

export function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff
}

/**
 * Snaps a UTF-16 offset so it never splits a surrogate pair.
 */
export function snapToCharBoundary(
  text: string,
  offset: number,
  affinity: 'leading' | 'trailing' = 'leading'
): number {
  if (offset <= 0) return 0
  if (offset >= text.length) return text.length
  if (isLowSurrogate(text.charCodeAt(offset)) && isHighSurrogate(text.charCodeAt(offset - 1))) {
    return affinity === 'trailing' ? offset + 1 : offset - 1
  }
  return offset
}

/**
 * Creates a DOM-free SelectionMapper honoring all 5 SELECTION-MAPPING-CONTRACT invariants:
 * 1. Surrogate pair safety
 * 2. Hidden syntax monotonic bijection
 * 3. Reveal toggle logical position preservation
 * 4. Hard break `<br>` single-step mapping
 * 5. Virtualized off-window safety (`null` when unmounted)
 */
export function createSelectionMapper<TNode = unknown>(
  index: BlockIndexTree,
  host: SelectionMapperHost<TNode>
): SelectionMapper<TNode> {
  // Reverse lookup table keyed by segment node identity
  const segmentLookup = new WeakMap<object, { blockIndex: number; segment: MountedSegment<TNode> }>()

  const getSegmentsWithLookup = (blockIndex: number): readonly MountedSegment<TNode>[] | null => {
    const segs = host.getMountedSegments(blockIndex)
    if (!segs) return null
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      const key = (seg.node ?? seg) as unknown
      if (key && typeof key === 'object') {
        segmentLookup.set(key, { blockIndex, segment: seg })
      }
    }
    return segs
  }

  return {
    globalToDocPosition(globalUtf16: number): DocPosition {
      if (index.count === 0) return { blockIndex: 0, utf16Offset: 0 }
      const clamped = Math.max(0, globalUtf16)
      const blockIndex = index.findBlockAtUtf16(clamped)
      const blk = index.getBlock(blockIndex)
      const text = host.getBlockText(blockIndex)
      const rel = Math.max(0, Math.min(clamped - blk.utf16Start, blk.utf16End - blk.utf16Start))
      const safe = text.length > 0 ? snapToCharBoundary(text, Math.min(rel, text.length), 'leading') : rel
      return { blockIndex, utf16Offset: safe }
    },

    docPositionToGlobal(pos: DocPosition): number {
      if (index.count === 0) return 0
      const blockIndex = Math.max(0, Math.min(pos.blockIndex, index.count - 1))
      const blk = index.getBlock(blockIndex)
      const blockLen = blk.utf16End - blk.utf16Start
      const clamped = Math.max(0, Math.min(pos.utf16Offset, blockLen))
      return blk.utf16Start + clamped
    },

    logicalToDom(
      blockIndex: number,
      utf16Offset: number,
      affinity: 'leading' | 'trailing' = 'leading'
    ): LogicalToDomResult<TNode> | null {
      const segs = getSegmentsWithLookup(blockIndex)
      if (!segs || segs.length === 0) return null

      const text = host.getBlockText(blockIndex)
      const target = text.length > 0 ? snapToCharBoundary(text, utf16Offset, affinity) : Math.max(0, utf16Offset)

      // 1. Direct hit in a visible segment or hard break
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i]
        if (target < seg.logicalStart || target > seg.logicalEnd) continue
        if (seg.hidden) {
          // Hidden syntax mark: project to adjacent visible boundary along affinity
          if (affinity === 'trailing') {
            for (let j = i + 1; j < segs.length; j++) {
              if (!segs[j].hidden) {
                return { node: (segs[j].node ?? segs[j]) as TNode, offset: 0 }
              }
            }
            for (let j = i - 1; j >= 0; j--) {
              if (!segs[j].hidden) {
                return {
                  node: (segs[j].node ?? segs[j]) as TNode,
                  offset: segs[j].kind === 'br' ? 1 : segs[j].text.length
                }
              }
            }
          } else {
            for (let j = i - 1; j >= 0; j--) {
              if (!segs[j].hidden) {
                return {
                  node: (segs[j].node ?? segs[j]) as TNode,
                  offset: segs[j].kind === 'br' ? 1 : segs[j].text.length
                }
              }
            }
            for (let j = i + 1; j < segs.length; j++) {
              if (!segs[j].hidden) {
                return { node: (segs[j].node ?? segs[j]) as TNode, offset: 0 }
              }
            }
          }
          return null
        }

        if (seg.kind === 'br') {
          const domOff = target >= seg.logicalEnd ? 1 : 0
          return { node: (seg.node ?? seg) as TNode, offset: domOff }
        }
        return { node: (seg.node ?? seg) as TNode, offset: target - seg.logicalStart }
      }

      // 2. Clamp to first/last visible segment if offset falls just outside
      const first = segs[0]
      if (target <= first.logicalStart) {
        return { node: (first.node ?? first) as TNode, offset: 0 }
      }
      const last = segs[segs.length - 1]
      return {
        node: (last.node ?? last) as TNode,
        offset: last.kind === 'br' ? 1 : last.text.length
      }
    },

    domToLogical(node: TNode, domOffset: number): DocPosition | null {
      if (!node || typeof node !== 'object') return null
      const hit = segmentLookup.get(node as object)
      if (!hit) return null
      const { blockIndex, segment } = hit
      if (segment.kind === 'br') {
        return {
          blockIndex,
          utf16Offset: domOffset > 0 ? segment.logicalEnd : segment.logicalStart
        }
      }
      const clamped = Math.max(0, Math.min(domOffset, segment.text.length))
      const rawOffset = segment.logicalStart + clamped
      const text = host.getBlockText(blockIndex)
      const safe = text.length > 0 ? snapToCharBoundary(text, rawOffset, 'leading') : rawOffset
      return { blockIndex, utf16Offset: safe }
    }
  }
}
