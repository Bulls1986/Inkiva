import { type SearchHit } from '../core/search/bufferSearch'
import { type DocPosition, type DocSelectionRange } from '../core/selection/selectionMapper'
import { type DomElementLike, type DomTextLike } from './domPool'

export type InkivayaHighlightName =
  | 'inkivaya-selection'
  | 'inkivaya-search-match'
  | 'inkivaya-search-active'
  | 'inkivaya-ime-preedit'

export const ALL_HIGHLIGHT_NAMES: readonly InkivayaHighlightName[] = [
  'inkivaya-selection',
  'inkivaya-search-match',
  'inkivaya-search-active',
  'inkivaya-ime-preedit'
]

export interface StaticRangeInitLike {
  readonly startContainer: unknown
  readonly startOffset: number
  readonly endContainer: unknown
  readonly endOffset: number
}

export type StaticRangeLike = StaticRangeInitLike

export type HighlightLike = object

export interface HighlightRegistryLike {
  set(name: string, highlight: HighlightLike): void
  delete(name: string): void
  clear?(): void
}

export interface VirtualHighlightDriver {
  readonly registry: HighlightRegistryLike
  createHighlight(ranges: readonly StaticRangeLike[]): HighlightLike
  createStaticRange(init: StaticRangeInitLike): StaticRangeLike
}

export interface MountedBlockView {
  readonly blockIndex: number
  readonly rootEl: DomElementLike
  readonly textNode?: DomTextLike | null
  readonly getText?: () => string
  readonly logicalToDom?: (
    utf16Offset: number,
    affinity?: 'leading' | 'trailing'
  ) => { node: unknown; offset: number } | null
}

export interface SearchHitBlockSpan {
  readonly blockIndex: number
  readonly utf16Start: number
  readonly utf16End: number
}

export interface VirtualHighlightLayer {
  readonly supported: boolean
  syncSelection(
    range: DocSelectionRange | null,
    mountedBlocks: ReadonlyMap<number, MountedBlockView>
  ): number
  syncSearchHits(
    hits: readonly SearchHit[],
    activeHitIndex: number,
    mountedBlocks: ReadonlyMap<number, MountedBlockView>,
    resolveBlockSpan?: (hit: SearchHit) => SearchHitBlockSpan | null
  ): number
  syncImePreedit(
    blockIndex: number,
    startUtf16: number,
    endUtf16: number,
    mountedBlocks: ReadonlyMap<number, MountedBlockView>
  ): number
  clear(name?: InkivayaHighlightName): void
  clearAll(): void
}

interface HighlightGlobalLike {
  CSS?: {
    highlights?: HighlightRegistryLike
  }
  Highlight?: new (...ranges: StaticRangeLike[]) => HighlightLike
  StaticRange?: new (init: StaticRangeInitLike) => StaticRangeLike
}

/**
 * Safely feature-detects Chromium/standard `CSS.highlights`, `Highlight`, and `StaticRange`.
 * Returns `null` in Node or older environments so callers degrade gracefully.
 */
export function createDefaultHighlightDriver(): VirtualHighlightDriver | null {
  const g = globalThis as unknown as HighlightGlobalLike
  const registry = g.CSS?.highlights
  const HighlightCtor = g.Highlight
  const StaticRangeCtor = g.StaticRange
  if (!registry || typeof registry.set !== 'function' || typeof registry.delete !== 'function') {
    return null
  }
  if (typeof HighlightCtor !== 'function' || typeof StaticRangeCtor !== 'function') {
    return null
  }
  return {
    registry,
    createHighlight(ranges) {
      return new HighlightCtor(...ranges)
    },
    createStaticRange(init) {
      return new StaticRangeCtor(init)
    }
  }
}

function compareDocPos(a: DocPosition, b: DocPosition): number {
  if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex
  return a.utf16Offset - b.utf16Offset
}

function getBlockTextLength(view: MountedBlockView): number {
  if (view.getText) return view.getText().length
  if (view.textNode) return view.textNode.length
  return view.rootEl.textContent?.length ?? 0
}

function resolveStaticRange(
  driver: VirtualHighlightDriver,
  view: MountedBlockView,
  startOffset: number,
  endOffset: number
): StaticRangeLike | null {
  const len = getBlockTextLength(view)
  const clampedStart = Math.max(0, Math.min(startOffset, len))
  const clampedEnd = Math.max(clampedStart, Math.min(endOffset, len))
  if (clampedEnd <= clampedStart) return null

  let startContainer: unknown = null
  let startDomOffset = clampedStart
  let endContainer: unknown = null
  let endDomOffset = clampedEnd

  if (view.logicalToDom) {
    const s = view.logicalToDom(clampedStart, 'trailing')
    const e = view.logicalToDom(clampedEnd, 'leading')
    if (s && e) {
      startContainer = s.node
      startDomOffset = s.offset
      endContainer = e.node
      endDomOffset = e.offset
    }
  }

  if (!startContainer || !endContainer) {
    const candidate = view.textNode ?? view.rootEl.firstChild ?? view.rootEl
    startContainer = candidate
    endContainer = candidate
  }

  if (startContainer === endContainer && endDomOffset <= startDomOffset) {
    return null
  }

  try {
    return driver.createStaticRange({
      startContainer,
      startOffset: startDomOffset,
      endContainer,
      endOffset: endDomOffset
    })
  } catch {
    // Detached or invalid DOM boundary during transient mount/unmount: skip safely
    return null
  }
}

