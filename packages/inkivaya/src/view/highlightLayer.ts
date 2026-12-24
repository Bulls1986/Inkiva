import { type SearchHit } from '../core/search/bufferSearch'
import { type DocPosition, type DocSelectionRange } from '../core/selection/selectionMapper'
import { assertPluginHighlightName, PLUGIN_HIGHLIGHT_PREFIX } from '../plugins/extensionRegistry'
import { type HighlightDecorationProvider } from '../plugins/types'
import { type DomElementLike, type DomTextLike } from './domPool'

export { PLUGIN_HIGHLIGHT_PREFIX, assertPluginHighlightName }

export type InkivayaHighlightName =
  | 'inkivaya-selection'
  | 'inkivaya-search-match'
  | 'inkivaya-search-active'
  | 'inkivaya-ime-preedit'
  | 'inkivaya-ime-preedit-active'

export const ALL_HIGHLIGHT_NAMES: readonly InkivayaHighlightName[] = [
  'inkivaya-selection',
  'inkivaya-search-match',
  'inkivaya-search-active',
  'inkivaya-ime-preedit',
  'inkivaya-ime-preedit-active'
]

export interface PreeditFormatRange {
  readonly startUtf16: number
  readonly endUtf16: number
  readonly active?: boolean
}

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

export interface SearchHitsSyncOptions {
  /**
   * Exclusive end index of the optional priority-range monotonic segment:
   * segment 0 is `[0, prioritySegmentEnd)` and segment 1 is
   * `[prioritySegmentEnd, hits.length)`. Pass `0` for a single monotonic array.
   * When omitted, invalid, or when non-monotonic/null spans are detected,
   * `syncSearchHits` falls back to linear scanning for correctness.
   */
  readonly prioritySegmentEnd?: number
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
    resolveBlockSpan?: (hit: SearchHit) => SearchHitBlockSpan | null,
    options?: SearchHitsSyncOptions
  ): number
  syncImePreedit(
    blockIndex: number,
    startUtf16: number,
    endUtf16: number,
    mountedBlocks: ReadonlyMap<number, MountedBlockView>,
    formats?: readonly PreeditFormatRange[]
  ): number
  syncPluginDecorations(
    providers: readonly HighlightDecorationProvider[],
    firstBlock: number,
    lastBlock: number,
    mountedBlocks: ReadonlyMap<number, MountedBlockView>,
    readBlockText: (blockIndex: number) => string
  ): number
  clearPluginHighlight(name: string): void
  getActivePluginHighlightNames(): readonly string[]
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
  const activePluginNames = new Set<string>()

  const clear = (name?: InkivayaHighlightName): void => {
    if (!activeDriver) {
      if (!name) activePluginNames.clear()
      return
    }
    if (name) {
      activeDriver.registry.delete(name)
      return
    }
    for (let i = 0; i < ALL_HIGHLIGHT_NAMES.length; i++) {
      activeDriver.registry.delete(ALL_HIGHLIGHT_NAMES[i])
    }
    for (const pluginName of activePluginNames) {
      activeDriver.registry.delete(pluginName)
    }
    activePluginNames.clear()
  }

  const clearPluginHighlight = (name: string): void => {
    assertPluginHighlightName(name)
    activePluginNames.delete(name)
    if (!activeDriver) return
    activeDriver.registry.delete(name)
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

    syncSearchHits(hits, activeHitIndex, mountedBlocks, resolveBlockSpan, options): number {
      if (!activeDriver) return 0
      if (hits.length === 0 || mountedBlocks.size === 0) {
        activeDriver.registry.delete('inkivaya-search-match')
        activeDriver.registry.delete('inkivaya-search-active')
        return 0
      }

      const matchRanges: StaticRangeLike[] = []
      const activeRanges: StaticRangeLike[] = []

      const pushHit = (hitIndex: number, span: SearchHitBlockSpan): void => {
        const view = mountedBlocks.get(span.blockIndex)
        if (!view) return
        const sr = resolveStaticRange(activeDriver, view, span.utf16Start, span.utf16End)
        if (!sr) return
        if (hitIndex === activeHitIndex) {
          activeRanges.push(sr)
        } else {
          matchRanges.push(sr)
        }
      }

      const runLinearFallback = (): void => {
        matchRanges.length = 0
        activeRanges.length = 0
        for (let i = 0; i < hits.length; i++) {
          const hit = hits[i]
          const span = resolveBlockSpan
            ? resolveBlockSpan(hit)
            : { blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }
          if (!span) continue
          pushHit(i, span)
        }
      }

      let usedBinary = false
      if (options !== undefined) {
        const segEnd = options.prioritySegmentEnd ?? 0
        if (Number.isInteger(segEnd) && segEnd >= 0 && segEnd <= hits.length) {
          let firstBlock = Infinity
          let lastBlock = -Infinity
          for (const blockIndex of mountedBlocks.keys()) {
            if (blockIndex < firstBlock) firstBlock = blockIndex
            if (blockIndex > lastBlock) lastBlock = blockIndex
          }

          const resolveAt = (index: number): SearchHitBlockSpan | null => {
            const hit = hits[index]
            return resolveBlockSpan
              ? resolveBlockSpan(hit)
              : { blockIndex: hit.blockIndex, utf16Start: hit.utf16Start, utf16End: hit.utf16End }
          }

          const scanSegment = (start: number, end: number): boolean => {
            if (start >= end) return true
            const startSpan = resolveAt(start)
            const endSpan = start === end - 1 ? startSpan : resolveAt(end - 1)
            if (!startSpan || !endSpan) return false
            if (startSpan.blockIndex > endSpan.blockIndex) return false
            if (endSpan.blockIndex < firstBlock || startSpan.blockIndex > lastBlock) return true

            let lo = start
            let hi = end
            let loBlk = startSpan.blockIndex
            let hiBlk = endSpan.blockIndex
            let cachedIdx = -1
            let cachedSpan: SearchHitBlockSpan | null = null

            while (lo < hi) {
              const mid = (lo + hi) >>> 1
              const midSpan = mid === start ? startSpan : mid === end - 1 ? endSpan : resolveAt(mid)
              if (!midSpan) return false
              const midBlk = midSpan.blockIndex
              if (midBlk < loBlk || midBlk > hiBlk) return false
              if (midBlk < firstBlock) {
                lo = mid + 1
                loBlk = midBlk
              } else {
                hi = mid
                hiBlk = midBlk
                cachedIdx = mid
                cachedSpan = midSpan
              }
            }

            let prevBlk = -Infinity
            for (let i = lo; i < end; i++) {
              const span = i === cachedIdx && cachedSpan ? cachedSpan : resolveAt(i)
              if (!span) return false
              if (span.blockIndex < prevBlk) return false
              prevBlk = span.blockIndex
              if (span.blockIndex > lastBlock) break
              pushHit(i, span)
            }
            return true
          }

          usedBinary =
            segEnd === 0 || segEnd === hits.length
              ? scanSegment(0, hits.length)
              : scanSegment(0, segEnd) && scanSegment(segEnd, hits.length)
        }
      }

      if (!usedBinary) {
        runLinearFallback()
      }

      setHighlightOrDelete(activeDriver, 'inkivaya-search-match', matchRanges)
      setHighlightOrDelete(activeDriver, 'inkivaya-search-active', activeRanges)
      return matchRanges.length + activeRanges.length
    },

    syncImePreedit(blockIndex, startUtf16, endUtf16, mountedBlocks, formats): number {
      if (!activeDriver) return 0
      const view = mountedBlocks.get(blockIndex)
      if (!view) {
        activeDriver.registry.delete('inkivaya-ime-preedit')
        activeDriver.registry.delete('inkivaya-ime-preedit-active')
        return 0
      }
      if (formats && formats.length > 0) {
        const baseRanges: StaticRangeLike[] = []
        const activeRanges: StaticRangeLike[] = []
        for (let i = 0; i < formats.length; i++) {
          const fmt = formats[i]
          if (fmt.endUtf16 <= fmt.startUtf16) continue
          const sr = resolveStaticRange(activeDriver, view, fmt.startUtf16, fmt.endUtf16)
          if (!sr) continue
          if (fmt.active) {
            activeRanges.push(sr)
          } else {
            baseRanges.push(sr)
          }
        }
        if (baseRanges.length > 0 || activeRanges.length > 0) {
          setHighlightOrDelete(activeDriver, 'inkivaya-ime-preedit', baseRanges)
          setHighlightOrDelete(activeDriver, 'inkivaya-ime-preedit-active', activeRanges)
          return baseRanges.length + activeRanges.length
        }
      }
      activeDriver.registry.delete('inkivaya-ime-preedit-active')
      if (endUtf16 <= startUtf16) {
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

    syncPluginDecorations(providers, firstBlock, lastBlock, mountedBlocks, readBlockText): number {
      const nextNames = new Set<string>()
      for (let i = 0; i < providers.length; i++) {
        assertPluginHighlightName(providers[i].highlightName)
        nextNames.add(providers[i].highlightName)
      }

      // Delete any plugin slot whose provider was removed
      for (const prevName of Array.from(activePluginNames)) {
        if (!nextNames.has(prevName)) {
          activeDriver?.registry.delete(prevName)
          activePluginNames.delete(prevName)
        }
      }

      if (!activeDriver) return 0
      if (mountedBlocks.size === 0 || providers.length === 0) {
        for (const prevName of activePluginNames) {
          activeDriver.registry.delete(prevName)
        }
        activePluginNames.clear()
        return 0
      }

      let totalProjected = 0
      for (let i = 0; i < providers.length; i++) {
        const provider = providers[i]
        const name = provider.highlightName
        const collected = provider.collectForWindow(firstBlock, lastBlock, readBlockText)
        const ranges: StaticRangeLike[] = []
        for (let j = 0; j < collected.length; j++) {
          const item = collected[j]
          const view = mountedBlocks.get(item.blockIndex)
          if (!view) continue
          const sr = resolveStaticRange(activeDriver, view, item.utf16Start, item.utf16End)
          if (sr) ranges.push(sr)
        }
        if (ranges.length === 0) {
          activeDriver.registry.delete(name)
          activePluginNames.delete(name)
        } else {
          activeDriver.registry.set(name, activeDriver.createHighlight(ranges))
          activePluginNames.add(name)
          totalProjected += ranges.length
        }
      }
      return totalProjected
    },

    clearPluginHighlight,

    getActivePluginHighlightNames(): readonly string[] {
      return Array.from(activePluginNames)
    },

    clear,

    clearAll(): void {
      clear()
    }
  }
}
