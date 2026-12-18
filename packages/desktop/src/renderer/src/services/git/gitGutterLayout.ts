import type { GitGutterHunk } from './gitGutterDiff'
import type { TopLevelBlockRange } from '@/util/lineNavigation'

export interface GutterMarkerGeometry {
  hunk: GitGutterHunk
  leftPx: number
  topPx: number
  heightPx: number
}

export interface VisibleBlockLineWindow {
  minLine: number
  maxLine: number
  visibleBlockRects: Map<number, DOMRect>
}

export function resolveBlockRange(
  blocks: readonly TopLevelBlockRange[],
  startLine: number,
  endLine: number
): { firstBlockIdx: number; lastBlockIdx: number } | null {
  if (blocks.length === 0) return null

  let lo = 0
  let hi = blocks.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (blocks[mid]!.endLine < startLine) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  if (lo >= blocks.length) {
    const last = blocks.length - 1
    return { firstBlockIdx: last, lastBlockIdx: last }
  }
  const firstIdx = lo

  lo = firstIdx
  hi = blocks.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (blocks[mid]!.startLine <= endLine) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  const lastIdx = Math.max(firstIdx, lo - 1)

  return { firstBlockIdx: firstIdx, lastBlockIdx: lastIdx }
}

/**
 * Precomputes prefix maxima of `endLine` for a startLine-sorted annotation array
 * so binary search remains exact in O(log K) even when spanning/nested items cause
 * individual `endLine` values to be non-monotonic.
 */
export function buildPrefixMaxEndLines<T>(
  items: readonly T[],
  getEndLine: (item: T) => number
): number[] {
  const prefixMax = new Array<number>(items.length)
  let runningMax = Number.NEGATIVE_INFINITY
  for (let i = 0; i < items.length; i += 1) {
    const endLine = getEndLine(items[i]!)
    if (endLine > runningMax) {
      runningMax = endLine
    }
    prefixMax[i] = runningMax
  }
  return prefixMax
}

/**
 * Slices a line-sorted annotation array to the half-open index range [startIdx, endIdx)
 * overlapping [minLine, maxLine] in O(log K) time.
 * When `prefixMaxEndLines` is supplied (via `buildPrefixMaxEndLines`), handles non-monotonic
 * `endLine` values from multi-line or nested annotations without dropping spanning items;
 * callers should skip any intermediate items in [startIdx, endIdx) with `endLine < minLine`.
 */
export function sliceSortedLineRange<T>(
  items: readonly T[],
  minLine: number,
  maxLine: number,
  getStartLine: (item: T) => number,
  getEndLine: (item: T) => number,
  prefixMaxEndLines?: readonly number[]
): { startIdx: number; endIdx: number } {
  if (items.length === 0 || maxLine < minLine) {
    return { startIdx: 0, endIdx: 0 }
  }

  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (getStartLine(items[mid]!) <= maxLine) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  const endIdx = lo

  const hasPrefixMax = prefixMaxEndLines !== undefined && prefixMaxEndLines.length === items.length
  lo = 0
  hi = endIdx
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const upperBound = hasPrefixMax ? prefixMaxEndLines[mid]! : getEndLine(items[mid]!)
    if (upperBound < minLine) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return { startIdx: lo, endIdx }
}

/**
 * Collects mounted blocks currently overlapping [visibleTop, visibleBottom] in one DOM pass
 * and computes the inclusive source-line window [minLine, maxLine] they cover.
 */
export function collectVisibleBlockLineWindow(
  blockElements: ReadonlyMap<number, HTMLElement>,
  blocks: readonly TopLevelBlockRange[],
  visibleTop: number,
  visibleBottom: number
): VisibleBlockLineWindow | null {
  if (blockElements.size === 0 || blocks.length === 0) return null
  const visibleBlockRects = new Map<number, DOMRect>()
  let minLine = Number.POSITIVE_INFINITY
  let maxLine = Number.NEGATIVE_INFINITY

  for (const [blockIdx, blockEl] of blockElements) {
    const rect = blockEl.getBoundingClientRect()
    if (rect.bottom < visibleTop || rect.top > visibleBottom) continue
    visibleBlockRects.set(blockIdx, rect)
    const block = blocks[blockIdx]
    if (block) {
      if (block.startLine < minLine) minLine = block.startLine
      if (block.endLine > maxLine) maxLine = block.endLine
    }
  }

  if (visibleBlockRects.size === 0 || !Number.isFinite(minLine)) {
    return null
  }

  return { minLine, maxLine, visibleBlockRects }
}

/**
 * Collects mounted top-level editor block elements across both direct
 * `.mu-container` children and virtualized `.mu-virtual-segment` containers.
 */
