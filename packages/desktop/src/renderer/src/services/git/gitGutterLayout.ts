import type { GitGutterHunk } from './gitGutterDiff'
import type { TopLevelBlockRange } from '@/util/lineNavigation'

export interface GutterMarkerGeometry {
  hunk: GitGutterHunk
  leftPx: number
  topPx: number
  heightPx: number
}

export function resolveBlockRange(
  blocks: readonly TopLevelBlockRange[],
  startLine: number,
  endLine: number
): { firstBlockIdx: number; lastBlockIdx: number } | null {
  if (blocks.length === 0) return null
  let firstIdx = -1
  let lastIdx = -1

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!
    if (firstIdx === -1 && block.endLine >= startLine) {
      firstIdx = i
    }
    if (block.startLine <= endLine) {
      lastIdx = i
    }
  }

  if (firstIdx === -1) {
    firstIdx = blocks.length - 1
    lastIdx = blocks.length - 1
  } else if (lastIdx < firstIdx) {
    lastIdx = firstIdx
  }

  return { firstBlockIdx: firstIdx, lastBlockIdx: lastIdx }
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
  const nextMarkers: GutterMarkerGeometry[] = []
  const minTop = scrollRect.top - wrapperRect.top
  const maxBottom = scrollRect.bottom - wrapperRect.top

  for (const hunk of hunks) {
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