function setHighlightOrDelete(
  driver: VirtualHighlightDriver,
  name: InkivayaHighlightName,
  ranges: StaticRangeLike[]
): void {
  if (ranges.length === 0) {
    driver.registry.delete(name)
  } else {
    driver.registry.set(name, driver.createHighlight(ranges))
  }
}

/**
 * Projects cross-window logical selections, search hits, and IME preedit spans
 * onto the browser's native `CSS.highlights` registry using only currently mounted
 * viewport blocks. Zero `<mark>` or `<span>` wrappers are ever inserted into text DOM.
 */
export function createVirtualHighlightLayer(
  driver: VirtualHighlightDriver | null | undefined = createDefaultHighlightDriver()
): VirtualHighlightLayer {
  const activeDriver = driver ?? null

  const clear = (name?: InkivayaHighlightName): void => {
    if (!activeDriver) return
    if (name) {
      activeDriver.registry.delete(name)
      return
    }
    for (let i = 0; i < ALL_HIGHLIGHT_NAMES.length; i++) {
      activeDriver.registry.delete(ALL_HIGHLIGHT_NAMES[i])
    }
  }

  return {
    get supported(): boolean {
      return activeDriver !== null
    },

    syncSelection(range, mountedBlocks): number {
      if (!activeDriver) return 0
      if (!range || range.isCollapsed) {
        activeDriver.registry.delete('inkivaya-selection')
        return 0
      }

      const forward = compareDocPos(range.anchor, range.focus) <= 0
      const start = forward ? range.anchor : range.focus
      const end = forward ? range.focus : range.anchor
      if (start.blockIndex === end.blockIndex && start.utf16Offset === end.utf16Offset) {
        activeDriver.registry.delete('inkivaya-selection')
        return 0
      }

      const ranges: StaticRangeLike[] = []
      for (const [blockIndex, view] of mountedBlocks) {
        if (blockIndex < start.blockIndex || blockIndex > end.blockIndex) continue
        const blockLen = getBlockTextLength(view)
        const s = blockIndex === start.blockIndex ? start.utf16Offset : 0
        const e = blockIndex === end.blockIndex ? end.utf16Offset : blockLen
        const sr = resolveStaticRange(activeDriver, view, s, e)
        if (sr) ranges.push(sr)
      }

      setHighlightOrDelete(activeDriver, 'inkivaya-selection', ranges)
      return ranges.length
    },

    syncSearchHits(hits, activeHitIndex, mountedBlocks, resolveBlockSpan): number {
      if (!activeDriver) return 0
      if (hits.length === 0 || mountedBlocks.size === 0) {
        activeDriver.registry.delete('inkivaya-search-match')
        activeDriver.registry.delete('inkivaya-search-active')
        return 0
      }

      const matchRanges: StaticRangeLike[] = []
      const activeRanges: StaticRangeLike[] = []

      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i]
        const span = resolveBlockSpan
          ? resolveBlockSpan(hit)
          : { blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }
        if (!span) continue
        const view = mountedBlocks.get(span.blockIndex)
        if (!view) continue
        const sr = resolveStaticRange(activeDriver, view, span.utf16Start, span.utf16End)
        if (!sr) continue
        if (i === activeHitIndex) {
          activeRanges.push(sr)
        } else {
          matchRanges.push(sr)
        }
      }

      setHighlightOrDelete(activeDriver, 'inkivaya-search-match', matchRanges)
      setHighlightOrDelete(activeDriver, 'inkivaya-search-active', activeRanges)
      return matchRanges.length + activeRanges.length
    },

    syncImePreedit(blockIndex, startUtf16, endUtf16, mountedBlocks): number {
      if (!activeDriver) return 0
      const view = mountedBlocks.get(blockIndex)
      if (!view || endUtf16 <= startUtf16) {
        activeDriver.registry.delete('inkivaya-ime-preedit')
        return 0
      }
      const sr = resolveStaticRange(activeDriver, view, startUtf16, endUtf16)
      if (!sr) {
        activeDriver.registry.delete('inkivaya-ime-preedit')
        return 0
      }
      activeDriver.registry.set('inkivaya-ime-preedit', activeDriver.createHighlight([sr]))
      return 1
    },

    clear,

    clearAll(): void {
      clear()
    }
  }
}