export function collectMountedBlockElements(muContainer: Element): Map<number, HTMLElement> {
  const blockElements = new Map<number, HTMLElement>()
  let sequentialIndex = 0

  for (const child of Array.from(muContainer.children)) {
    if (!(child instanceof HTMLElement)) continue
    if (child.classList.contains('mu-virtual-segment')) {
      for (const segChild of Array.from(child.children)) {
        if (!(segChild instanceof HTMLElement)) continue
        const rawIdx = segChild.dataset.virtualBlockIndex
        const parsed = rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : Number.NaN
        const idx = Number.isInteger(parsed) ? parsed : sequentialIndex
        blockElements.set(idx, segChild)
        sequentialIndex = Math.max(sequentialIndex + 1, idx + 1)
      }
      continue
    }
    if (child.classList.contains('mu-virtual-render-placeholder')) continue
    const rawIdx = child.dataset.virtualBlockIndex
    const parsed = rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : Number.NaN
    const idx = Number.isInteger(parsed) ? parsed : sequentialIndex
    blockElements.set(idx, child)
    sequentialIndex = Math.max(sequentialIndex + 1, idx + 1)
  }

  return blockElements
}

export function computeVisibleGutterMarkers(options: {
  hunks: readonly GitGutterHunk[]
  blocks: readonly TopLevelBlockRange[]
  rectByBlockIndex: ReadonlyMap<number, DOMRect>
  wrapperRect: Pick<DOMRect, 'left' | 'top'>
  scrollRect: Pick<DOMRect, 'top' | 'bottom'>
}): GutterMarkerGeometry[] {
  const { hunks, blocks, rectByBlockIndex, wrapperRect, scrollRect } = options
  if (hunks.length === 0 || blocks.length === 0 || rectByBlockIndex.size === 0) {
    return []
  }

  let minLine = Number.POSITIVE_INFINITY
  let maxLine = Number.NEGATIVE_INFINITY
  for (const blockIdx of rectByBlockIndex.keys()) {
    const block = blocks[blockIdx]
    if (!block) continue
    if (block.startLine < minLine) minLine = block.startLine
    if (block.endLine > maxLine) maxLine = block.endLine
  }
  if (!Number.isFinite(minLine)) {
    return []
  }

  const { startIdx, endIdx } = sliceSortedLineRange(
    hunks,
    minLine,
    maxLine,
    (h) => (h.type === 'del' ? h.anchorLine : h.newStartLine),
    (h) => (h.type === 'del' ? h.anchorLine : h.newEndLine)
  )

  const nextMarkers: GutterMarkerGeometry[] = []
  const minTop = scrollRect.top - wrapperRect.top
  const maxBottom = scrollRect.bottom - wrapperRect.top

  for (let hIdx = startIdx; hIdx < endIdx; hIdx += 1) {
    const hunk = hunks[hIdx]!
    const targetStart = hunk.type === 'del' ? hunk.anchorLine : hunk.newStartLine
    const targetEnd = hunk.type === 'del' ? hunk.anchorLine : hunk.newEndLine
    const blockSpan = resolveBlockRange(blocks, targetStart, targetEnd)
    if (!blockSpan) continue

    let firstRect: DOMRect | undefined
    let lastRect: DOMRect | undefined
    for (let idx = blockSpan.firstBlockIdx; idx <= blockSpan.lastBlockIdx; idx += 1) {
      const rect = rectByBlockIndex.get(idx)
      if (!rect) continue
      if (!firstRect) firstRect = rect
      lastRect = rect
    }

    if (!firstRect || !lastRect) continue

    const leftPx = firstRect.left - wrapperRect.left
    if (hunk.type === 'del') {
      const rawY =
        (hunk.delEdge === 'top' ? firstRect.top : lastRect.bottom) - wrapperRect.top
      if (rawY < minTop || rawY > maxBottom) continue
      nextMarkers.push({
        hunk,
        leftPx,
        topPx: rawY,
        heightPx: 14
      })
      continue
    }

    const rawTop = firstRect.top - wrapperRect.top + 2
    const rawBottom = lastRect.bottom - wrapperRect.top - 2
    const clampedTop = Math.max(minTop, rawTop)
    const clampedBottom = Math.min(maxBottom, rawBottom)
    const heightPx = Math.max(6, clampedBottom - clampedTop)
    if (clampedBottom <= minTop || clampedTop >= maxBottom) continue

    nextMarkers.push({
      hunk,
      leftPx,
      topPx: clampedTop,
      heightPx
    })
  }

  return nextMarkers
}
