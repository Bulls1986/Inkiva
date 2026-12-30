import { PieceBTree } from '../core/buffer/pieceTree'
import { sharedTextDecoder, sharedTextEncoder } from '../core/buffer/utf8'
import {
  TransactionHistory,
  type TransactionOrigin,
  type UndoMetadata
} from '../core/history/transaction'
import { BlockFlag, BlockKind, type BlockIndexTree } from '../core/index/blockTree'
import {
  OutlineIndex,
  type ActiveOutlineHeading
} from '../core/index/outlineIndex'
import {
  DEFAULT_INITIAL_SCAN_BYTES,
  LazyBlockScanner,
  type RescanStats
} from '../core/parser/blockScanner'
import {
  createFlatTokenBuffer,
  FlatTokenSlabPool,
  TOKEN_STRIDE,
  TokenFlag,
  TokenKind,
  type FlatTokenBuffer,
  unpackTokenFlags,
  unpackTokenKind,
  updateActiveRevealFlags
} from '../core/parser/flatTokens'
import { scanInlineTokens, type InlineScanOptions } from '../core/parser/inlineScanner'
import {
  clampOffsetOutsideEmptyAnchors,
  findPureEmptyAnchorsInLine,
  parsePureEmptyAnchorAt,
  parsePureEmptyAnchorBlock,
  rawOffsetToVisibleColumn,
  visibleColumnToRawOffset
} from '../core/parser/emptyAnchor'
import {
  DEFAULT_AUTO_REPLACE_PRESETS,
  compileAutoReplaceConfig,
  matchAutoReplaceBeforeSpace,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  type AutoReplacePresetId,
  type AutoReplaceRule,
  type CompiledAutoReplaceConfig
} from '../core/input/autoReplace'
import { createPastePreprocessor, type PasteResult } from '../core/paste/pastePreprocessor'
import { ContiguousBufferSearch, type SearchHit } from '../core/search/bufferSearch'
import {
  createSelectionMapper,
  isHighSurrogate,
  isLowSurrogate,
  snapToCharBoundary,
  type DocPosition,
  type DocSelectionRange,
  type MountedSegment,
  type SelectionMapper
} from '../core/selection/selectionMapper'
import { captureSnapshot } from '../core/snapshot/handoff'
import {
  createViewportDomPool,
  type DomBlockSlot,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike,
  type PoolableBlockKind,
  type ViewportDomPool
} from './domPool'
import {
  createVirtualHighlightLayer,
  type MountedBlockView,
  type PreeditFormatRange,
  type SearchHitBlockSpan,
  type VirtualHighlightDriver,
  type VirtualHighlightLayer
} from './highlightLayer'
import { ExtensionRegistry } from '../plugins/extensionRegistry'
import {
  type BlockExtensionHook,
  type CommandContext,
  type EditorCommandSpec,
  type ExtensionDisposer,
  type ExtensionRegistryStats,
  type HighlightDecorationProvider,
  type InkivayaExtensionHost,
  type KeymapBindingSpec,
  type NodeViewInstance,
  type NodeViewProvider
} from '../plugins/types'
import {
  formatTableLines,
  locateTableCellAtOffset,
  normalizeRowCells,
  parseTableCellRanges,
  parseTableCells,
  parseTableDelimiterAlignments,
  type TableCellPosition,
  type TableColumnAlign,
  type TableInfo
} from './tableOps'
import {
  ImeBridge,
  type BoundsRectLike,
  type DomEventTargetLike,
  type EditContextLike,
  type ImeMode,
  type TextFormatLike
} from './imeBridge'
import { patchPlainTextInPlace } from './patchRenderer'

export interface IDocumentSurface {
  revealBlock: (index: number, options?: { viewportOffset?: number }) => boolean
  getBlockOffset: (index: number) => number | null
  isWindowed: () => boolean
  prepareForNavigation: () => void
}

export interface TocEntry {
  readonly content: string
  readonly lvl: number
  readonly slug: string
  readonly blockIndex: number
}

export interface ColdTabHandle {
  readonly tabId: string
  readonly kernel: 'inkivaya'
  readonly estimatedBytes: number
  dispose(): void
}

export interface ContentChangeEvent {
  readonly docVersion: number
  readonly dirtyByteRange?: [number, number]
}

export interface SelectionChangeEvent {
  readonly utf16Start: number
  readonly utf16End: number
  readonly line: number
  readonly column: number
}

export interface TailSchedulerDriver {
  schedule(callback: (budgetMs: number) => void): unknown
  cancel(handle: unknown): void
}

export interface InkivayaEditorOptions {
  readonly tailScheduler?: TailSchedulerDriver
  readonly autoCheck?: boolean
  readonly wrapCodeBlocks?: boolean
  readonly codeBlockLineNumbers?: boolean
  readonly autoPairBracket?: boolean
  readonly autoPairQuote?: boolean
  readonly autoPairMarkdownSyntax?: boolean
  readonly strictDoubleTildeStrikethrough?: boolean
  readonly autoReplaceEnabled?: boolean
  readonly autoReplaceEnabledPresets?: readonly AutoReplacePresetId[]
  readonly customAutoReplaceRules?: readonly AutoReplaceRule[]
  readonly readOnly?: boolean
}

export interface EditorViewOptions {
  readonly viewportHeight?: number
  readonly overscanBlocks?: number
  readonly factory?: DomFactoryLike
  readonly imeMode?: 'edit-context' | 'plaintext-only'
  readonly highlightDriver?: VirtualHighlightDriver | null
}

export interface EditorKeyDownEventLike {
  readonly key: string
  readonly code?: string
  readonly keyCode?: number
  readonly isComposing?: boolean
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly shiftKey?: boolean
  readonly altKey?: boolean
}

export interface EditorPasteInput {
  readonly plainText: string
  readonly html?: string
}

export interface EditorTextEditOptions {
  readonly timestampMs?: number
  readonly isolate?: boolean
  readonly coalesceWindowMs?: number
  readonly origin?: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
}

export interface SearchHandle {
  readonly total: number
  jumpTo: (index: number) => boolean
  clear: () => void
}

export interface CapturedSnapshotHandle {
  readonly docVersion: number
  toUtf8Chunks: () => IterableIterator<Uint8Array>
  toMarkdownString: () => string
  release: () => void
}

interface IdleDeadlineLike {
  timeRemaining(): number
}

interface IdleGlobalLike {
  requestIdleCallback?: (cb: (deadline: IdleDeadlineLike) => void, opts?: { timeout: number }) => number
  cancelIdleCallback?: (handle: number) => void
  setTimeout: (cb: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export const DEFAULT_TAIL_SLICE_BUDGET_MS = 4
export const DEFAULT_TAIL_SLICE_MAX_BYTES = 128 * 1024
const STRICT_DOUBLE_TILDE_SCAN_OPTIONS: InlineScanOptions = {
  strictDoubleTildeStrikethrough: true
}

function createDefaultTailSchedulerDriver(): TailSchedulerDriver {
  const g = globalThis as unknown as IdleGlobalLike
  if (typeof g.requestIdleCallback === 'function' && typeof g.cancelIdleCallback === 'function') {
    const requestIdle = g.requestIdleCallback.bind(g)
    const cancelIdle = g.cancelIdleCallback.bind(g)
    return {
      schedule(callback) {
        return requestIdle(
          (deadline) => {
            const remaining = Math.min(
              DEFAULT_TAIL_SLICE_BUDGET_MS,
              Math.max(0.5, deadline.timeRemaining())
            )
            callback(remaining)
          },
          { timeout: 50 }
        )
      },
      cancel(handle) {
        cancelIdle(handle as number)
      }
    }
  }
  return {
    schedule(callback) {
      return g.setTimeout(() => callback(DEFAULT_TAIL_SLICE_BUDGET_MS), 0)
    },
    cancel(handle) {
      g.clearTimeout(handle)
    }
  }
}

/**
 * Cancelable background tail-scan scheduler (`<= 4 ms` and `128 KB` per slice).
 * Ensures initial cold-open stops at 48 KB sync scan and completes the tail index
 * without blocking input frames.
 */
export class IdleTailScheduler {
  private readonly _driver: TailSchedulerDriver
  private _handle: unknown = null
  private _active = false

  constructor(driver: TailSchedulerDriver = createDefaultTailSchedulerDriver()) {
    this._driver = driver
  }

  get isScheduled(): boolean {
    return this._active
  }

  schedule(step: (budgetMs: number, maxBytes: number) => boolean): void {
    this.cancel()
    this._active = true
    const runNext = (): void => {
      this._handle = this._driver.schedule((budgetMs) => {
        if (!this._active) return
        this._handle = null
        const clampedBudget = Math.min(DEFAULT_TAIL_SLICE_BUDGET_MS, Math.max(0.5, budgetMs))
        const hasMore = step(clampedBudget, DEFAULT_TAIL_SLICE_MAX_BYTES)
        if (hasMore && this._active) {
          runNext()
        } else {
          this._active = false
        }
      })
    }
    runNext()
  }

  cancel(): void {
    this._active = false
    if (this._handle !== null) {
      const handle = this._handle
      this._handle = null
      this._driver.cancel(handle)
    }
  }
}

interface PreeditState {
  blockIndex: number
  startUtf16: number
  endUtf16: number
  text: string
}

interface ActiveEditContextComposition {
  startByte: number
  originalBytes: Uint8Array
  currentInsertedBytes: Uint8Array
  selectionBefore: DocSelectionRange
  isStructural: boolean
}

interface DomClipboardEventLike {
  readonly clipboardData?: { getData(format: string): string } | null
  preventDefault?(): void
}

function isDomEventTarget(el: unknown): el is DomEventTargetLike {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof (el as Partial<DomEventTargetLike>).addEventListener === 'function' &&
    typeof (el as Partial<DomEventTargetLike>).removeEventListener === 'function'
  )
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function bytesContainNewline(buf: Uint8Array): boolean {
  for (let i = 0; i < buf.byteLength; i++) {
    if (buf[i] === 0x0a || buf[i] === 0x0d) return true
  }
  return false
}

interface CollapsedRange {
  readonly start: number
  readonly end: number
}

function normalizeCollapsedRanges(
  ranges: ReadonlyArray<{ start: number; end: number }>
): readonly CollapsedRange[] {
  if (ranges.length === 0) return []
  const valid: CollapsedRange[] = []
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue
    const start = Math.max(0, Math.floor(r.start))
    const end = Math.max(0, Math.floor(r.end))
    if (end > start) valid.push({ start, end })
  }
  if (valid.length <= 1) return valid
  valid.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end))
  const merged: CollapsedRange[] = [valid[0]]
  for (let i = 1; i < valid.length; i++) {
    const cur = merged[merged.length - 1]
    const next = valid[i]
    if (next.start <= cur.end) {
      if (next.end > cur.end) {
        merged[merged.length - 1] = { start: cur.start, end: next.end }
      }
    } else {
      merged.push(next)
    }
  }
  return merged
}

function areCollapsedRangesEqual(
  a: readonly CollapsedRange[],
  b: readonly CollapsedRange[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].start !== b[i].start || a[i].end !== b[i].end) return false
  }
  return true
}

function isIndexInCollapsedRanges(
  ranges: readonly CollapsedRange[],
  index: number
): boolean {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const r = ranges[mid]
    if (index < r.start) {
      hi = mid - 1
    } else if (index >= r.end) {
      lo = mid + 1
    } else {
      return true
    }
  }
  return false
}

interface InternalTabState {
  tabId: string
  tree: PieceBTree
  scanner: LazyBlockScanner
  outlineIndex: OutlineIndex
  history: TransactionHistory
  scrollTop: number
  disposed: boolean
  scanEpoch: number
  blockVersions: Map<number, number>
  calloutFoldOverrides: Map<number, boolean>
  collapsedRanges: readonly CollapsedRange[]
  selection: DocSelectionRange | null
  preedit: PreeditState | null
  preeditFormats: readonly TextFormatLike[] | null
  activeComposition: ActiveEditContextComposition | null
  activeSearchHitIndex: number
  selectionMapper: SelectionMapper<unknown>
  tokenPool: FlatTokenSlabPool
  activeTokenBlockIndex: number
  activeTokenText: string
  activeTokenSegments: MountedSegment<unknown>[] | null
}

interface MountedSlotEntry {
  slot: DomBlockSlot
  blockId: number
  version: number
  scanEpoch: number
  text: string
  groupEl?: DomElementLike
  nodeView?: NodeViewInstance
  nodeViewProviderId?: string
  nodeViewContainer?: DomElementLike
}

const DEFAULT_VIEWPORT_HEIGHT = 720
const DEFAULT_OVERSCAN = 4
const DEFAULT_UNDO_COALESCE_MS = 600

function compareDocPositions(a: DocPosition, b: DocPosition): number {
  if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex
  return a.utf16Offset - b.utf16Offset
}

function makeCollapsedSelection(pos: DocPosition, affinity: 'leading' | 'trailing' = 'trailing'): DocSelectionRange {
  return { anchor: pos, focus: pos, isCollapsed: true, affinity }
}

function detectDocumentLineEnding(tree: PieceBTree): '\n' | '\r\n' {
  if (tree.byteLength === 0) return '\n'
  let found: '\n' | '\r\n' = '\n'
  let prevByte = 0
  tree.forEachChunk(0, Math.min(tree.byteLength, 8192), (buf, s, e) => {
    for (let i = s; i < e; i++) {
      const b = buf[i]
      if (b === 0x0a) {
        found = prevByte === 0x0d ? '\r\n' : '\n'
        return false
      }
      prevByte = b
    }
    return true
  })
  return found
}

function buildSegmentsFromTokens(
  text: string,
  tokens: FlatTokenBuffer,
  prevSegments?: MountedSegment<unknown>[] | null
): MountedSegment<unknown>[] {
  const segs: MountedSegment<unknown>[] = []
  for (let i = 0; i < tokens.count; i++) {
    const off = i * TOKEN_STRIDE
    const meta = tokens.data[off]
    const kind = unpackTokenKind(meta)
    const flags = unpackTokenFlags(meta)
    const s = tokens.data[off + 1]
    const e = tokens.data[off + 2]
    const hidden = (flags & TokenFlag.HiddenSyntax) !== 0 && (flags & TokenFlag.ActiveReveal) === 0
    const prevNode = prevSegments && i < prevSegments.length ? prevSegments[i].node : undefined
    segs.push({
      kind: kind === TokenKind.HardBreak ? 'br' : 'text',
      text: kind === TokenKind.HardBreak ? '' : text.slice(s, e),
      logicalStart: s,
      logicalEnd: e,
      hidden,
      ...(prevNode !== undefined ? { node: prevNode } : {})
    })
  }
  return segs
}

function rangeContainsNewline(tree: PieceBTree, byteStart: number, byteEnd: number): boolean {
  if (byteEnd <= byteStart) return false
  let hasNl = false
  tree.forEachChunk(byteStart, byteEnd, (buf, s, e) => {
    for (let i = s; i < e; i++) {
      if (buf[i] === 0x0a || buf[i] === 0x0d) {
        hasNl = true
        return false
      }
    }
    return true
  })
  return hasNl
}

function hasInlineFormatTrigger(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (
      c === 0x2a || // *
      c === 0x5f || // _
      c === 0x60 || // `
      c === 0x7e || // ~
      c === 0x5b || // [
      c === 0x3c || // <
      c === 0x3d || // =
      c === 0x24    // $
    ) {
      return true
    }
  }
  return false
}

const SAFE_INLINE_HTML_TAGS = new Set(['kbd', 'sub', 'sup', 'mark', 'u', 's', 'small'])

function tryRenderSafeInlineHtml(
  target: DomElementLike,
  slot: DomBlockSlot,
  text: string,
  factory: DomFactoryLike,
  appendText: (el: DomElementLike, slot: DomBlockSlot, t: string, f: DomFactoryLike) => void,
  baseOffset = 0
): boolean {
  if (!text.includes('<')) return false
  let pos = 0
  let matchedAny = false
  const len = text.length
  while (pos < len) {
    const lt = text.indexOf('<', pos)
    if (lt < 0) break
    const pureAnchor = parsePureEmptyAnchorAt(text, lt)
    if (pureAnchor) {
      const beforeStart = matchedAny ? pos : 0
      if (!matchedAny) {
        if (lt > 0) {
          const prefix = text.slice(0, lt)
          if (!appendTextWithSafeLinks(target, slot, prefix, factory, baseOffset)) {
            appendText(target, slot, prefix, factory)
          }
        }
        matchedAny = true
      } else if (lt > beforeStart) {
        const before = text.slice(beforeStart, lt)
        if (!appendTextWithSafeLinks(target, slot, before, factory, baseOffset + beforeStart)) {
          appendText(target, slot, before, factory)
        }
      }
      const anchorEl = factory.createElement('span')
      anchorEl.setAttribute('class', 'mu-empty-anchor-inline')
      anchorEl.setAttribute('data-anchor-id', pureAnchor.anchorId)
      anchorEl.setAttribute('data-raw-length', String(pureAnchor.end - pureAnchor.start))
      anchorEl.setAttribute('aria-hidden', 'true')
      target.appendChild(anchorEl)
      pos = pureAnchor.end
      continue
    }
    const gt = text.indexOf('>', lt + 1)
    if (gt < 0) break
    const rawTag = text.slice(lt + 1, gt)
    const lowerTag = rawTag.toLowerCase()
    if (!SAFE_INLINE_HTML_TAGS.has(lowerTag)) {
      pos = lt + 1
      continue
    }
    const closeToken = `</${rawTag}>`
    const closeLower = `</${lowerTag}>`
    let closeIdx = text.indexOf(closeToken, gt + 1)
    if (closeIdx < 0 && closeToken !== closeLower) {
      closeIdx = text.toLowerCase().indexOf(closeLower, gt + 1)
    }
    if (closeIdx < 0) {
      pos = gt + 1
      continue
    }
    const beforeStart = matchedAny ? pos : 0
    const before = text.slice(beforeStart, lt)
    if (!matchedAny) {
      // First match: emit everything before `lt`
      if (lt > 0) {
        const prefix = text.slice(0, lt)
        if (!appendTextWithSafeLinks(target, slot, prefix, factory, baseOffset)) {
          appendText(target, slot, prefix, factory)
        }
      }
      matchedAny = true
    } else if (before.length > 0 && !appendTextWithSafeLinks(target, slot, before, factory, baseOffset + beforeStart)) {
      appendText(target, slot, before, factory)
    }
    const el = factory.createElement(lowerTag)
    const openMarker = factory.createElement('span')
    openMarker.setAttribute('class', 'mu-syntax-marker')
    appendText(openMarker, slot, text.slice(lt, gt + 1), factory)
    el.appendChild(openMarker)
    const innerText = text.slice(gt + 1, closeIdx)
    if (innerText.length > 0) {
      appendText(el, slot, innerText, factory)
    }
    const closeMarker = factory.createElement('span')
    closeMarker.setAttribute('class', 'mu-syntax-marker')
    appendText(closeMarker, slot, text.slice(closeIdx, closeIdx + closeToken.length), factory)
    el.appendChild(closeMarker)
    target.appendChild(el)
    pos = closeIdx + closeToken.length
  }
  if (!matchedAny) return false
  if (pos < len) {
    const rest = text.slice(pos)
    if (!appendTextWithSafeLinks(target, slot, rest, factory, baseOffset + pos)) {
      appendText(target, slot, rest, factory)
    }
  }
  return true
}

const DANGEROUS_SCHEME_RE = /^(?:javascript|data|vbscript|blob):/i

function isUnsupportedCustomProtocolHref(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let compact = ''
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i)
    if (code > 0x20 && code !== 0x7f) compact += trimmed[i]
  }
  if (!compact || DANGEROUS_SCHEME_RE.test(compact)) return null
  const colonIdx = compact.indexOf(':')
  if (colonIdx <= 0) return null
  const scheme = compact.slice(0, colonIdx)
  if (!/^[a-z][a-z\d+.-]*$/i.test(scheme)) return null
  return trimmed
}

function sanitizeSafeHref(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Strip ASCII control chars & whitespace before scheme inspection
  let compact = ''
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i)
    if (code > 0x20 && code !== 0x7f) compact += trimmed[i]
  }
  if (!compact) return null
  if (
    compact.startsWith('#') ||
    compact.startsWith('/') ||
    compact.startsWith('./') ||
    compact.startsWith('../')
  ) {
    return trimmed
  }
  const colonIdx = compact.indexOf(':')
  if (colonIdx === -1) return trimmed
  const scheme = compact.slice(0, colonIdx).toLowerCase()
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
    return trimmed
  }
  return null
}

function isValidFootnoteId(raw: string): boolean {
  if (!raw || raw.length > 64) return false
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i)
    if (
      c <= 0x20 ||
      c === 0x7f ||
      c === 0x5b ||
      c === 0x5d ||
      c === 0x3c ||
      c === 0x3e ||
      c === 0x22 ||
      c === 0x27 ||
      c === 0x5c
    ) {
      return false
    }
  }
  return true
}

function extractLinkHrefFromCloseMarker(closeSlice: string): string | null {
  if (!closeSlice.startsWith('](') || !closeSlice.endsWith(')')) return null
  const inner = closeSlice.slice(2, -1).trim()
  if (!inner) return null
  if (inner.startsWith('<')) {
    let closeAngle = -1
    for (let k = 1; k < inner.length; k++) {
      if (inner.charCodeAt(k) === 0x5c) {
        k++
        continue
      }
      if (inner.charCodeAt(k) === 0x3e) {
        closeAngle = k
        break
      }
    }
    return closeAngle > 1 ? inner.slice(1, closeAngle).replace(/\\([<>\\()])/g, '$1').trim() : null
  }
  let end = inner.length
  for (let k = 0; k < inner.length; k++) {
    const ch = inner.charCodeAt(k)
    if (ch === 0x5c && k + 1 < inner.length) {
      k++
      continue
    }
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a) {
      end = k
      break
    }
  }
  return inner.slice(0, end).replace(/\\([()\\ ])/g, '$1')
}

function appendTextWithSafeLinks(
  target: DomElementLike,
  slot: DomBlockSlot,
  text: string,
  factory: DomFactoryLike,
  baseOffset = 0
): boolean {
  if (text.indexOf('](') === -1 && text.indexOf('[^') === -1) return false
  let emitFrom = 0
  let scanPos = 0
  let rendered = false
  const appendPlain = (slice: string): void => {
    if (!slice) return
    const tn = slot.textNodes.pop()
    if (tn) {
      tn.replaceData(0, tn.length, slice)
      target.appendChild(tn)
    } else {
      target.appendChild(factory.createTextNode(slice))
    }
  }
  while (scanPos < text.length) {
    const openB = text.indexOf('[', scanPos)
    if (openB === -1) break
    if (openB > 0 && text.charCodeAt(openB - 1) === 0x5c) {
      scanPos = openB + 1
      continue
    }
    // Inline footnote reference: [^id]
    if (openB + 2 < text.length && text.charCodeAt(openB + 1) === 0x5e) {
      const closeB = text.indexOf(']', openB + 2)
      if (closeB !== -1) {
        const fnId = text.slice(openB + 2, closeB)
        if (isValidFootnoteId(fnId)) {
          appendPlain(text.slice(emitFrom, openB))
          const sup = factory.createElement('sup')
          sup.setAttribute('id', `noteref-${fnId}`)
          sup.setAttribute('class', 'mu-inline-footnote-identifier')
          sup.setAttribute('data-footnote-id', fnId)
          sup.appendChild(factory.createTextNode(fnId))
          target.appendChild(sup)
          rendered = true
          emitFrom = closeB + 1
          scanPos = closeB + 1
          continue
        }
      }
      scanPos = openB + 1
      continue
    }
    // Skip inline backtick code spans so `[label](url)` inside code is never linkified
    if (text.charCodeAt(openB) === 0x60) {
      let run = 1
      while (openB + run < text.length && text.charCodeAt(openB + run) === 0x60) run++
      const closeCode = text.indexOf('`'.repeat(run), openB + run)
      if (closeCode !== -1) {
        scanPos = closeCode + run
        continue
      }
    }
    // Skip image syntax ![alt](url) so it does not render as !<a class="mu-link">
    if (openB > 0 && text.charCodeAt(openB - 1) === 0x21) {
      scanPos = openB + 1
      continue
    }
    const closeB = text.indexOf('](', openB + 1)
    if (closeB === -1) break
    // Find balanced closing paren while respecting escapes
    let depth = 1
    let closeP = -1
    for (let k = closeB + 2; k < text.length; k++) {
      const cc = text.charCodeAt(k)
      if (cc === 0x5c && k + 1 < text.length) {
        k++
        continue
      }
      if (cc === 0x28) depth++
      else if (cc === 0x29) {
        depth--
        if (depth === 0) {
          closeP = k
          break
        }
      }
    }
    if (closeP === -1) break
    const label = text.slice(openB + 1, closeB)
    const rawCloseSlice = text.slice(closeB, closeP + 1)
    const rawHref = extractLinkHrefFromCloseMarker(rawCloseSlice) ?? text.slice(closeB + 2, closeP)
    const safeHref = label.length > 0 && label.indexOf('[') === -1 ? sanitizeSafeHref(rawHref) : null
    const customProtocolHref =
      !safeHref && label.length > 0 && label.indexOf('[') === -1
        ? isUnsupportedCustomProtocolHref(rawHref)
        : null
    if (!safeHref && !customProtocolHref) {
      scanPos = closeB + 2
      continue
    }
    appendPlain(text.slice(emitFrom, openB))
    const a = factory.createElement('a')
    a.setAttribute('class', 'mu-link')
    if (safeHref) {
      a.setAttribute('href', safeHref)
    } else if (customProtocolHref) {
      a.setAttribute('data-raw-href', customProtocolHref)
    }
    a.setAttribute('data-raw', `[${label}](${rawHref})`)
    a.setAttribute('data-collapsed-raw', 'true')
    a.setAttribute('data-logical-start', String(baseOffset + openB + 1))
    a.setAttribute('data-logical-end', String(baseOffset + closeB))
    a.appendChild(factory.createTextNode(label))
    target.appendChild(a)
    rendered = true
    emitFrom = closeP + 1
    scanPos = closeP + 1
  }
  if (!rendered) return false
  appendPlain(text.slice(emitFrom))
  return true
}

function tagForInlineToken(kind: TokenKind): string | null {
  switch (kind) {
    case TokenKind.Strong:
      return 'strong'
    case TokenKind.Em:
      return 'em'
    case TokenKind.Code:
      return 'code'
    case TokenKind.Strike:
      return 'del'
    case TokenKind.Sub:
      return 'sub'
    case TokenKind.Sup:
      return 'sup'
    case TokenKind.HighlightToken:
      return 'mark'
    case TokenKind.Math:
      return 'span'
    default:
      return null
  }
}

interface ParsedTaskMarker {
  readonly checkCharIndex: number
  readonly labelStart: number
  readonly checked: boolean
  readonly indent: number
}

function parseTaskListMarker(text: string): ParsedTaskMarker | null {
  let i = 0
  let indent = 0
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 0x20) {
      indent += 1
      i += 1
    } else if (ch === 0x09) {
      indent += 4 - (indent % 4)
      i += 1
    } else {
      break
    }
  }
  if (i + 5 > text.length) return null
  const bullet = text.charCodeAt(i)
  if (bullet !== 0x2d && bullet !== 0x2a && bullet !== 0x2b) return null
  i += 1
  if (i >= text.length || (text.charCodeAt(i) !== 0x20 && text.charCodeAt(i) !== 0x09)) return null
  while (i < text.length && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i += 1
  if (i + 2 >= text.length) return null
  if (text.charCodeAt(i) !== 0x5b || text.charCodeAt(i + 2) !== 0x5d) return null
  const stateCh = text.charCodeAt(i + 1)
  if (stateCh !== 0x20 && stateCh !== 0x78 && stateCh !== 0x58) return null
  let labelStart = i + 3
  if (
    labelStart < text.length &&
    (text.charCodeAt(labelStart) === 0x20 || text.charCodeAt(labelStart) === 0x09)
  ) {
    labelStart += 1
  }
  return {
    checkCharIndex: i + 1,
    labelStart,
    checked: stateCh === 0x78 || stateCh === 0x58,
    indent
  }
}

function isTaskCheckboxElement(el: Partial<DomElementLike>): boolean {
  if (el.getAttribute?.('data-task-checkbox') === 'true') return true
  return (
    typeof el.tagName === 'string' &&
    el.tagName.toUpperCase() === 'INPUT' &&
    el.getAttribute?.('type') === 'checkbox'
  )
}

const MAX_FENCED_GROUP_LINES = 256
const MAX_LIST_GROUP_LINES = 256
const MAX_TABLE_GROUP_LINES = 256
const MAX_HTML_GROUP_LINES = 256
const MAX_CALLOUT_GROUP_LINES = 256

type CalloutKindSlug = 'note' | 'tip' | 'important' | 'warning' | 'caution'

const CALLOUT_KIND_SET = new Set<CalloutKindSlug>(['note', 'tip', 'important', 'warning', 'caution'])

const CALLOUT_DEFAULT_TITLES: Readonly<Record<CalloutKindSlug, string>> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution'
}

interface ParsedCalloutHeader {
  readonly kind: CalloutKindSlug
  readonly title: string
  readonly foldable: boolean
  readonly defaultCollapsed: boolean
}

interface CalloutGroupSpan {
  readonly startIndex: number
  readonly endIndex: number
  readonly header: ParsedCalloutHeader
  readonly headerBlockId: number
  readonly bodyLines: Array<{ blockIndex: number; blockId: number; content: string; contentOffset: number }>
}

interface HtmlGroupSpan {
  readonly startIndex: number
  readonly endIndex: number
  readonly blockId: number
  readonly rawText: string
}

interface ParsedFootnoteDef {
  readonly id: string
  readonly body: string
}

function parseCalloutHeaderLine(text: string): ParsedCalloutHeader | null {
  let i = 0
  while (i < text.length && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i++
  if (i >= text.length || text.charCodeAt(i) !== 0x3e) return null
  i++
  while (i < text.length && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i++
  if (i + 3 >= text.length || text.charCodeAt(i) !== 0x5b || text.charCodeAt(i + 1) !== 0x21) return null
  const close = text.indexOf(']', i + 2)
  if (close === -1 || close - (i + 2) > 12) return null
  const slug = text.slice(i + 2, close).toLowerCase() as CalloutKindSlug
  if (!CALLOUT_KIND_SET.has(slug)) return null
  let next = close + 1
  let foldable = false
  let defaultCollapsed = false
  if (next < text.length) {
    const marker = text.charCodeAt(next)
    if (marker === 0x2b || marker === 0x2d) {
      foldable = true
      defaultCollapsed = marker === 0x2d
      next++
    }
  }
  const rest = text.slice(next).trim()
  return {
    kind: slug,
    title: rest || CALLOUT_DEFAULT_TITLES[slug],
    foldable,
    defaultCollapsed
  }
}

function parseFootnoteDefLine(text: string): ParsedFootnoteDef | null {
  let i = 0
  while (i < text.length && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i++
  if (i + 4 >= text.length || text.charCodeAt(i) !== 0x5b || text.charCodeAt(i + 1) !== 0x5e) return null
  const close = text.indexOf(']', i + 2)
  if (close === -1 || close + 1 >= text.length || text.charCodeAt(close + 1) !== 0x3a) return null
  const id = text.slice(i + 2, close)
  if (!isValidFootnoteId(id)) return null
  let bodyStart = close + 2
  while (bodyStart < text.length && (text.charCodeAt(bodyStart) === 0x20 || text.charCodeAt(bodyStart) === 0x09)) {
    bodyStart++
  }
  return { id, body: text.slice(bodyStart) }
}

function findFirstFootnoteRefInText(text: string, targetIdLower: string): number {
  let i = 0
  while (i < text.length) {
    const c = text.charCodeAt(i)
    if (c === 0x5c && i + 1 < text.length) {
      i += 2
      continue
    }
    if (c === 0x60) {
      let run = 0
      while (i + run < text.length && text.charCodeAt(i + run) === 0x60) run++
      let k = i + run
      let foundClose = false
      while (k < text.length) {
        if (text.charCodeAt(k) === 0x60) {
          let closeRun = 0
          while (k + closeRun < text.length && text.charCodeAt(k + closeRun) === 0x60) closeRun++
          if (closeRun === run) {
            i = k + closeRun
            foundClose = true
            break
          }
          k += closeRun
          continue
        }
        k++
      }
      if (!foundClose) i += run
      continue
    }
    if (c === 0x5b && i + 2 < text.length && text.charCodeAt(i + 1) === 0x5e) {
      const close = text.indexOf(']', i + 2)
      if (close !== -1) {
        const fnId = text.slice(i + 2, close)
        if (isValidFootnoteId(fnId) && fnId.toLowerCase() === targetIdLower) {
          return i
        }
        i = close + 1
        continue
      }
    }
    i++
  }
  return -1
}

function createAlertIconSvg(kind: CalloutKindSlug, factory: DomFactoryLike): DomElementLike {
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const make = (tag: string): DomElementLike =>
    factory.createElementNS ? factory.createElementNS(SVG_NS, tag) : factory.createElement(tag)
  const svg = make('svg')
  svg.setAttribute('class', 'markdown-alert-icon')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('aria-hidden', 'true')

  const appendPath = (d: string, extra?: ReadonlyArray<readonly [string, string]>): void => {
    const p = make('path')
    p.setAttribute('d', d)
    if (extra) {
      for (const [k, v] of extra) p.setAttribute(k, v)
    }
    svg.appendChild(p)
  }

  switch (kind) {
    case 'note': {
      const circle = make('circle')
      circle.setAttribute('cx', '8')
      circle.setAttribute('cy', '8')
      circle.setAttribute('r', '6')
      svg.appendChild(circle)
      appendPath('M8 7.2v3.6M8 5.2h.01', [['stroke-linecap', 'round']])
      break
    }
    case 'tip':
      appendPath(
        'M6 12.5h4M6.5 14h3M8 2a4 4 0 0 0-2.2 7.3c.5.4.7.9.7 1.4v.3h3v-.3c0-.5.2-1 .7-1.4A4 4 0 0 0 8 2Z',
        [['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]
      )
      break
    case 'important':
      appendPath('M2.5 3.5h11v7.5H6l-3.5 2.5v-10Z', [['stroke-linejoin', 'round']])
      appendPath('M8 5.8v2.6M8 9.8h.01', [['stroke-linecap', 'round']])
      break
    case 'warning':
      appendPath('M8 2.2 14.2 13H1.8L8 2.2Z', [['stroke-linejoin', 'round']])
      appendPath('M8 6.2v3.3M8 11.4h.01', [['stroke-linecap', 'round']])
      break
    case 'caution': {
      const poly = make('polygon')
      poly.setAttribute('points', '5.3,2 10.7,2 14,5.3 14,10.7 10.7,14 5.3,14 2,10.7 2,5.3')
      poly.setAttribute('stroke-linejoin', 'round')
      svg.appendChild(poly)
      appendPath('M8 5.5v3.2M8 10.7h.01', [['stroke-linecap', 'round']])
      break
    }
  }
  return svg
}

interface TableGroupSpan {
  readonly startIndex: number
  readonly endIndex: number
  readonly alignments: Array<TableColumnAlign>
  readonly rows: Array<{ blockIndex: number; blockId: number; cells: string[]; isHeader: boolean }>
}

interface ParsedListItem {
  readonly indentCols: number
  readonly indentEnd: number
  readonly markerRaw: string
  readonly markerWidth: number
  readonly ordered: boolean
  readonly orderedDelim: string
  readonly startNumber: number
  readonly contentStart: number
  readonly contentText: string
  readonly isTask: boolean
}

function parseListItemLine(text: string): ParsedListItem | null {
  let i = 0
  let indentCols = 0
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 0x20) {
      indentCols += 1
      i += 1
    } else if (ch === 0x09) {
      indentCols += 4 - (indentCols % 4)
      i += 1
    } else {
      break
    }
  }
  const indentEnd = i
  if (i >= text.length) return null
  const ch = text.charCodeAt(i)
  let ordered = false
  let orderedDelim = ''
  let startNumber = 1
  let markerEnd = -1
  if (ch === 0x2d || ch === 0x2a || ch === 0x2b) {
    if (i + 1 < text.length && (text.charCodeAt(i + 1) === 0x20 || text.charCodeAt(i + 1) === 0x09)) {
      markerEnd = i + 2
    }
  } else if (ch >= 0x30 && ch <= 0x39) {
    let k = i
    while (k < text.length && text.charCodeAt(k) >= 0x30 && text.charCodeAt(k) <= 0x39) k++
    if (
      k > i &&
      k - i <= 9 &&
      k + 1 < text.length &&
      (text.charCodeAt(k) === 0x2e || text.charCodeAt(k) === 0x29) &&
      (text.charCodeAt(k + 1) === 0x20 || text.charCodeAt(k + 1) === 0x09)
    ) {
      ordered = true
      orderedDelim = text[k]
      startNumber = Number.parseInt(text.slice(i, k), 10)
      markerEnd = k + 2
    }
  }
  if (markerEnd === -1) return null
  const markerRaw = text.slice(indentEnd, markerEnd)
  const rest = text.slice(markerEnd)
  const isTask = /^\[[ xX]\](?:[ \t]|$)/.test(rest)
  return {
    indentCols,
    indentEnd,
    markerRaw,
    markerWidth: markerEnd - indentEnd,
    ordered,
    orderedDelim,
    startNumber,
    contentStart: markerEnd,
    contentText: rest,
    isTask
  }
}

interface ParsedQuoteLine {
  readonly depth: number
  readonly content: string
}

function parseBlockQuoteLine(text: string): ParsedQuoteLine | null {
  let i = 0
  while (i < text.length && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i++
  let depth = 0
  while (i < text.length && text.charCodeAt(i) === 0x3e) {
    depth++
    i++
    if (i < text.length && text.charCodeAt(i) === 0x20) i++
  }
  if (depth === 0) return null
  return { depth, content: text.slice(i) }
}

interface ListGroupItem {
  readonly blockIndex: number
  readonly blockId: number
  readonly parsed: ParsedListItem
}

interface ListGroupSpan {
  readonly startIndex: number
  readonly endIndex: number
  readonly items: ListGroupItem[]
}

function clearStructuredBlockAttributes(el: DomElementLike): void {
  if (el.getAttribute('data-quote-depth') !== null) {
    el.removeAttribute('data-quote-depth')
  }
  if (el.getAttribute('data-content-offset') !== null) {
    el.removeAttribute('data-content-offset')
  }
  if (el.getAttribute('data-list-group-end') !== null) {
    el.removeAttribute('data-list-group-end')
  }
  if (el.getAttribute('data-html-group-end') !== null) {
    el.removeAttribute('data-html-group-end')
  }
  if (el.getAttribute('data-math-group-end') !== null) {
    el.removeAttribute('data-math-group-end')
  }
  if (el.getAttribute('data-math-tex') !== null) {
    el.removeAttribute('data-math-tex')
  }
  if (el.getAttribute('data-callout-group-end') !== null) {
    el.removeAttribute('data-callout-group-end')
  }
  if (el.getAttribute('data-callout-fold') !== null) {
    el.removeAttribute('data-callout-fold')
  }
  if (el.getAttribute('data-footnote-id') !== null) {
    el.removeAttribute('data-footnote-id')
  }
  updateClassToken(el, 'mu-html-block', false)
  updateClassToken(el, 'mu-math-block', false)
  updateClassToken(el, 'mu-block-quote', false)
  updateClassToken(el, 'mu-footnote', false)
  updateClassToken(el, 'mu-alert', false)
  updateClassToken(el, 'mu-callout', false)
  updateClassToken(el, 'mu-callout-collapsed', false)
}

const AUTO_PAIR_BRACKETS: Readonly<Record<string, string>> = {
  '(': ')',
  '[': ']',
  '{': '}'
}
const AUTO_PAIR_BRACKET_CLOSERS = new Set([')', ']', '}'])
const AUTO_PAIR_QUOTES: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'"
}
const AUTO_PAIR_MARKDOWN: Readonly<Record<string, string>> = {
  '*': '*',
  _: '_',
  '~': '~',
  $: '$'
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u

function isEscapedAt(text: string, offset: number): boolean {
  let backslashes = 0
  for (let i = offset - 1; i >= 0 && text.charCodeAt(i) === 0x5c; i--) {
    backslashes++
  }
  return (backslashes & 1) === 1
}

function isIntrawordUnderscoreContext(text: string, offset: number): boolean {
  const prev = offset > 0 ? text[offset - 1] : ''
  const next = offset < text.length ? text[offset] : ''
  return prev === '_' || (prev !== '' && WORD_CHAR_RE.test(prev)) || (next !== '' && WORD_CHAR_RE.test(next))
}

function findListItemIndentInfo(lineText: string): { removeLen: number; markerStart: number } | null {
  let i = 0
  while (i < lineText.length && (lineText.charCodeAt(i) === 0x20 || lineText.charCodeAt(i) === 0x09)) {
    i++
  }
  if (i === 0 || i >= lineText.length) return null
  const ch = lineText.charCodeAt(i)
  let isListMarker = false
  if ((ch === 0x2d || ch === 0x2a || ch === 0x2b) && i + 1 < lineText.length) {
    const next = lineText.charCodeAt(i + 1)
    isListMarker = next === 0x20 || next === 0x09
  } else if (ch >= 0x30 && ch <= 0x39) {
    let k = i
    while (k < lineText.length && lineText.charCodeAt(k) >= 0x30 && lineText.charCodeAt(k) <= 0x39) k++
    if (
      k < lineText.length &&
      (lineText.charCodeAt(k) === 0x2e || lineText.charCodeAt(k) === 0x29) &&
      k + 1 < lineText.length &&
      (lineText.charCodeAt(k + 1) === 0x20 || lineText.charCodeAt(k + 1) === 0x09)
    ) {
      isListMarker = true
    }
  }
  if (!isListMarker) return null
  const removeLen = lineText.charCodeAt(0) === 0x09 ? 1 : Math.min(2, i)
  return { removeLen, markerStart: i }
}

interface ParsedFencedOpening {
  readonly indent: string
  readonly fenceChar: string
  readonly fenceLen: number
  readonly lang: string
}

interface FencedCodeSpan {
  readonly openIndex: number
  readonly spanEnd: number
  readonly closeIndex: number
  readonly bodyStart: number
  readonly bodyEnd: number
  readonly lang: string
  readonly fenceChar: string
  readonly fenceLen: number
  readonly indent: string
  readonly lineCount: number
  readonly bodyText: string
}

function parseFencedCodeOpening(text: string): ParsedFencedOpening | null {
  let i = 0
  while (i < text.length && i < 3 && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) {
    i++
  }
  const indent = text.slice(0, i)
  if (i >= text.length) return null
  const fenceCode = text.charCodeAt(i)
  if (fenceCode !== 0x60 && fenceCode !== 0x7e) return null
  let run = 0
  while (i + run < text.length && text.charCodeAt(i + run) === fenceCode) run++
  if (run < 3) return null
  const info = text.slice(i + run)
  if (fenceCode === 0x60 && info.indexOf('`') !== -1) return null
  const trimmedInfo = info.trim()
  let lang = ''
  if (trimmedInfo.length > 0) {
    const ws = trimmedInfo.search(/\s/)
    lang = ws === -1 ? trimmedInfo : trimmedInfo.slice(0, ws)
  }
  return {
    indent,
    fenceChar: fenceCode === 0x60 ? '`' : '~',
    fenceLen: run,
    lang
  }
}

function clearFencedCodeAttributes(el: DomElementLike, preserveEditing = false): void {
  if (el.getAttribute('data-fenced-end') !== null) {
    el.removeAttribute('data-fenced-end')
  }
  if (el.getAttribute('data-code-lang') !== null) {
    el.removeAttribute('data-code-lang')
  }
  if (el.getAttribute('data-diagram-pending') !== null) {
    el.removeAttribute('data-diagram-pending')
  }
  if (el.getAttribute('data-code-highlighted') !== null) {
    el.removeAttribute('data-code-highlighted')
  }
  updateClassToken(el, 'mu-code-block', false)
  updateClassToken(el, 'mu-fenced-code', false)
  updateClassToken(el, 'mu-indented-code', false)
  updateClassToken(el, 'mu-line-numbers', false)
  updateClassToken(el, 'mu-diagram-block', false)
  updateClassToken(el, 'mu-diagram-preview-only', false)
  if (!preserveEditing) {
    updateClassToken(el, 'mu-diagram-editing', false)
  }
  updateClassToken(el, 'mu-diagram-error-state', false)
}

const BUILTIN_DIAGRAM_LANGS = new Set(['mermaid', 'plantuml'])

function hasDiagramPreviewChild(el: DomElementLike): boolean {
  const children = el.childNodes
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as DomElementLike | null
    if (!child || typeof child.getAttribute !== 'function') continue
    const cls = child.getAttribute('class') ?? ''
    if (cls && cls.split(/\s+/).includes('mu-diagram-preview')) {
      return true
    }
  }
  return false
}

function clearCodeDomChildren(el: DomElementLike): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild)
  }
}

const HEADING_ATX_MARKER_RE = /^#{1,6}[ \t]+/

function isNodeInsideContainer(container: DomElementLike, node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  let cur: { parentElement?: unknown; parentNode?: unknown } | null = node as {
    parentElement?: unknown
    parentNode?: unknown
  }
  while (cur) {
    if (cur === container) return true
    cur = (cur.parentElement ?? cur.parentNode ?? null) as {
      parentElement?: unknown
      parentNode?: unknown
    } | null
  }
  return false
}

function updateClassToken(el: DomElementLike, token: string, present: boolean): void {
  const raw = el.getAttribute('class') ?? ''
  const parts = raw ? raw.split(/\s+/).filter(Boolean) : []
  const idx = parts.indexOf(token)
  if (present) {
    if (idx !== -1) return
    parts.push(token)
    el.setAttribute('class', parts.join(' '))
    return
  }
  if (idx === -1) return
  parts.splice(idx, 1)
  if (parts.length === 0) el.removeAttribute('class')
  else el.setAttribute('class', parts.join(' '))
}

function isEmptyAnchorInlineElement(el: Partial<DomElementLike>): boolean {
  const cls = el.getAttribute?.('class')
  if (!cls) return false
  return cls.split(/\s+/).includes('mu-empty-anchor-inline')
}

function getEmptyAnchorRawLength(el: Partial<DomElementLike>): number {
  const raw = el.getAttribute?.('data-raw-length')
  if (!raw) return 0
  const parsed = Number.parseInt(raw, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

function getCollapsedRawElementLength(el: DomElementLike): number | null {
  if (el.getAttribute?.('data-collapsed-raw') !== 'true') return null
  const raw = el.getAttribute('data-raw')
  return raw !== null ? raw.length : null
}

function measureDomNodeRawLength(node: DomElementLike | DomTextLike): number {
  if ('replaceData' in node) return node.length
  if (isEmptyAnchorInlineElement(node)) return getEmptyAnchorRawLength(node)
  const collapsedRawLen = getCollapsedRawElementLength(node)
  if (collapsedRawLen !== null) return collapsedRawLen
  if (node.getAttribute('contenteditable') === 'false') return 0
  let total = 0
  const children = node.childNodes
  for (let i = 0; i < children.length; i++) {
    total += measureDomNodeRawLength(children[i])
  }
  return total
}

function resolveDomPointToDocPosition(
  container: DomElementLike,
  node: unknown,
  offset: number
): DocPosition | null {
  if (!node || typeof node !== 'object') return null
  // Walk up to find enclosing mounted [data-block-index] and confirm containment in container
  let cur: (Partial<DomElementLike> & { parentElement?: unknown; parentNode?: unknown }) | null =
    node as Partial<DomElementLike> & { parentElement?: unknown; parentNode?: unknown }
  let blockEl: DomElementLike | null = null
  let linkEl: DomElementLike | null = null
  let insideContainer = false
  while (cur) {
    if (cur === container) {
      insideContainer = true
      break
    }
    if (typeof cur.getAttribute === 'function') {
      const cls = (cur.getAttribute('class') ?? '').split(/\s+/)
      if (
        cls.includes('mu-table-cell-content') ||
        cls.includes('mu-table-cell') ||
        cls.includes('mu-codeblock-content')
      ) {
        return null
      }
      if (!linkEl && cur.getAttribute('data-logical-start') !== null) {
        linkEl = cur as DomElementLike
      }
      if (!blockEl) {
        const attr = cur.getAttribute('data-block-index')
        if (attr !== null) {
          blockEl = cur as DomElementLike
        }
      }
    }
    cur = (cur.parentElement ?? cur.parentNode ?? null) as
      | (Partial<DomElementLike> & { parentElement?: unknown; parentNode?: unknown })
      | null
  }
  if (!insideContainer || !blockEl) return null
  if (node === blockEl && blockEl.getAttribute('data-list-group-end') !== null) {
    return null
  }
  const idxAttr = blockEl.getAttribute('data-block-index')
  if (idxAttr === null) return null
  const blockIndex = Number.parseInt(idxAttr, 10)
  if (!Number.isInteger(blockIndex) || blockIndex < 0) return null

  const walkRoot = linkEl ?? blockEl
  let utf16Offset = 0
  let found = false
  const walk = (el: DomElementLike): void => {
    if (found) return
    if (el === node) {
      const count = Math.max(0, Math.min(offset, el.childNodes.length))
      for (let i = 0; i < count; i++) {
        utf16Offset += measureDomNodeRawLength(el.childNodes[i])
      }
      found = true
      return
    }
    const children = el.childNodes
    for (let i = 0; i < children.length; i++) {
      if (found) return
      const child = children[i]
      if (child === node) {
        if ('replaceData' in child) {
          utf16Offset += Math.max(0, Math.min(offset, child.length))
          found = true
        } else if (isEmptyAnchorInlineElement(child)) {
          utf16Offset += offset > 0 ? getEmptyAnchorRawLength(child) : 0
          found = true
        } else {
          walk(child)
        }
        return
      }
      if ('replaceData' in child) {
        utf16Offset += child.length
      } else if (isEmptyAnchorInlineElement(child)) {
        utf16Offset += getEmptyAnchorRawLength(child)
      } else {
        const collapsedRawLen = getCollapsedRawElementLength(child)
        if (collapsedRawLen !== null) {
          utf16Offset += collapsedRawLen
          continue
        }
        if (child.getAttribute('contenteditable') === 'false') continue
        walk(child)
      }
    }
  }
  walk(walkRoot)
  if (!found) return null
  if (linkEl) {
    const linkStart = Number.parseInt(linkEl.getAttribute('data-logical-start') ?? '', 10)
    if (Number.isInteger(linkStart) && linkStart >= 0) {
      const contentOffsetAttr = blockEl.getAttribute('data-content-offset')
      const baseOff = contentOffsetAttr !== null ? Number.parseInt(contentOffsetAttr, 10) : 0
      const contentBase = Number.isInteger(baseOff) && baseOff > 0 ? baseOff : 0
      return { blockIndex, utf16Offset: contentBase + linkStart + utf16Offset }
    }
  }
  const mathGroupEndAttr = blockEl.getAttribute('data-math-group-end')
  const htmlGroupEndAttr = blockEl.getAttribute('data-html-group-end')
  const lineGroupEndAttr = mathGroupEndAttr ?? htmlGroupEndAttr
  if (lineGroupEndAttr !== null) {
    const lineGroupEnd = Number.parseInt(lineGroupEndAttr, 10)
    if (Number.isInteger(lineGroupEnd) && lineGroupEnd > blockIndex) {
      const q = (blockEl as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
      const sourceSel = mathGroupEndAttr !== null ? '.mu-math-source' : '.mu-html-preview code'
      const sourceEl = typeof q === 'function' ? q.call(blockEl, sourceSel) : null
      const fullText = (sourceEl ?? walkRoot).textContent ?? ''
      const maxOffset = Math.min(Math.max(0, utf16Offset), fullText.length)
      const lines = fullText.split('\n')
      let remaining = maxOffset
      for (let i = 0; i < lines.length && blockIndex + i <= lineGroupEnd; i++) {
        const lineLen = lines[i].length
        if (remaining <= lineLen || i === lines.length - 1 || blockIndex + i === lineGroupEnd) {
          return { blockIndex: blockIndex + i, utf16Offset: Math.min(remaining, lineLen) }
        }
        remaining -= lineLen + 1
      }
    }
  }
  const contentOffsetAttr = blockEl.getAttribute('data-content-offset')
  if (contentOffsetAttr !== null) {
    const baseOff = Number.parseInt(contentOffsetAttr, 10)
    if (Number.isInteger(baseOff) && baseOff > 0) {
      utf16Offset += baseOff
    }
  }
  return { blockIndex, utf16Offset }
}

function isLinkMarkerElement(el: DomElementLike): boolean {
  const cls = el.getAttribute?.('class')
  if (!cls) return false
  return cls.split(/\s+/).includes('mu-link-marker')
}

function findDomBoundaryInElement(
  rootEl: DomElementLike,
  utf16Offset: number
): { node: DomTextLike | DomElementLike; offset: number } {
  let remaining = Math.max(0, utf16Offset)
  let lastVisibleText: DomTextLike | null = null
  let lastText: DomTextLike | null = null
  let snappedAfterCollapsedMarker = false
  const walk = (node: DomElementLike, inLinkMarker: boolean): { node: DomTextLike; offset: number } | null => {
    const children = node.childNodes
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if ('replaceData' in child) {
        lastText = child
        if (!inLinkMarker) {
          lastVisibleText = child
          if (snappedAfterCollapsedMarker) {
            return { node: child, offset: 0 }
          }
        }
        if (remaining <= child.length) {
          if (inLinkMarker) {
            // Avoid locking a native Range endpoint inside an always-collapsed link marker span
            if (remaining === 0 && lastVisibleText) {
              return { node: lastVisibleText, offset: lastVisibleText.length }
            }
            snappedAfterCollapsedMarker = true
            remaining = 0
            continue
          }
          return { node: child, offset: remaining }
        }
        remaining -= child.length
      } else if (isEmptyAnchorInlineElement(child)) {
        const rawLen = getEmptyAnchorRawLength(child)
        if (remaining <= rawLen) {
          if (remaining === 0 && lastVisibleText) {
            return { node: lastVisibleText, offset: lastVisibleText.length }
          }
          snappedAfterCollapsedMarker = true
          remaining = 0
          continue
        }
        remaining -= rawLen
        continue
      } else {
        const lsAttr = child.getAttribute?.('data-logical-start')
        const leAttr = child.getAttribute?.('data-logical-end')
        const collapsedRawLen = getCollapsedRawElementLength(child)
        if (lsAttr != null && leAttr != null) {
          const ls = Number.parseInt(lsAttr, 10)
          const le = Number.parseInt(leAttr, 10)
          const firstChild = child.firstChild
          if (
            Number.isInteger(ls) &&
            Number.isInteger(le) &&
            utf16Offset >= ls &&
            utf16Offset <= le &&
            firstChild &&
            'replaceData' in firstChild
          ) {
            return {
              node: firstChild,
              offset: Math.max(0, Math.min(utf16Offset - ls, firstChild.length))
            }
          }
        }
        if (collapsedRawLen !== null) {
          if (remaining > collapsedRawLen) {
            remaining -= collapsedRawLen
            continue
          }
          const firstChild = child.firstChild
          if (remaining === 0 && lastVisibleText) {
            return { node: lastVisibleText, offset: lastVisibleText.length }
          }
          if (firstChild && 'replaceData' in firstChild) {
            return { node: firstChild, offset: Math.max(0, Math.min(remaining, firstChild.length)) }
          }
          snappedAfterCollapsedMarker = true
          remaining = 0
          continue
        }
        const hit = walk(child, inLinkMarker || isLinkMarkerElement(child))
        if (hit) return hit
      }
    }
    return null
  }
  const found = walk(rootEl, false)
  if (found) return found
  if (lastVisibleText) {
    const tv: DomTextLike = lastVisibleText
    return { node: tv, offset: tv.length }
  }
  if (lastText) {
    const t: DomTextLike = lastText
    return { node: t, offset: t.length }
  }
  return { node: rootEl, offset: 0 }
}

function isProseBlockForInline(kind: BlockKind): boolean {
  return (
    kind === BlockKind.Paragraph ||
    kind === BlockKind.Heading ||
    kind === BlockKind.BlockQuote ||
    kind === BlockKind.ListItem ||
    kind === BlockKind.Callout ||
    kind === BlockKind.FootnoteDef
  )
}

function collectTextSegmentsFromElement(rootEl: DomElementLike): MountedSegment<unknown>[] {
  const segments: MountedSegment<unknown>[] = []
  let offset = 0
  const walk = (node: DomElementLike): void => {
    const children = node.childNodes
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if ('replaceData' in child) {
        const len = child.length
        segments.push({
          kind: 'text',
          text: child.data,
          logicalStart: offset,
          logicalEnd: offset + len,
          hidden: false,
          node: child
        })
        offset += len
      } else {
        if (child.getAttribute('contenteditable') === 'false') continue
        walk(child)
      }
    }
  }
  walk(rootEl)
  return segments
}

function mapLogicalOffsetInSegments(
  segments: readonly MountedSegment<unknown>[],
  utf16Offset: number,
  affinity: 'leading' | 'trailing' = 'trailing'
): { node: unknown; offset: number } | null {
  if (segments.length === 0) return null
  const totalEnd = segments[segments.length - 1].logicalEnd
  const clamped = Math.max(0, Math.min(utf16Offset, totalEnd))
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    if (!seg.node) continue
    if (affinity === 'leading') {
      if (clamped > seg.logicalStart && clamped <= seg.logicalEnd) {
        return { node: seg.node, offset: clamped - seg.logicalStart }
      }
    } else if (clamped >= seg.logicalStart && clamped < seg.logicalEnd) {
      return { node: seg.node, offset: clamped - seg.logicalStart }
    }
  }
  const fallback = affinity === 'leading' ? segments[0] : segments[segments.length - 1]
  if (!fallback.node) return null
  const local = Math.max(0, Math.min(clamped - fallback.logicalStart, fallback.logicalEnd - fallback.logicalStart))
  return { node: fallback.node, offset: local }
}

function toPoolableKind(kind: BlockKind): PoolableBlockKind {
  switch (kind) {
    case BlockKind.Heading:
      return 'heading'
    case BlockKind.Code:
      return 'code'
    case BlockKind.BlockQuote:
      return 'blockquote'
    case BlockKind.ListItem:
      return 'list-item'
    case BlockKind.Table:
      return 'table'
    case BlockKind.ThematicBreak:
      return 'thematic-break'
    case BlockKind.MathBlock:
      return 'math-block'
    case BlockKind.Frontmatter:
      return 'frontmatter'
    case BlockKind.HtmlBlock:
      return 'html-block'
    case BlockKind.FootnoteDef:
      return 'footnote'
    case BlockKind.Callout:
      return 'blockquote'
    case BlockKind.Blank:
      return 'blank'
    default:
      return 'paragraph'
  }
}

function createColdHandle(state: InternalTabState): ColdTabHandle {
  const idxSnap = state.scanner.index.snapshot(
    state.tree.version,
    state.scanner.progress.scannedBytes,
    state.scanner.progress.complete
  )
  // Cold tab retains only read-only PieceTree root + Fenwick height snapshot (< 2 MB)
  const estimatedBytes = idxSnap.estimatedBytes
  return {
    tabId: state.tabId,
    kernel: 'inkivaya',
    estimatedBytes,
    dispose() {
      state.disposed = true
    }
  }
}

/**
 * Viewport scheduler and public facade for `@inkiva/inkivaya`.
 * Implements the four `IDocumentSurface` contracts, semantic DOM attributes,
 * cancelable `IdleTailScheduler`, edge-diff sliding window rendering,
 * Fenwick O(log N) viewport windowing, and pooled cold/hot tab switching.
 */
interface ResizeObserverEntryLike {
  target: unknown
  contentRect?: { width: number; height: number }
  borderBoxSize?: ReadonlyArray<{ inlineSize: number; blockSize: number }>
}

interface ResizeObserverLike {
  observe(target: unknown, options?: { box?: 'content-box' | 'border-box' }): void
  unobserve(target: unknown): void
  disconnect(): void
}

type ResizeObserverCtorLike = new (callback: (entries: readonly ResizeObserverEntryLike[]) => void) => ResizeObserverLike

const RESIZE_SETTLE_WINDOW_MS = 500
const REF_PARAGRAPH_LINE_HEIGHT_PX = 30.6
const REF_PARAGRAPH_MARGIN_PX = 13.5
const REF_AVG_CHAR_WIDTH_PX = 8.5
const DEFAULT_ESTIMATE_CONTENT_WIDTH_PX = 720

function effectiveVisualCharLength(byteLen: number, utf16Len?: number): number {
  if (utf16Len === undefined || utf16Len < 0 || byteLen <= utf16Len) return byteLen
  // Each BMP CJK character occupies 3 UTF-8 bytes and 1 UTF-16 code unit (delta = 2),
  // visually ~1.8× ASCII width rather than 3×. O(1), zero text scan.
  const cjkApprox = Math.min(utf16Len, (byteLen - utf16Len) * 0.5)
  const asciiApprox = utf16Len - cjkApprox
  return asciiApprox + cjkApprox * 1.8
}

export function estimateBlockHeightForWidth(
  kind: BlockKind,
  level: number,
  byteLen: number,
  contentWidth: number,
  utf16Len?: number
): number {
  const effectiveLen = effectiveVisualCharLength(byteLen, utf16Len)
  switch (kind) {
    case BlockKind.Blank:
      return 0
    case BlockKind.Heading: {
      const charsPerLine = Math.max(12, contentWidth / (REF_AVG_CHAR_WIDTH_PX * (level === 1 ? 1.5 : 1.15)))
      const lines = Math.max(1, Math.ceil(effectiveLen / charsPerLine))
      const lineH = level === 1 ? 42 : level === 2 ? 36 : 30
      return Math.round(lines * lineH + REF_PARAGRAPH_MARGIN_PX)
    }
    case BlockKind.ThematicBreak:
      return 24
    case BlockKind.Code:
    case BlockKind.MathBlock:
    case BlockKind.Frontmatter:
      return 22
    case BlockKind.Table:
      return 34
    case BlockKind.Callout: {
      const charsPerLine = Math.max(18, contentWidth / REF_AVG_CHAR_WIDTH_PX)
      const lines = Math.max(1, Math.ceil(effectiveLen / charsPerLine))
      return Math.round(lines * REF_PARAGRAPH_LINE_HEIGHT_PX + 16)
    }
    default: {
      const charsPerLine = Math.max(18, contentWidth / REF_AVG_CHAR_WIDTH_PX)
      const lines = Math.max(1, Math.ceil(effectiveLen / charsPerLine))
      return Math.round(lines * REF_PARAGRAPH_LINE_HEIGHT_PX + REF_PARAGRAPH_MARGIN_PX)
    }
  }
}

export class InkivayaEditor implements InkivayaExtensionHost {
  readonly kernel = 'inkivaya' as const
  readonly surface: IDocumentSurface

  private _container: DomElementLike | null = null
  private _factory: DomFactoryLike | null = null
  private _pool: ViewportDomPool | null = null
  private _imeBridge: ImeBridge | null = null
  private _containerListeners: Array<[string, (ev: unknown) => void, AddEventListenerOptions?]> = []
  private _listenerTarget: DomEventTargetLike | null = null
  private _selectionChangeTarget: DomEventTargetLike | null = null
  private _selectionChangeHandler: ((ev: unknown) => void) | null = null
  private _syncingDomSelection = false
  private _syncingDomSelectionEpoch = 0
  private _pointerDownActive = false
  private _editContextSelectionGuard = false
  private _applyingEditContextUpdate = false
  private _editContextPendingComposition = false
  private _ownedEditContext: EditContextLike | null = null
  private _editContextContainer: (DomElementLike & { editContext?: EditContextLike | null }) | null = null
  private _highlightLayer: VirtualHighlightLayer = createVirtualHighlightLayer(null)
  private _pastePreprocessor = createPastePreprocessor()
  private _searchEngine = new ContiguousBufferSearch()
  private readonly _tailScheduler: IdleTailScheduler

  private _viewportHeight = DEFAULT_VIEWPORT_HEIGHT
  private _overscan = DEFAULT_OVERSCAN
  private _activeTab: InternalTabState | null = null
  private _lastActiveTableEl: DomElementLike | null = null
  private _activeBlockEls = new Set<DomElementLike>()
  private _selectionActive = false
  private _coldRegistry = new WeakMap<ColdTabHandle, InternalTabState>()
  private _mountedByIndex = new Map<number, MountedSlotEntry>()
  private _mountedViewsCache = new Map<number, MountedBlockView>()
  private _activeSearchHits: SearchHit[] = []
  private _lastVirtualWindowAttr: string | null = null
  private _lastVirtualDetailAttr: string | null = null
  private _topSpacer: (DomElementLike & { style: { height: string; flexShrink?: string } }) | null = null
  private _bottomSpacer: (DomElementLike & { style: { height: string; flexShrink?: string } }) | null = null
  private _topSpacerHeight = -1
  private _bottomSpacerHeight = -1
  private _hasActiveHighlights = false
  private _inlineRenderBuf: FlatTokenBuffer = createFlatTokenBuffer(32)
  private _contentListeners = new Set<(payload: ContentChangeEvent) => void>()
  private _selectionListeners = new Set<(payload: SelectionChangeEvent) => void>()
  private _outlineListeners = new Set<(entries: readonly TocEntry[]) => void>()
  private _onExpandCollapsedBlock: ((blockIndex: number) => void) | null = null
  private _deferredReflowPending = false
  private _lastUserInputAt = 0
  private _containerResizeObserver: ResizeObserverLike | null = null
  private _blockResizeObserver: ResizeObserverLike | null = null
  private _observedBlockEls = new Map<number, DomElementLike>()
  private _lastMeasuredBoxByEl = new WeakMap<object, { width: number; height: number }>()
  private _lastObservedContentWidth = 0
  private _lastViewportAnchorIndex = -1
  private _cachedContainerPaddingTop: number | null = null
  private _measuringHeights = false
  private _deferColdOpenGeometry = false
  private _pendingGeometryRaf: unknown = null
  private _resizeAnchor: { blockIndex: number; offsetPx: number } | null = null
  private _resizeSettleUntil = 0
  private _isScrolling = false
  private _isRevealingBlock = false
  private _isBackfillingViewport = false
  private _backfillMinFirst = -1
  private _backfillMaxLast = -1
  private _backfillTargetLast = -1
  private _pendingResizeFlush = false
  private _scrollIdleTimer: ReturnType<typeof setTimeout> | null = null
  private _autoCheck = false
  private _wrapCodeBlocks = false
  private _codeBlockLineNumbers = false
  private _autoPairBracket = true
  private _autoPairQuote = true
  private _autoPairMarkdownSyntax = true
  private _strictDoubleTildeStrikethrough = false
  private _autoReplaceEnabled = false
  private _autoReplaceEnabledPresets: AutoReplacePresetId[] = [...DEFAULT_AUTO_REPLACE_PRESETS]
  private _customAutoReplaceRules: AutoReplaceRule[] = []
  private _compiledAutoReplace: CompiledAutoReplaceConfig = compileAutoReplaceConfig()
  private _lastAutoReplace: {
    tabId: string
    replaceStartGlobal: number
    insertedText: string
    originalText: string
    docVersionAfter: number
  } | null = null

  private _spellcheckEnabled: boolean | undefined = undefined
  private _readOnly = false
  private readonly _extensions: ExtensionRegistry

  constructor(options?: InkivayaEditorOptions) {
    this._autoCheck = Boolean(options?.autoCheck)
    this._wrapCodeBlocks = Boolean(options?.wrapCodeBlocks)
    this._codeBlockLineNumbers = Boolean(options?.codeBlockLineNumbers)
    this._readOnly = Boolean(options?.readOnly)
    if (typeof options?.autoPairBracket === 'boolean') {
      this._autoPairBracket = options.autoPairBracket
    }
    if (typeof options?.autoPairQuote === 'boolean') {
      this._autoPairQuote = options.autoPairQuote
    }
    if (typeof options?.autoPairMarkdownSyntax === 'boolean') {
      this._autoPairMarkdownSyntax = options.autoPairMarkdownSyntax
    }
    if (typeof options?.strictDoubleTildeStrikethrough === 'boolean') {
      this._strictDoubleTildeStrikethrough = options.strictDoubleTildeStrikethrough
    }
    if (typeof options?.autoReplaceEnabled === 'boolean') {
      this._autoReplaceEnabled = options.autoReplaceEnabled
    }
    if (options?.autoReplaceEnabledPresets !== undefined) {
      this._autoReplaceEnabledPresets = normalizeAutoReplacePresets(options.autoReplaceEnabledPresets)
    }
    if (options?.customAutoReplaceRules !== undefined) {
      this._customAutoReplaceRules = normalizeAutoReplaceRules(options.customAutoReplaceRules)
    }
    if (this._autoReplaceEnabled) {
      this._compiledAutoReplace = compileAutoReplaceConfig(
        this._autoReplaceEnabledPresets,
        this._customAutoReplaceRules
      )
    }
    this._tailScheduler = new IdleTailScheduler(options?.tailScheduler)
    this._extensions = new ExtensionRegistry({
      onNodeViewAdded: (provider) => {
        this.reconcileNodeViewsForKinds(provider.blockKinds)
      },
      onNodeViewRemoved: (provider) => {
        this.unmountNodeViewsByProvider(provider.id)
      },
      onHighlightChanged: (removedName) => {
        if (removedName) {
          this._highlightLayer.clearPluginHighlight(removedName)
        }
        this.syncHighlightLayer()
      },
      onBlockExtensionAdded: () => {
        this.redecorateMountedBlocks()
      }
    })
    this.surface = {
      revealBlock: (index, opts) => this.revealBlock(index, opts),
      getBlockOffset: (index) => this.getBlockOffset(index),
      isWindowed: () => this.isWindowed(),
      prepareForNavigation: () => this.prepareForNavigation()
    }
  }

  get scrollTop(): number {
    return this._activeTab?.scrollTop ?? 0
  }

  get mountedBlockCount(): number {
    return this._mountedByIndex.size
  }

  get totalBlockCount(): number {
    return this._activeTab?.scanner.index.count ?? 0
  }

  getBlockCount(): number {
    return this._activeTab?.scanner.index.count ?? 0
  }

  setCollapsedRanges(ranges: ReadonlyArray<{ start: number; end: number }>): void {
    const tab = this._activeTab
    if (!tab) return
    const nextRanges = normalizeCollapsedRanges(ranges)
    const prevRanges = tab.collapsedRanges
    if (areCollapsedRangesEqual(prevRanges, nextRanges)) return
    tab.collapsedRanges = nextRanges

    const idx = tab.scanner.index
    const total = idx.count
    const contentWidth = this._lastObservedContentWidth > 0
      ? this._lastObservedContentWidth
      : DEFAULT_ESTIMATE_CONTENT_WIDTH_PX

    // Restore estimated heights for blocks that exited collapsed ranges
    for (let p = 0; p < prevRanges.length; p++) {
      const range = prevRanges[p]
      const end = Math.min(range.end, total)
      for (let i = Math.max(0, range.start); i < end; i++) {
        if (isIndexInCollapsedRanges(nextRanges, i)) continue
        const byteLen = Math.max(0, idx.getBlockByteEnd(i) - idx.getBlockByteStart(i))
        const utf16Len = Math.max(0, idx.getBlockUtf16End(i) - idx.getBlockUtf16Start(i))
        idx.setBlockHeight(
          i,
          estimateBlockHeightForWidth(idx.getBlockKind(i), idx.getBlockLevel(i), byteLen, contentWidth, utf16Len)
        )
      }
    }

    // Zero heights for all blocks inside active collapsed ranges
    for (let r = 0; r < nextRanges.length; r++) {
      const range = nextRanges[r]
      const end = Math.min(range.end, total)
      for (let i = Math.max(0, range.start); i < end; i++) {
        if (idx.getBlockHeight(i) !== 0) {
          idx.setBlockHeight(i, 0)
        }
      }
    }

    this.renderViewport()

    // Keep the active caret out of blocks hidden by collapsed heading ranges.
    const sel = tab.selection
    if (sel && nextRanges.length > 0 && isIndexInCollapsedRanges(nextRanges, sel.focus.blockIndex)) {
      const focusIdx = sel.focus.blockIndex
      const covering = nextRanges.find((r) => focusIdx >= r.start && focusIdx < r.end)
      if (covering) {
        let headerIdx = Math.max(0, covering.start - 1)
        while (headerIdx > 0 && isIndexInCollapsedRanges(nextRanges, headerIdx)) {
          const outer = nextRanges.find((r) => headerIdx >= r.start && headerIdx < r.end)
          headerIdx = outer ? Math.max(0, outer.start - 1) : headerIdx - 1
        }
        this.setSelection(makeCollapsedSelection({ blockIndex: headerIdx, utf16Offset: 0 }, 'leading'))
      }
    }
  }

  setOnExpandCollapsedBlock(handler: ((blockIndex: number) => void) | null): void {
    this._onExpandCollapsedBlock = handler
  }

  private expandCollapsedTarget(tab: InternalTabState, blockIndex: number): void {
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return
    if (idx.getBlockKind(blockIndex) === BlockKind.BlockQuote) {
      const calloutStart = this.findOwningCalloutGroupStart(tab, blockIndex)
      if (calloutStart >= 0) {
        const headerBlk = idx.getBlock(calloutStart)
        const header = parseCalloutHeaderLine(
          this.readBlockDisplayText(tab, headerBlk.byteStart, headerBlk.byteEnd)
        )
        const isCollapsed =
          header && header.foldable
            ? (tab.calloutFoldOverrides.get(headerBlk.id) ?? header.defaultCollapsed)
            : false
        if (isCollapsed) {
          tab.calloutFoldOverrides.set(headerBlk.id, false)
          const entry = this._mountedByIndex.get(calloutStart)
          if (entry?.groupEl) {
            updateClassToken(entry.groupEl, 'mu-callout-collapsed', false)
            for (let i = 0; i < entry.groupEl.childNodes.length; i++) {
              const ch = entry.groupEl.childNodes[i]
              if ('replaceData' in ch) continue
              const cls = ch.getAttribute('class')?.split(/\s+/) ?? []
              if (cls.includes('mu-alert-header')) {
                const q = (ch as DomElementLike & { querySelector?: (s: string) => DomElementLike | null }).querySelector
                const btn = typeof q === 'function' ? q.call(ch, '.mu-callout-toggle') : null
                btn?.setAttribute('aria-expanded', 'true')
                continue
              }
              const styled = ch as DomElementLike & { style?: { display?: string } }
              if (styled.style && styled.style.display === 'none') {
                styled.style.display = ''
              }
            }
          }
          this.syncMountedBlockHeights(tab)
          this.refreshVirtualSpacersFromIndex(tab)
        }
      }
    }
    if (tab.collapsedRanges.length > 0 && isIndexInCollapsedRanges(tab.collapsedRanges, blockIndex)) {
      this._onExpandCollapsedBlock?.(blockIndex)
      if (tab.collapsedRanges.length > 0 && isIndexInCollapsedRanges(tab.collapsedRanges, blockIndex)) {
        const remaining = tab.collapsedRanges.filter((r) => !(blockIndex >= r.start && blockIndex < r.end))
        this.setCollapsedRanges(remaining)
      }
    }
  }

  get isTailScanComplete(): boolean {
    return this._activeTab?.scanner.progress.complete ?? true
  }

  get imeBridge(): ImeBridge | null {
    return this._imeBridge
  }

  isImeBusy(): boolean {
    return Boolean(this._imeBridge?.isComposing || this._imeBridge?.isReflowFrozen)
  }

  getSelectionBlockRange(): readonly [startBlock: number, endBlock: number] | null {
    const sel = this._activeTab?.selection
    if (!sel) return null
    const a = sel.anchor.blockIndex
    const b = sel.focus.blockIndex
    return a <= b ? [a, b] : [b, a]
  }

  getLastUserInputAt(): number {
    return this._lastUserInputAt
  }

  getDocVersion(): number {
    return this._activeTab?.tree.version ?? 0
  }

  getDocumentUtf16Length(): number {
    const tab = this._activeTab
    if (!tab) return 0
    return tab.tree.utf16Length
  }

  getBlockText(blockIndex: number): { id: number; text: string } | null {
    const tab = this._activeTab
    if (!tab) return null
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return null
    const blk = idx.getBlock(blockIndex)
    return {
      id: blk.id,
      text: this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    }
  }

  insertTextInBlock(
    blockIndex: number,
    utf16Offset: number,
    text: string
  ): { id: number; textLength: number; caretUtf16Offset: number } | null {
    const tab = this._activeTab
    if (!tab || this._readOnly) return null
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return null
    const blk = idx.getBlock(blockIndex)
    const displayText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const clampedUtf16 = Math.max(0, Math.min(utf16Offset, displayText.length))
    if (text.length === 0) {
      return {
        id: blk.id,
        textLength: displayText.length,
        caretUtf16Offset: clampedUtf16
      }
    }

    const insertBytes = sharedTextEncoder.encode(text)
    const isStructural = bytesContainNewline(insertBytes)
    const byteOffset = tab.tree.utf16ToByte(blk.utf16Start + clampedUtf16)
    const txRes = tab.history.apply(tab.tree, {
      byteOffset,
      deleteLength: 0,
      insertBytes
    })
    this.invalidateActiveTokenCache(tab)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, txRes.affectedRange)
    if (!isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blkId = tab.scanner.index.getBlockId(scanStats.startBlock)
      tab.blockVersions.set(blkId, (tab.blockVersions.get(blkId) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    this._lastUserInputAt = Date.now()
    this.emitContentChange(tab.tree.version, [byteOffset, byteOffset + insertBytes.byteLength])
    return {
      id: blk.id,
      textLength: displayText.length + text.length,
      caretUtf16Offset: clampedUtf16 + text.length
    }
  }

  onContentChange(listener: (payload: ContentChangeEvent) => void): () => void {
    this._contentListeners.add(listener)
    return () => {
      this._contentListeners.delete(listener)
    }
  }

  onSelectionChange(listener: (payload: SelectionChangeEvent) => void): () => void {
    this._selectionListeners.add(listener)
    return () => {
      this._selectionListeners.delete(listener)
    }
  }

  onOutlineChange(listener: (entries: readonly TocEntry[]) => void): () => void {
    this._outlineListeners.add(listener)
    return () => {
      this._outlineListeners.delete(listener)
    }
  }

  isReadOnly(): boolean {
    return this._readOnly
  }

  setReadOnly(readOnly: boolean): void {
    this._readOnly = Boolean(readOnly)
    this.syncReadOnlyState()
  }

  private syncReadOnlyState(): void {
    const readOnly = this._readOnly
    this._imeBridge?.setReadOnly(readOnly)
    if (this._container) {
      updateClassToken(this._container, 'mu-readonly', readOnly)
      if (readOnly) {
        this._container.setAttribute('data-readonly', 'true')
        this._container.setAttribute('aria-readonly', 'true')
      } else {
        this._container.removeAttribute('data-readonly')
        this._container.removeAttribute('aria-readonly')
      }
    }
    if (this._editContextContainer && this._ownedEditContext) {
      if (readOnly) {
        if (this._editContextContainer.editContext === this._ownedEditContext) {
          this._editContextContainer.editContext = null
        }
      } else if (this._editContextContainer.editContext !== this._ownedEditContext) {
        this._editContextContainer.editContext = this._ownedEditContext
        if (this._activeTab?.selection) {
          this.syncEditContextFromSelection(this._activeTab, this._activeTab.selection)
        }
      }
    }
    const langCe = readOnly ? 'false' : 'plaintext-only'
    for (const mounted of this._mountedByIndex.values()) {
      const root = mounted.slot.rootEl as DomElementLike & {
        querySelector?: (selector: string) => DomElementLike | null
      }
      const langInput =
        typeof root.querySelector === 'function'
          ? root.querySelector('[data-code-lang-input="true"]')
          : null
      langInput?.setAttribute('contenteditable', langCe)
    }
  }

  setOptions(options: {
    autoCheck?: boolean
    wrapCodeBlocks?: boolean
    codeBlockLineNumbers?: boolean
    autoPairBracket?: boolean
    autoPairQuote?: boolean
    autoPairMarkdownSyntax?: boolean
    strictDoubleTildeStrikethrough?: boolean
    autoReplaceEnabled?: boolean
    autoReplaceEnabledPresets?: readonly AutoReplacePresetId[]
    customAutoReplaceRules?: readonly AutoReplaceRule[]
    spellcheckEnabled?: boolean
    readOnly?: boolean
  }): void {
    this._cachedContainerPaddingTop = null
    if (typeof options.readOnly === 'boolean') {
      this.setReadOnly(options.readOnly)
    }
    if (typeof options.autoCheck === 'boolean') {
      this._autoCheck = options.autoCheck
    }
    if (typeof options.autoPairBracket === 'boolean') {
      this._autoPairBracket = options.autoPairBracket
    }
    if (typeof options.autoPairQuote === 'boolean') {
      this._autoPairQuote = options.autoPairQuote
    }
    if (typeof options.autoPairMarkdownSyntax === 'boolean') {
      this._autoPairMarkdownSyntax = options.autoPairMarkdownSyntax
    }
    if (typeof options.strictDoubleTildeStrikethrough === 'boolean') {
      const changed = this._strictDoubleTildeStrikethrough !== options.strictDoubleTildeStrikethrough
      this._strictDoubleTildeStrikethrough = options.strictDoubleTildeStrikethrough
      if (changed && this._activeTab) {
        this.invalidateActiveTokenCache(this._activeTab)
        this._activeTab.scanEpoch += 1
        this._activeTab.blockVersions.clear()
        this.clearMountedSlots()
        this.renderViewport()
      }
    }
    let autoReplaceDirty = false
    if (typeof options.autoReplaceEnabled === 'boolean') {
      if (this._autoReplaceEnabled !== options.autoReplaceEnabled) {
        this._autoReplaceEnabled = options.autoReplaceEnabled
        if (!this._autoReplaceEnabled) this._lastAutoReplace = null
        autoReplaceDirty = true
      }
    }
    if (options.autoReplaceEnabledPresets !== undefined) {
      this._autoReplaceEnabledPresets = normalizeAutoReplacePresets(options.autoReplaceEnabledPresets)
      autoReplaceDirty = true
    }
    if (options.customAutoReplaceRules !== undefined) {
      this._customAutoReplaceRules = normalizeAutoReplaceRules(options.customAutoReplaceRules)
      autoReplaceDirty = true
    }
    if (autoReplaceDirty && this._autoReplaceEnabled) {
      this._compiledAutoReplace = compileAutoReplaceConfig(
        this._autoReplaceEnabledPresets,
        this._customAutoReplaceRules
      )
    }
    if (typeof options.spellcheckEnabled === 'boolean') {
      this._spellcheckEnabled = options.spellcheckEnabled
      if (this._container) {
        this._container.setAttribute('spellcheck', String(options.spellcheckEnabled))
      }
    }
    if (typeof options.wrapCodeBlocks === 'boolean') {
      this._wrapCodeBlocks = options.wrapCodeBlocks
      if (this._container) {
        updateClassToken(this._container, 'mu-code-wrap', this._wrapCodeBlocks)
      }
    }
    if (typeof options.codeBlockLineNumbers === 'boolean') {
      const changed = this._codeBlockLineNumbers !== options.codeBlockLineNumbers
      this._codeBlockLineNumbers = options.codeBlockLineNumbers
      if (changed) {
        this.refreshMountedCodeBlocks()
      }
    }
  }

  setViewportHeight(height: number): void {
    if (!Number.isFinite(height) || height <= 0) return
    const el = this._container as (DomElementLike & {
      clientHeight?: number
      parentElement?: { clientHeight?: number } | null
    }) | null
    const parentH =
      el?.parentElement && typeof el.parentElement.clientHeight === 'number' && el.parentElement.clientHeight > 0
        ? el.parentElement.clientHeight
        : 0
    const selfH = el && typeof el.clientHeight === 'number' && el.clientHeight > 0 ? el.clientHeight : 0
    const effectiveHeight = parentH > 0 && selfH > 0 ? Math.min(selfH, parentH) : height
    if (effectiveHeight === this._viewportHeight) return
    this._viewportHeight = effectiveHeight
    this.renderViewport()
  }

  mount(container: DomElementLike, initialMarkdown: string, options?: EditorViewOptions): void {
    this._container = container
    this._cachedContainerPaddingTop = null
    this._factory = options?.factory ?? null
    this._lastVirtualWindowAttr = null
    this._lastVirtualDetailAttr = null
    this._selectionActive = false
    this._viewportHeight = options?.viewportHeight ?? DEFAULT_VIEWPORT_HEIGHT
    this._overscan = options?.overscanBlocks ?? DEFAULT_OVERSCAN

    container.setAttribute('data-inkiva-editor-root', 'true')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    if (typeof this._spellcheckEnabled === 'boolean') {
      container.setAttribute('spellcheck', String(this._spellcheckEnabled))
    }
    if ('style' in container) {
      const styled = container as DomElementLike & { style?: { cursor?: string } }
      if (styled.style && !styled.style.cursor) {
        styled.style.cursor = 'text'
      }
    }
    updateClassToken(container, 'mu-code-wrap', this._wrapCodeBlocks)

    if (this._factory) {
      this._pool = createViewportDomPool(this._factory)
    }

    this._highlightLayer = createVirtualHighlightLayer(
      options && 'highlightDriver' in options ? options.highlightDriver : undefined
    )

    this.detachContainerBindings()
    this._imeBridge?.destroy()

    const hasGlobalEditContext =
      typeof (globalThis as { EditContext?: unknown }).EditContext === 'function'
    const supportsContainerEditContext = 'editContext' in container
    const requestedMode = options?.imeMode
    const canUseEditContext =
      (requestedMode === 'edit-context' ||
        (requestedMode === undefined && supportsContainerEditContext)) &&
      hasGlobalEditContext &&
      supportsContainerEditContext
    const resolvedMode: ImeMode = canUseEditContext ? 'edit-context' : 'plaintext-only'

    this._imeBridge = new ImeBridge(
      {
        getCaretUtf16: () => {
          const tab = this._activeTab
          if (!tab) return 0
          const focus = tab.selection?.focus ?? { blockIndex: 0, utf16Offset: 0 }
          return tab.selectionMapper.docPositionToGlobal(focus)
        },
        getSelectionRangeUtf16: () => {
          const tab = this._activeTab
          if (!tab?.selection) return null
          if (tab.selection.isCollapsed) {
            const caret = tab.selectionMapper.docPositionToGlobal(tab.selection.focus)
            return { start: caret, end: caret }
          }
          const a = tab.selectionMapper.docPositionToGlobal(tab.selection.anchor)
          const b = tab.selectionMapper.docPositionToGlobal(tab.selection.focus)
          return { start: Math.min(a, b), end: Math.max(a, b) }
        },
        onPreedit: (text, selStart, selEnd) => {
          const tab = this._activeTab
          if (!tab) return
          if (!text) {
            tab.preedit = null
            tab.preeditFormats = null
            this._highlightLayer.clear('inkivaya-ime-preedit')
            this._highlightLayer.clear('inkivaya-ime-preedit-active')
            return
          }
          const focus = tab.selection?.focus ?? { blockIndex: 0, utf16Offset: 0 }
          const startUtf16 = focus.utf16Offset
          const len = Math.max(text.length, Math.max(selStart, selEnd))
          tab.preedit = {
            blockIndex: focus.blockIndex,
            startUtf16,
            endUtf16: startUtf16 + len,
            text
          }
          this.syncHighlightLayer()
        },
        onPreeditFormat: (formats) => {
          const tab = this._activeTab
          if (!tab) return
          tab.preeditFormats = formats.length > 0 ? formats : null
          this.syncHighlightLayer()
        },
        getControlBounds: () => this.getEditContextControlBounds(),
        getSelectionBounds: () => this.getEditContextSelectionBounds(),
        getCharacterBounds: (rangeStart, rangeEnd) =>
          this.getEditContextCharacterBounds(rangeStart, rangeEnd),
        onCancel: () => {
          const tab = this._activeTab
          this._editContextPendingComposition = false
          if (!tab) return
          tab.preedit = null
          tab.preeditFormats = null
          this._highlightLayer.clear('inkivaya-ime-preedit')
          this._highlightLayer.clear('inkivaya-ime-preedit-active')
          this.rollbackEditContextComposition(tab)
        },
        onCommit: (ev) => {
          const tab = this._activeTab
          if (!tab) return
          const isFromEditContext = Boolean(this._imeBridge?.isHandlingEditContextUpdate)
          const prevApplying = this._applyingEditContextUpdate
          if (isFromEditContext) {
            this._applyingEditContextUpdate = true
            this._editContextSelectionGuard = true
          }
          try {
            if (isFromEditContext && this._editContextPendingComposition && !this._imeBridge?.isComposing) {
              this._editContextPendingComposition = false
              this._imeBridge?.handleCompositionStart(ev.anchorUtf16)
            }
            if (this._imeBridge?.isComposing) {
              this.applyComposingPreviewEdit(
                tab,
                ev.anchorUtf16,
                ev.deleteLength,
                ev.text,
                ev.nextCaretUtf16
              )
              return
            }
            tab.preedit = null
            tab.preeditFormats = null
            this._highlightLayer.clear('inkivaya-ime-preedit')
            this._highlightLayer.clear('inkivaya-ime-preedit-active')
            if (!ev.isCompositionCommit && ev.text.length === 1) {
              this.applyUserTypedText(tab, ev.anchorUtf16, ev.deleteLength, ev.text, {
                nextCaretGlobalUtf16: ev.nextCaretUtf16
              })
              return
            }
            this.applyGlobalTextEdit(tab, ev.anchorUtf16, ev.deleteLength, ev.text, {
              ...(ev.isCompositionCommit ? { isolate: true } : {}),
              nextCaretGlobalUtf16: ev.nextCaretUtf16
            })
          } finally {
            this._applyingEditContextUpdate = prevApplying
          }
        },
        onEditContextCompositionEnd: () => {
          const tab = this._activeTab
          this._editContextPendingComposition = false
          if (!tab) return
          tab.preedit = null
          tab.preeditFormats = null
          this._highlightLayer.clear('inkivaya-ime-preedit')
          this._highlightLayer.clear('inkivaya-ime-preedit-active')
          this.flushEditContextComposition(tab)
        },
        onBeforeInput: (inputType, data) => this.handleBeforeInput(inputType, data),
        onDeferredReflow: () => {
          if (this._deferredReflowPending) {
            this._deferredReflowPending = false
            this.renderViewport()
          }
        }
      },
      { mode: resolvedMode, rootEl: container, readOnly: this._readOnly }
    )

    this.attachTab('default', initialMarkdown)

    if (isDomEventTarget(container)) {
      this._listenerTarget = container
      const bindContainer = (
        type: string,
        handler: (ev: unknown) => void,
        options?: AddEventListenerOptions
      ): void => {
        if (options !== undefined) {
          container.addEventListener(type, handler, options)
        } else {
          container.addEventListener(type, handler)
        }
        this._containerListeners.push([type, handler, options])
      }

      bindContainer('keydown', (raw) => {
        this.clearResizeAnchorGuard()
        const ev = raw as EditorKeyDownEventLike & { preventDefault?(): void; target?: unknown }
        if (!ev || typeof ev.key !== 'string') return
        const targetEl = ev.target as { closest?: (sel: string) => unknown } | null | undefined
        if (
          typeof targetEl?.closest === 'function' &&
          targetEl.closest('.mu-diagram-toolbar, [data-inkiva-ui-chrome="true"]')
        ) {
          return
        }
        if (this.handleKeyDown(ev)) {
          ev.preventDefault?.()
        }
      })

      bindContainer('wheel', () => {
        this.clearResizeAnchorGuard()
      }, { passive: true })

      bindContainer('pointerdown', () => {
        this._selectionActive = true
        this._pointerDownActive = true
        this._editContextSelectionGuard = false
        this.clearResizeAnchorGuard()
      }, { passive: true })

      bindContainer('pointerup', () => {
        this._pointerDownActive = false
      }, { passive: true })

      bindContainer('pointercancel', () => {
        this._pointerDownActive = false
      }, { passive: true })

      bindContainer('focus', () => {
        this._selectionActive = true
        this.syncActiveBlockClasses()
        if (this._imeBridge?.editContext && !this._readOnly) {
          this.syncEditContextBounds()
        }
      })

      bindContainer('blur', (raw) => {
        const related = (raw as { relatedTarget?: unknown } | null)?.relatedTarget
        if (related && isNodeInsideContainer(container, related)) return
        this._editContextPendingComposition = false
        this._pointerDownActive = false
        this._selectionActive = false
        this.clearActiveBlockClasses()
      })

      bindContainer('touchstart', () => {
        this.clearResizeAnchorGuard()
      }, { passive: true })

      bindContainer('click', (raw) => {
        this.handleContainerClick(raw)
      })

      bindContainer(
        'scroll',
        () => {
          const scrollEl = container as DomElementLike & { scrollTop?: number }
          if (typeof scrollEl.scrollTop === 'number') {
            this.scrollTo(scrollEl.scrollTop)
          }
        },
        { passive: true }
      )

      bindContainer('copy', (raw) => {
        const ev = raw as DomClipboardEventLike & {
          defaultPrevented?: boolean
          target?: unknown
          clipboardData?: { setData?: (type: string, value: string) => void }
        }
        if (ev?.defaultPrevented) return
        const targetEl = ev?.target as { closest?: (sel: string) => unknown } | null | undefined
        if (
          typeof targetEl?.closest === 'function' &&
          targetEl.closest(
            '.mu-language-input, .mu-table-cell-content, .mu-codeblock-content, [data-inkiva-ui-chrome="true"], input, textarea'
          )
        ) {
          return
        }
        if (typeof ev?.clipboardData?.setData !== 'function') return
        const selected = this.getSelectedText()
        if (!selected) return
        ev.clipboardData.setData('text/plain', selected)
        try {
          const domSel = (typeof window !== 'undefined' ? window.getSelection?.() : null)
          if (domSel && domSel.rangeCount > 0 && typeof XMLSerializer !== 'undefined') {
            const frag = domSel.getRangeAt(0).cloneContents()
            const html = new XMLSerializer().serializeToString(frag)
            if (html) {
              ev.clipboardData.setData('text/html', html)
            }
          }
        } catch {
          // Best-effort rich HTML preservation
        }
        ev.preventDefault?.()
      })

      bindContainer('cut', (raw) => {
        const ev = raw as DomClipboardEventLike & {
          defaultPrevented?: boolean
          target?: unknown
          clipboardData?: { setData?: (type: string, value: string) => void }
        }
        if (ev?.defaultPrevented) return
        if (this._readOnly) {
          ev?.preventDefault?.()
          return
        }
        const targetEl = ev?.target as { closest?: (sel: string) => unknown } | null | undefined
        if (
          typeof targetEl?.closest === 'function' &&
          targetEl.closest(
            '.mu-language-input, .mu-table-cell-content, .mu-codeblock-content, [data-inkiva-ui-chrome="true"], input, textarea'
          )
        ) {
          return
        }
        const selected = this.cutSelection()
        if (!selected) return
        ev?.clipboardData?.setData?.('text/plain', selected)
        ev?.preventDefault?.()
      })

      bindContainer('paste', (raw) => {
        const ev = raw as DomClipboardEventLike & {
          defaultPrevented?: boolean
          target?: unknown
        }
        if (ev?.defaultPrevented) return
        if (this._readOnly) {
          ev?.preventDefault?.()
          return
        }
        // Only bypass native UI inputs/chrome; table cells and codeblocks rely on
        // editorView.paste() to update the PieceBTree document state cleanly.
        const targetEl = ev?.target as { closest?: (sel: string) => unknown } | null | undefined
        if (
          typeof targetEl?.closest === 'function' &&
          targetEl.closest('.mu-language-input, [data-inkiva-ui-chrome="true"], input, textarea')
        ) {
          return
        }
        const data = ev?.clipboardData
        if (!data || typeof data.getData !== 'function') return
        const plainText = data.getData('text/plain') ?? ''
        const html = data.getData('text/html') ?? ''
        if (!plainText && !html) return
        ev.preventDefault?.()
        this.paste({ plainText, ...(html ? { html } : {}) })
      })

      bindContainer('beforeinput', (raw) => {
        if (!this._readOnly) return
        ;(raw as { preventDefault?(): void } | null)?.preventDefault?.()
      })

      bindContainer('drop', (raw) => {
        if (!this._readOnly) return
        const ev = raw as { preventDefault?(): void; stopPropagation?(): void } | null
        ev?.preventDefault?.()
        ev?.stopPropagation?.()
      })

      if (canUseEditContext) {
        if (!container.getAttribute('tabindex')) {
          container.setAttribute('tabindex', '0')
        }
        const EditContextCtor = (globalThis as unknown as { EditContext: new () => EditContextLike })
          .EditContext
        const ec = new EditContextCtor()
        const ecContainer = container as DomElementLike & { editContext?: EditContextLike | null }
        ecContainer.editContext = ec
        this._ownedEditContext = ec
        this._editContextContainer = ecContainer
        this._imeBridge.attachEditContext(ec)
        // Also observe synthetic DOM composition events dispatched directly onto
        // rendered child blocks so non-EditContext IME harnesses remain safe.
        bindContainer('compositionstart', (raw) => {
          if (this._readOnly) {
            ;(raw as { preventDefault?(): void } | null)?.preventDefault?.()
            return
          }
          const target = (raw as { target?: unknown } | null)?.target
          // In EditContext mode, native composition events targeting container
          // are handled solely by the EditContext instance to avoid dual-track races.
          if (target === container) return
          const tab = this._activeTab
          if (tab && !this._imeBridge?.isComposing) {
            if (target && typeof target === 'object') {
              const g = globalThis as {
                getSelection?: () => { anchorNode?: unknown; anchorOffset?: number; isCollapsed?: boolean } | null
              }
              const domSel = typeof g.getSelection === 'function' ? g.getSelection() : null
              if (domSel?.anchorNode) {
                const mapped = resolveDomPointToDocPosition(container, domSel.anchorNode, domSel.anchorOffset ?? 0)
                if (mapped) {
                  tab.selection = makeCollapsedSelection(mapped, 'trailing')
                }
              }
            }
          }
          if (this._imeBridge && !this._imeBridge.isComposing) {
            this._imeBridge.handleCompositionStart()
          }
        })
        bindContainer('compositionend', (raw) => {
          if (this._readOnly) return
          const target = (raw as { target?: unknown } | null)?.target
          if (target === container) return
          const tab = this._activeTab
          if (!tab || !this._imeBridge) return
          const ev = raw as { data?: string }
          const data = typeof ev?.data === 'string' ? ev.data : ''
          if (!this._imeBridge.isComposing && data.length === 0) return
          if (!tab.activeComposition && data.length > 0) {
            this._imeBridge.handleCompositionEnd(data)
          }
        })
        if (this._activeTab?.selection) {
          this.syncEditContextFromSelection(this._activeTab, this._activeTab.selection)
        }
      } else {
        this._imeBridge.attachDomEvents(container)
      }
    }

    const gDoc = (globalThis as { document?: unknown }).document
    if (isDomEventTarget(gDoc)) {
      const onSelectionChange = (): void => {
        this.handleDomSelectionChange()
      }
      gDoc.addEventListener('selectionchange', onSelectionChange)
      this._selectionChangeTarget = gDoc
      this._selectionChangeHandler = onSelectionChange
    }
    this.syncReadOnlyState()
    this.attachResizeObservers(container)
  }

  getHighlightLayer(): VirtualHighlightLayer {
    return this._highlightLayer
  }

  registerCommand(spec: EditorCommandSpec): ExtensionDisposer {
    return this._extensions.registerCommand(spec)
  }

  registerKeymap(spec: KeymapBindingSpec): ExtensionDisposer {
    return this._extensions.registerKeymap(spec)
  }

  registerNodeView(provider: NodeViewProvider): ExtensionDisposer {
    return this._extensions.registerNodeView(provider)
  }

  registerHighlightProvider(provider: HighlightDecorationProvider): ExtensionDisposer {
    return this._extensions.registerHighlightProvider(provider)
  }

  registerBlockExtension(hook: BlockExtensionHook): ExtensionDisposer {
    return this._extensions.registerBlockExtension(hook)
  }

  executeCommand(commandId: string, args?: unknown): boolean {
    return this._extensions.executeCommand(commandId, this.createCommandContext(), args)
  }

  dispatchCommand(commandId: string, args?: unknown): boolean {
    return this.executeCommand(commandId, args)
  }

  getExtensionStats(): ExtensionRegistryStats {
    return this._extensions.stats()
  }

  private createCommandContext(): CommandContext {
    const tab = this._activeTab
    return {
      docVersion: tab?.tree.version ?? 0,
      selection: tab?.selection ?? null,
      replaceBlockText: (blockIndex, nextText) => this.replaceBlockText(blockIndex, nextText),
      applyBytePatch: (patch) => this.applyBytePatchFromCommand(patch),
      revealBlock: (index, opts) => this.revealBlock(index, opts)
    }
  }

  private applyBytePatchFromCommand(patch: {
    byteOffset: number
    deleteLength: number
    insertText: string
    isolate?: boolean
  }): void {
    const tab = this._activeTab
    if (!tab || this._readOnly) return
    const byteOffset = Math.max(0, Math.min(patch.byteOffset, tab.tree.byteLength))
    const deleteLength = Math.max(0, Math.min(patch.deleteLength, tab.tree.byteLength - byteOffset))
    const insertBytes = sharedTextEncoder.encode(patch.insertText)
    const isStructural =
      bytesContainNewline(insertBytes) ||
      rangeContainsNewline(tab.tree, byteOffset, byteOffset + deleteLength)

    const txRes = tab.history.apply(
      tab.tree,
      { byteOffset, deleteLength, insertBytes },
      { isolate: patch.isolate ?? true }
    )
    this.invalidateActiveTokenCache(tab)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, txRes.affectedRange)
    if (!isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blkId = tab.scanner.index.getBlockId(scanStats.startBlock)
      tab.blockVersions.set(blkId, (tab.blockVersions.get(blkId) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    this.syncHighlightLayer()
    this._lastUserInputAt = Date.now()
    this.emitContentChange(tab.tree.version, [byteOffset, byteOffset + insertBytes.byteLength])
  }

  getSelection(): DocSelectionRange | null {
    return this._activeTab?.selection ?? null
  }

  /**
   * Container-level focus + selection sync loop:
   * `revealBlock` -> `setSelection(collapsed(blockIndex, clampedOffset))` -> auto `syncEditContextFromSelection` -> `container.focus()`.
   * Never sets `contenteditable="true"` on virtualized child blocks in `EditContext` mode.
   */
  focusBlock(
    blockIndex: number,
    utf16Offset = 0
  ): { focused: boolean; blockId?: number; actualOffset?: number } {
    const tab = this._activeTab
    if (!tab) return { focused: false }
    if (!this.revealBlock(blockIndex, { viewportOffset: 24 })) {
      return { focused: false }
    }
    const blk = tab.scanner.index.getBlock(blockIndex)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const clampedOffset = Math.max(0, Math.min(utf16Offset, text.length))
    this._selectionActive = true
    this.setSelection(makeCollapsedSelection({ blockIndex, utf16Offset: clampedOffset }, 'trailing'))
    this._container?.focus?.()
    return {
      focused: true,
      blockId: blk.id,
      actualOffset: clampedOffset
    }
  }

  /**
   * Moves focus and EditContext selection safely into the first body line of a
   * fenced code block (e.g. when clicking a Mermaid/PlantUML preview to edit),
   * never onto offset 0 of the opening fence where typing would corrupt ```lang.
   */
  focusCodeBlockBody(
    openBlockIndex: number
  ): { focused: boolean; blockId?: number; actualOffset?: number } {
    const tab = this._activeTab
    if (!tab) return { focused: false }
    if (!this.revealBlock(openBlockIndex, { viewportOffset: 24 })) {
      return { focused: false }
    }
    let span = this.resolveFencedCodeSpan(tab, openBlockIndex)
    if (!span) {
      return this.focusBlock(openBlockIndex, 0)
    }
    if (span.bodyStart > span.bodyEnd && !this._readOnly) {
      const openBlk = tab.scanner.index.getBlock(span.openIndex)
      const openText = this.readBlockDisplayText(tab, openBlk.byteStart, openBlk.byteEnd)
      const insertPos = openBlk.utf16Start + openText.length
      this.applyGlobalTextEdit(tab, insertPos, 0, '\n', {
        isolate: true,
        nextCaretGlobalUtf16: insertPos + 1
      })
      span = this.resolveFencedCodeSpan(tab, openBlockIndex)
      if (!span) {
        return this.focusBlock(openBlockIndex, 0)
      }
    }
    const targetBlockIndex =
      span.bodyStart <= span.bodyEnd ? span.bodyStart : span.openIndex
    const targetBlk = tab.scanner.index.getBlock(targetBlockIndex)
    const targetText = this.readBlockDisplayText(tab, targetBlk.byteStart, targetBlk.byteEnd)
    const targetOffset = targetText.length

    this._selectionActive = true
    this.setSelection(
      makeCollapsedSelection({ blockIndex: targetBlockIndex, utf16Offset: targetOffset }, 'trailing')
    )

    // Keep Chromium DOM selection off stale blocks outside the code block so
    // container.focus() in EditContext mode cannot fire selectionchange and
    // clobber tab.selection back to an earlier paragraph or opening fence.
    const g = globalThis as {
      getSelection?: () => Selection | null
      document?: {
        createRange?: () => Range
        getSelection?: () => Selection | null
      }
    }
    const mountedRoot = this._mountedByIndex.get(span.openIndex)?.slot.rootEl as
      | (DomElementLike & { querySelector?: (sel: string) => Element | null })
      | undefined
    const codeBodyEl =
      typeof mountedRoot?.querySelector === 'function'
        ? mountedRoot.querySelector('.mu-codeblock-content')
        : null
    const prevSyncing = this._syncingDomSelection
    this._syncingDomSelection = true
    try {
      const domSel =
        typeof g.getSelection === 'function'
          ? g.getSelection()
          : typeof g.document?.getSelection === 'function'
            ? g.document.getSelection()
            : null
      if (
        codeBodyEl &&
        domSel &&
        typeof domSel.removeAllRanges === 'function' &&
        typeof domSel.addRange === 'function' &&
        typeof g.document?.createRange === 'function'
      ) {
        const r = g.document.createRange()
        r.selectNodeContents(codeBodyEl)
        r.collapse(false)
        domSel.removeAllRanges()
        domSel.addRange(r)
      }
      this._container?.focus?.()
    } catch {
      this._container?.focus?.()
    } finally {
      queueMicrotask(() => {
        this._syncingDomSelection = prevSyncing
      })
    }

    return {
      focused: true,
      blockId: targetBlk.id,
      actualOffset: targetOffset
    }
  }

  getSelectionMapper(): SelectionMapper<unknown> | null {
    return this._activeTab?.selectionMapper ?? null
  }

  setSelection(range: DocSelectionRange | null): void {
    const tab = this._activeTab
    if (!tab) return
    this._lastAutoReplace = null
    tab.selection = range
    if (range) {
      this._selectionActive = true
      const s = Math.min(range.anchor.utf16Offset, range.focus.utf16Offset)
      const e = range.anchor.blockIndex === range.focus.blockIndex
        ? Math.max(range.anchor.utf16Offset, range.focus.utf16Offset)
        : s
      this.updateActiveRevealForSelection(range.focus.blockIndex, s, e)
      this.syncActiveBlockClasses()
      this.emitSelectionChange(tab, range)
      this.syncEditContextFromSelection(tab, range)
      if (!this._imeBridge?.isComposing) {
        this.syncDomSelection(tab, range)
      } else if (this._imeBridge?.editContext && !this._readOnly) {
        this.syncEditContextBounds()
      }
    } else {
      this._selectionActive = false
      this.clearActiveBlockClasses()
    }
    this.syncHighlightLayer()
  }

  selectAll(): DocSelectionRange {
    const tab = this._activeTab
    const empty = makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 }, 'trailing')
    if (!tab || tab.scanner.index.count === 0) {
      return empty
    }
    const idx = tab.scanner.index
    const lastBlock = idx.count - 1
    const lastBlk = idx.getBlock(lastBlock)
    const lastLen = Math.max(0, lastBlk.utf16End - lastBlk.utf16Start)
    const range: DocSelectionRange = {
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: lastBlock, utf16Offset: lastLen },
      isCollapsed: lastBlock === 0 && lastLen === 0,
      affinity: 'trailing'
    }
    tab.selection = range
    this.emitSelectionChange(tab, range)
    this.syncDomSelection(tab, range)
    this.syncHighlightLayer()
    return range
  }

  private syncDomSelection(tab: InternalTabState, range: DocSelectionRange | null): void {
    const g = globalThis as {
      document?: {
        createRange?: () => {
          setStart(node: unknown, offset: number): void
          setEnd(node: unknown, offset: number): void
          collapse(toStart?: boolean): void
        }
        getSelection?: () => {
          removeAllRanges(): void
          addRange(r: unknown): void
        } | null
      }
      getSelection?: () => {
        removeAllRanges(): void
        addRange(r: unknown): void
      } | null
    }
    const doc = g.document
    const domSel =
      typeof g.getSelection === 'function'
        ? g.getSelection()
        : typeof doc?.getSelection === 'function'
          ? doc.getSelection()
          : null
    if (!doc || typeof doc.createRange !== 'function' || !domSel) return
    if (
      typeof domSel.removeAllRanges !== 'function' ||
      typeof domSel.addRange !== 'function'
    ) {
      return
    }
    if (!range) {
      try {
        domSel.removeAllRanges()
      } catch {
        // Ignore incomplete DOM Selection implementations
      }
      return
    }
    const forward = compareDocPositions(range.anchor, range.focus) <= 0
    const startPos = forward ? range.anchor : range.focus
    const endPos = forward ? range.focus : range.anchor

    const idx = tab.scanner.index
    if (
      startPos.blockIndex < idx.count &&
      idx.getBlockKind(startPos.blockIndex) === BlockKind.Table
    ) {
      // EditContext owns table input without mutating DOM Selection; in
      // plaintext-only mode keep the DOM caret aligned with the active cell.
      if (this._ownedEditContext || this._imeBridge?.editContext) {
        return
      }
      const span = this.resolveTableSpanContaining(tab, startPos.blockIndex)
      if (!span || startPos.blockIndex === span.startIndex + 1) return
      const tableEntry = this._mountedByIndex.get(span.startIndex)
      const tableEl = tableEntry?.groupEl ?? tableEntry?.slot.rootEl
      const q = (tableEl as (DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }) | undefined)?.querySelector
      if (!tableEl || typeof q !== 'function') return
      const resolveCell = (pos: DocPosition): { node: DomTextLike | DomElementLike; offset: number } | null => {
        if (pos.blockIndex < span.startIndex || pos.blockIndex > span.endIndex || pos.blockIndex === span.startIndex + 1) {
          return null
        }
        const row = pos.blockIndex === span.startIndex ? 0 : pos.blockIndex - span.startIndex - 1
        const blk = idx.getBlock(pos.blockIndex)
        const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        const ranges = parseTableCellRanges(lineText)
        if (ranges.length === 0) return null
        const col = Math.max(0, Math.min(locateTableCellAtOffset(lineText, pos.utf16Offset), ranges.length - 1))
        const cellContent = q.call(
          tableEl,
          `.mu-table-cell-content[data-table-row="${row}"][data-table-col="${col}"]`
        )
        if (!cellContent) return null
        const localOffset = Math.max(0, pos.utf16Offset - ranges[col].innerStart)
        return findDomBoundaryInElement(cellContent, localOffset)
      }
      const startBound = resolveCell(startPos)
      const endBound = range.isCollapsed ? startBound : resolveCell(endPos)
      if (!startBound || !endBound) return
      this._syncingDomSelection = true
      try {
        const domRange = doc.createRange()
        domRange.setStart(startBound.node, startBound.offset)
        if (range.isCollapsed) {
          domRange.collapse(true)
        } else {
          domRange.setEnd(endBound.node, endBound.offset)
        }
        domSel.removeAllRanges()
        domSel.addRange(domRange)
      } catch {
        // Ignore incomplete Range/Selection implementations
      } finally {
        this._syncingDomSelection = false
      }
      return
    }

    const toDomLocalOffset = (el: DomElementLike, offset: number): number => {
      const rawBase = el.getAttribute?.('data-content-offset')
      const baseOff = rawBase !== null && rawBase !== undefined ? Number.parseInt(rawBase, 10) : 0
      return Number.isInteger(baseOff) && baseOff > 0
        ? Math.max(0, offset - baseOff)
        : Math.max(0, offset)
    }

    const resolveGroupedBlockTarget = (
      targetBlockIndex: number,
      targetOffset: number
    ): { el: DomElementLike; offset: number } | null => {
      for (const [mountedIdx, entry] of this._mountedByIndex) {
        const root = entry.groupEl ?? entry.slot.rootEl
        if (mountedIdx > targetBlockIndex) continue
        const fencedEndAttr = root.getAttribute?.('data-fenced-end')
        const fencedEnd = fencedEndAttr !== null && fencedEndAttr !== undefined ? Number(fencedEndAttr) : NaN
        if (Number.isInteger(fencedEnd) && targetBlockIndex <= fencedEnd) {
          const q = (root as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
          const codeBodyEl =
            targetBlockIndex > mountedIdx && typeof q === 'function'
              ? q.call(root, '.mu-codeblock-content')
              : null
          if (codeBodyEl) {
            const span = this.resolveFencedCodeSpan(tab, mountedIdx)
            let bodyOffset = targetOffset
            if (span && span.bodyStart <= span.bodyEnd && targetBlockIndex >= span.bodyStart) {
              if (targetBlockIndex > span.bodyEnd) {
                bodyOffset = span.bodyText.length
              } else {
                let prefixLen = 0
                for (let j = span.bodyStart; j < targetBlockIndex; j++) {
                  const b = idx.getBlock(j)
                  prefixLen += this.readBlockDisplayText(tab, b.byteStart, b.byteEnd).length + 1
                }
                bodyOffset = prefixLen + targetOffset
              }
            }
            return { el: codeBodyEl, offset: bodyOffset }
          }
          return { el: root, offset: targetOffset }
        }
        const lineGroupEndAttr =
          root.getAttribute?.('data-math-group-end') ??
          root.getAttribute?.('data-html-group-end')
        const lineGroupEnd =
          lineGroupEndAttr !== null && lineGroupEndAttr !== undefined ? Number(lineGroupEndAttr) : NaN
        if (Number.isInteger(lineGroupEnd) && targetBlockIndex <= lineGroupEnd) {
          let groupOffset = Math.max(0, targetOffset)
          for (let j = mountedIdx; j < targetBlockIndex && j < idx.count; j++) {
            const b = idx.getBlock(j)
            groupOffset += this.readBlockDisplayText(tab, b.byteStart, b.byteEnd).length + 1
          }
          return { el: root, offset: groupOffset }
        }
        const groupEndAttr =
          root.getAttribute?.('data-list-group-end') ??
          root.getAttribute?.('data-callout-group-end')
        const groupEnd = groupEndAttr !== null && groupEndAttr !== undefined ? Number(groupEndAttr) : NaN
        if (!Number.isInteger(groupEnd) || targetBlockIndex > groupEnd) continue
        const q = (root as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
        if (typeof q === 'function') {
          const matched = q.call(root, `[data-block-index="${targetBlockIndex}"]`)
          if (matched) {
            return { el: matched, offset: toDomLocalOffset(matched, targetOffset) }
          }
        }
      }
      return null
    }

    const resolveDirectTarget = (
      entry: { slot: DomBlockSlot; groupEl?: DomElementLike | null },
      targetBlockIndex: number,
      targetOffset: number
    ): { el: DomElementLike; offset: number } => {
      const root = entry.groupEl ?? entry.slot.rootEl
      const hasNestedBlocks =
        root.getAttribute?.('data-list-group-end') != null ||
        root.getAttribute?.('data-callout-group-end') != null
      if (hasNestedBlocks) {
        const q = (root as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
        const matched = typeof q === 'function' ? q.call(root, `[data-block-index="${targetBlockIndex}"]`) : null
        if (matched) {
          return { el: matched, offset: toDomLocalOffset(matched, targetOffset) }
        }
      }
      return { el: root, offset: toDomLocalOffset(root, targetOffset) }
    }

    let startRoot: DomElementLike | null
    let startOffset = startPos.utf16Offset
    const directStart = this._mountedByIndex.get(startPos.blockIndex)
    if (directStart) {
      const resolvedStart = resolveDirectTarget(directStart, startPos.blockIndex, startOffset)
      startRoot = resolvedStart.el
      startOffset = resolvedStart.offset
    } else {
      const groupedStart = resolveGroupedBlockTarget(startPos.blockIndex, startPos.utf16Offset)
      startRoot = groupedStart?.el ?? null
      if (groupedStart) startOffset = groupedStart.offset
    }
    if (!startRoot && this._mountedByIndex.size > 0) {
      let minIdx = Infinity
      for (const idx of this._mountedByIndex.keys()) {
        if (idx < minIdx) minIdx = idx
      }
      const fallback = this._mountedByIndex.get(minIdx)
      startRoot = fallback ? (fallback.groupEl ?? fallback.slot.rootEl) : null
      startOffset = 0
    }

    let endRoot: DomElementLike | null
    let endOffset = endPos.utf16Offset
    const directEnd = this._mountedByIndex.get(endPos.blockIndex)
    if (directEnd) {
      const resolvedEnd = resolveDirectTarget(directEnd, endPos.blockIndex, endOffset)
      endRoot = resolvedEnd.el
      endOffset = resolvedEnd.offset
    } else {
      const groupedEnd = resolveGroupedBlockTarget(endPos.blockIndex, endPos.utf16Offset)
      endRoot = groupedEnd?.el ?? null
      if (groupedEnd) endOffset = groupedEnd.offset
    }
    if (!endRoot && this._mountedByIndex.size > 0) {
      let maxIdx = -1
      for (const idx of this._mountedByIndex.keys()) {
        if (idx > maxIdx) maxIdx = idx
      }
      const fallback = this._mountedByIndex.get(maxIdx)
      endRoot = fallback ? (fallback.groupEl ?? fallback.slot.rootEl) : null
      endOffset = fallback?.text.length ?? 0
    }
    if (!startRoot || !endRoot) return
    // In EditContext mode, never place a collapsed DOM Range inside a fenced code block's
    // empty .mu-language-input: Chromium emits an async selectionchange at offset 0 that
    // resets the caret before ``` when typing ```js.
    if (
      range.isCollapsed &&
      this._imeBridge?.editContext &&
      startRoot.getAttribute?.('data-fenced-end') !== null
    ) {
      return
    }

    const startBound = findDomBoundaryInElement(startRoot, startOffset)
    const endBound = findDomBoundaryInElement(endRoot, endOffset)
    const syncEpoch = ++this._syncingDomSelectionEpoch
    this._syncingDomSelection = true
    try {
      const domRange = doc.createRange()
      domRange.setStart(startBound.node, startBound.offset)
      if (range.isCollapsed) {
        domRange.collapse(true)
      } else {
        domRange.setEnd(endBound.node, endBound.offset)
      }
      domSel.removeAllRanges()
      domSel.addRange(domRange)
    } catch {
      // Ignore incomplete Range/Selection implementations
    } finally {
      if (this._imeBridge?.editContext && this._editContextSelectionGuard) {
        queueMicrotask(() => {
          if (this._syncingDomSelectionEpoch === syncEpoch) {
            this._syncingDomSelection = false
          }
        })
      } else {
        this._syncingDomSelection = false
      }
    }
  }

  private handleDomSelectionChange(): void {
    if (this._syncingDomSelection || this._imeBridge?.isComposing) return
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container) return
    const g = globalThis as {
      document?: {
        getSelection?: () => {
          rangeCount?: number
          anchorNode?: unknown
          anchorOffset?: number
          focusNode?: unknown
          focusOffset?: number
        } | null
      }
      getSelection?: () => {
        rangeCount?: number
        anchorNode?: unknown
        anchorOffset?: number
        focusNode?: unknown
        focusOffset?: number
      } | null
    }
    const domSel =
      typeof g.getSelection === 'function'
        ? g.getSelection()
        : typeof g.document?.getSelection === 'function'
          ? g.document.getSelection()
          : null
    if (!domSel || (domSel.rangeCount ?? 0) === 0 || !domSel.anchorNode || !domSel.focusNode) {
      return
    }
    if (
      this._imeBridge?.editContext &&
      !this._pointerDownActive &&
      this._editContextSelectionGuard &&
      domSel.anchorNode === domSel.focusNode &&
      (domSel.anchorOffset ?? 0) === (domSel.focusOffset ?? 0)
    ) {
      return
    }
    const anchor = resolveDomPointToDocPosition(
      container,
      domSel.anchorNode,
      domSel.anchorOffset ?? 0
    )
    const focus = resolveDomPointToDocPosition(
      container,
      domSel.focusNode,
      domSel.focusOffset ?? 0
    )
    if (!anchor || !focus) return
    if (
      this._mountedByIndex.get(anchor.blockIndex)?.slot.rootEl.getAttribute('data-fenced-end') !== null &&
      this._mountedByIndex.get(anchor.blockIndex) !== undefined
    ) {
      return
    }
    if (
      this._mountedByIndex.get(focus.blockIndex)?.slot.rootEl.getAttribute('data-fenced-end') !== null &&
      this._mountedByIndex.get(focus.blockIndex) !== undefined
    ) {
      return
    }
    const idx = tab.scanner.index
    if (anchor.blockIndex >= idx.count || focus.blockIndex >= idx.count) return
    const anchorBlk = idx.getBlock(anchor.blockIndex)
    const focusBlk = idx.getBlock(focus.blockIndex)
    let anchorOff = Math.max(0, Math.min(anchor.utf16Offset, anchorBlk.utf16End - anchorBlk.utf16Start))
    let focusOff = Math.max(0, Math.min(focus.utf16Offset, focusBlk.utf16End - focusBlk.utf16Start))
    if (anchorBlk.kind !== BlockKind.HtmlBlock && anchorBlk.kind !== BlockKind.Code) {
      anchorOff = clampOffsetOutsideEmptyAnchors(
        this.readBlockDisplayText(tab, anchorBlk.byteStart, anchorBlk.byteEnd),
        anchorOff,
        'right'
      )
    }
    if (focusBlk.kind !== BlockKind.HtmlBlock && focusBlk.kind !== BlockKind.Code) {
      focusOff = clampOffsetOutsideEmptyAnchors(
        this.readBlockDisplayText(tab, focusBlk.byteStart, focusBlk.byteEnd),
        focusOff,
        'right'
      )
    }
    const clampedAnchor: DocPosition = {
      blockIndex: anchor.blockIndex,
      utf16Offset: anchorOff
    }
    const clampedFocus: DocPosition = {
      blockIndex: focus.blockIndex,
      utf16Offset: focusOff
    }
    const prev = tab.selection
    if (
      prev &&
      prev.anchor.blockIndex === clampedAnchor.blockIndex &&
      prev.anchor.utf16Offset === clampedAnchor.utf16Offset &&
      prev.focus.blockIndex === clampedFocus.blockIndex &&
      prev.focus.utf16Offset === clampedFocus.utf16Offset
    ) {
      return
    }
    const nextRange: DocSelectionRange = {
      anchor: clampedAnchor,
      focus: clampedFocus,
      isCollapsed:
        clampedAnchor.blockIndex === clampedFocus.blockIndex &&
        clampedAnchor.utf16Offset === clampedFocus.utf16Offset,
      affinity: 'trailing'
    }
    tab.selection = nextRange
    this.emitSelectionChange(tab, nextRange)
    this.syncEditContextFromSelection(tab, nextRange)
    this.syncHighlightLayer()
  }

  cutSelection(): string {
    const tab = this._activeTab
    if (!tab || this._readOnly) return ''
    const sel = tab.selection
    if (!sel || sel.isCollapsed) return ''
    const selected = this.getSelectedText()
    if (!selected) return ''
    const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
    const startPos = forward ? sel.anchor : sel.focus
    const endPos = forward ? sel.focus : sel.anchor
    const startGlobal = tab.selectionMapper.docPositionToGlobal(startPos)
    const endGlobal = tab.selectionMapper.docPositionToGlobal(endPos)
    if (endGlobal <= startGlobal) return ''
    this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, '', { isolate: true })
    return selected
  }

  getSelectedText(): string {
    const tab = this._activeTab
    const sel = tab?.selection
    if (!tab || !sel || sel.isCollapsed) return ''
    const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
    const startPos = forward ? sel.anchor : sel.focus
    const endPos = forward ? sel.focus : sel.anchor
    const startGlobal = tab.selectionMapper.docPositionToGlobal(startPos)
    const endGlobal = tab.selectionMapper.docPositionToGlobal(endPos)
    if (endGlobal <= startGlobal) return ''
    const startByte = tab.tree.utf16ToByte(startGlobal)
    const endByte = tab.tree.utf16ToByte(endGlobal)
    return sharedTextDecoder.decode(tab.tree.readSlice(startByte, endByte))
  }

  getActiveRevealTokens(blockIndex: number): FlatTokenBuffer | null {
    const tab = this._activeTab
    if (!tab || tab.activeTokenBlockIndex !== blockIndex) return null
    const blk = blockIndex >= 0 && blockIndex < tab.scanner.index.count
      ? tab.scanner.index.getBlock(blockIndex)
      : null
    if (!blk) return null
    return tab.tokenPool.get(blk.id) ?? null
  }

  /**
   * Flips `TokenFlag.ActiveReveal` flags for syntax marks overlapping `[selStart, selEnd]`
   * while preserving logical `DocPosition` and re-anchoring `OffsetMap`/segments with zero drift.
   */
  updateActiveRevealForSelection(blockIndex: number, selStart: number, selEnd: number): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const blk = idx.getBlock(blockIndex)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)

    let tokens = tab.tokenPool.get(blk.id)
    const needsRescan =
      !tokens || tab.activeTokenBlockIndex !== blockIndex || tab.activeTokenText !== text
    if (needsRescan) {
      if (tab.activeTokenBlockIndex !== blockIndex && tab.activeTokenBlockIndex >= 0 && tab.activeTokenBlockIndex < idx.count) {
        const prevBlk = idx.getBlock(tab.activeTokenBlockIndex)
        tab.tokenPool.release(prevBlk.id)
      }
      tokens = tab.tokenPool.acquire(blk.id)
      scanInlineTokens(text, tokens, this.getInlineScanOptions())
      tab.activeTokenBlockIndex = blockIndex
      tab.activeTokenText = text
      tab.activeTokenSegments = null
    }
    if (!tokens) return false

    const changed = updateActiveRevealFlags(tokens, selStart, selEnd)
    if (changed || !tab.activeTokenSegments) {
      tab.activeTokenSegments = buildSegmentsFromTokens(text, tokens, tab.activeTokenSegments)
      const mounted = this._mountedByIndex.get(blockIndex)
      if (mounted) {
        let hasReveal = false
        for (let i = 0; i < tokens.count; i++) {
          const flags = unpackTokenFlags(tokens.data[i * TOKEN_STRIDE])
          if ((flags & TokenFlag.ActiveReveal) !== 0) {
            hasReveal = true
            break
          }
        }
        mounted.slot.rootEl.setAttribute('data-syntax-revealed', hasReveal ? 'true' : 'false')
      }
    }
    return changed
  }

  private clampGlobalOffsetOutsideEmptyAnchors(
    tab: InternalTabState,
    globalUtf16: number,
    bias: 'left' | 'right' = 'right'
  ): number {
    const guardPos = tab.selectionMapper.globalToDocPosition(globalUtf16)
    const gIdx = tab.scanner.index
    if (guardPos.blockIndex >= 0 && guardPos.blockIndex < gIdx.count) {
      const gBlk = gIdx.getBlock(guardPos.blockIndex)
      if (gBlk.kind !== BlockKind.HtmlBlock && gBlk.kind !== BlockKind.Code) {
        const gText = this.readBlockDisplayText(tab, gBlk.byteStart, gBlk.byteEnd)
        const localOff = Math.max(0, Math.min(globalUtf16 - gBlk.utf16Start, gText.length))
        const safeLocal = clampOffsetOutsideEmptyAnchors(gText, localOff, bias)
        if (safeLocal !== localOff) {
          return gBlk.utf16Start + safeLocal
        }
      }
    }
    return globalUtf16
  }

  insertTextAtSelection(text: string, options?: EditorTextEditOptions): void {
    const tab = this._activeTab
    if (!tab || this._readOnly) return
    const sel = tab.selection ?? makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 })
    const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
    const startPos = forward ? sel.anchor : sel.focus
    const endPos = forward ? sel.focus : sel.anchor
    let startGlobal = tab.selectionMapper.docPositionToGlobal(startPos)
    let endGlobal = tab.selectionMapper.docPositionToGlobal(endPos)
    if (startGlobal === endGlobal) {
      startGlobal = this.clampGlobalOffsetOutsideEmptyAnchors(tab, startGlobal, 'right')
      endGlobal = startGlobal
    }
    this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, text, {
      timestampMs: options?.timestampMs,
      isolate: options?.isolate,
      coalesceWindowMs: options?.coalesceWindowMs,
      origin: options?.origin,
      undoGroupId: options?.undoGroupId,
      undoLabel: options?.undoLabel
    })
  }

  paste(input: EditorPasteInput): PasteResult | null {
    const tab = this._activeTab
    if (!tab || this._readOnly) return null
    if (this._imeBridge?.isComposing) {
      this._imeBridge.handleCompositionCancel()
    }
    const sel = tab.selection ?? makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 })
    const idx = tab.scanner.index
    const focusBlock = idx.count > 0 ? Math.max(0, Math.min(sel.focus.blockIndex, idx.count - 1)) : 0
    const targetBlockKind = idx.count > 0 ? idx.getBlockKind(focusBlock) : BlockKind.Paragraph
    const lineEnding = detectDocumentLineEnding(tab.tree)

    const result = this._pastePreprocessor.process({
      plainText: input.plainText,
      html: input.html,
      lineEnding,
      targetBlockKind
    })

    const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
    const startPos = forward ? sel.anchor : sel.focus
    const endPos = forward ? sel.focus : sel.anchor
    const startGlobal = tab.selectionMapper.docPositionToGlobal(startPos)
    const endGlobal = tab.selectionMapper.docPositionToGlobal(endPos)

    this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, result.markdown, {
      isolate: true
    })
    return result
  }

  private handleContainerClick(raw: unknown): void {
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container || this._imeBridge?.isComposing) return

    const g = globalThis as {
      getSelection?: () => { isCollapsed?: boolean; anchorNode?: unknown; anchorOffset?: number; toString(): string } | null
    }
    const domSel = typeof g.getSelection === 'function' ? g.getSelection() : null
    if (domSel && domSel.isCollapsed === false && domSel.toString().length > 0) {
      return
    }

    const idx = tab.scanner.index
    if (idx.count === 0) {
      container.focus?.()
      return
    }

    let target = (raw as { target?: unknown } | null)?.target as
      | (Partial<DomElementLike> & { parentElement?: unknown })
      | null
      | undefined
    let isCheckboxClick = false
    let isCodeBodyClick = false
    let isCodeSurfaceClick = false
    let isExcludedCodeChrome = false
    let calloutToggleEl: (Partial<DomElementLike> & { parentElement?: unknown }) | null = null
    let footnoteBacklinkId: string | null = null
    let codeBodyEl: (Partial<DomElementLike> & { parentElement?: unknown }) | null = null
    let tableCellPos: TableCellPosition | null = null
    let matchedBlockIndex: number | null = null
    while (target && target !== container) {
      if (typeof target.getAttribute === 'function') {
        const previewCls = target.getAttribute('class') ?? ''
        const previewTokens = previewCls.split(/\s+/)
        if (previewTokens.includes('mu-diagram-preview')) {
          return
        }
        if (previewTokens.includes('mu-math-preview')) {
          let ancestor: (Partial<DomElementLike> & { parentElement?: unknown }) | null =
            (target.parentElement as (Partial<DomElementLike> & { parentElement?: unknown }) | null) ?? null
          while (ancestor && ancestor !== container) {
            if (typeof ancestor.getAttribute === 'function') {
              const ancTokens = (ancestor.getAttribute('class') ?? '').split(/\s+/)
              if (ancTokens.includes('mu-math-block')) {
                if (ancTokens.includes('mu-active')) {
                  return
                }
                break
              }
            }
            ancestor = (ancestor.parentElement as (Partial<DomElementLike> & { parentElement?: unknown }) | null) ?? null
          }
        }
      }
      if (!isCheckboxClick && isTaskCheckboxElement(target)) {
        isCheckboxClick = true
      }
      if (!calloutToggleEl && typeof target.getAttribute === 'function') {
        const cls = target.getAttribute('class') ?? ''
        if (cls.split(/\s+/).includes('mu-callout-toggle')) {
          calloutToggleEl = target
        }
      }
      if (!footnoteBacklinkId && typeof target.getAttribute === 'function') {
        const fnBack = target.getAttribute('data-footnote-backlink')
        if (fnBack) {
          footnoteBacklinkId = fnBack
        }
      }
      if (typeof target.getAttribute === 'function') {
        const clsTokens = (target.getAttribute('class') ?? '').split(/\s+/)
        if (
          clsTokens.includes('mu-code-header') ||
          clsTokens.includes('mu-language-input') ||
          clsTokens.includes('mu-diagram-preview') ||
          target.getAttribute('data-inkiva-ui-chrome') === 'true'
        ) {
          isExcludedCodeChrome = true
        }
        if (!isCodeBodyClick && !isExcludedCodeChrome) {
          if (
            target.getAttribute('data-code-body') === 'true' ||
            clsTokens.includes('mu-codeblock-content')
          ) {
            isCodeBodyClick = true
            codeBodyEl = target
          } else if (
            clsTokens.includes('mu-code') ||
            target.getAttribute('data-fenced-end') !== null
          ) {
            isCodeSurfaceClick = true
          }
        }
      }
      if (!tableCellPos && typeof target.getAttribute === 'function') {
        const rowAttr = target.getAttribute('data-table-row')
        const colAttr = target.getAttribute('data-table-col')
        if (rowAttr !== null && colAttr !== null) {
          const r = Number.parseInt(rowAttr, 10)
          const c = Number.parseInt(colAttr, 10)
          if (Number.isFinite(r) && Number.isFinite(c) && r >= 0 && c >= 0) {
            tableCellPos = { row: r, col: c }
          }
        }
      }
      if (typeof target.getAttribute === 'function') {
        const attr = target.getAttribute('data-block-index')
        if (attr !== null) {
          const parsed = Number.parseInt(attr, 10)
          if (Number.isFinite(parsed)) {
            matchedBlockIndex = Math.max(0, Math.min(parsed, idx.count - 1))
            break
          }
        }
      }
      target = (target.parentElement as (Partial<DomElementLike> & { parentElement?: unknown }) | null) ?? null
    }

    if (calloutToggleEl && matchedBlockIndex !== null) {
      this.toggleCalloutFold(matchedBlockIndex, calloutToggleEl as DomElementLike)
      return
    }

    if (footnoteBacklinkId) {
      this.jumpToFootnoteReference(footnoteBacklinkId)
      return
    }

    if (isCheckboxClick && matchedBlockIndex !== null) {
      this.toggleTaskCheckbox(matchedBlockIndex)
      return
    }

    if (tableCellPos && matchedBlockIndex !== null) {
      const span = this.resolveTableSpanContaining(tab, matchedBlockIndex)
      if (span) {
        this.focusTableCell(span.startIndex, tableCellPos.row, tableCellPos.col, true)
        container.focus?.()
        return
      }
    }

    if ((isCodeBodyClick || (isCodeSurfaceClick && !isExcludedCodeChrome)) && matchedBlockIndex !== null) {
      let span = this.resolveFencedCodeSpan(tab, matchedBlockIndex)
      if (span) {
        if (span.bodyStart > span.bodyEnd && !this._readOnly) {
          const openBlk = idx.getBlock(span.openIndex)
          const openText = this.readBlockDisplayText(tab, openBlk.byteStart, openBlk.byteEnd)
          const insertPos = openBlk.utf16Start + openText.length
          this.applyGlobalTextEdit(tab, insertPos, 0, '\n', {
            isolate: true,
            nextCaretGlobalUtf16: insertPos + 1
          })
          span = this.resolveFencedCodeSpan(tab, matchedBlockIndex)
        }
        if (span && span.bodyStart <= span.bodyEnd) {
          if (!codeBodyEl) {
            const mountedRoot = this._mountedByIndex.get(span.openIndex)?.slot.rootEl as
              | (DomElementLike & { querySelector?: (sel: string) => Element | null })
              | undefined
            if (typeof mountedRoot?.querySelector === 'function') {
              codeBodyEl = mountedRoot.querySelector('.mu-codeblock-content') as
                | (Partial<DomElementLike> & { firstChild?: unknown })
                | null
            }
          }
          let targetBlockIndex = span.bodyEnd
          const endBlk = idx.getBlock(span.bodyEnd)
          let targetOffset = this.readBlockDisplayText(tab, endBlk.byteStart, endBlk.byteEnd).length
          if (
            domSel &&
            domSel.isCollapsed === true &&
            typeof domSel.anchorOffset === 'number' &&
            domSel.anchorNode &&
            codeBodyEl &&
            (codeBodyEl.firstChild === domSel.anchorNode || codeBodyEl === domSel.anchorNode)
          ) {
            let remaining = Math.max(0, domSel.anchorOffset)
            for (let j = span.bodyStart; j <= span.bodyEnd; j++) {
              const b = idx.getBlock(j)
              const len = this.readBlockDisplayText(tab, b.byteStart, b.byteEnd).length
              if (remaining <= len || j === span.bodyEnd) {
                targetBlockIndex = j
                targetOffset = Math.min(remaining, len)
                break
              }
              remaining -= len + 1
            }
          }
          this.setSelection(makeCollapsedSelection({ blockIndex: targetBlockIndex, utf16Offset: targetOffset }, 'trailing'))
          // Prevent container.focus() in EditContext mode from leaving a stale
          // DOM selection at block 0 (<h1>) that would fire selectionchange and
          // clobber tab.selection back to the top of the document.
          const prevSyncing = this._syncingDomSelection
          this._syncingDomSelection = true
          try {
            if (
              codeBodyEl &&
              typeof g.getSelection === 'function' &&
              typeof document !== 'undefined' &&
              typeof document.createRange === 'function'
            ) {
              const codeSel = g.getSelection() as (Selection | null)
              if (codeSel) {
                const r = document.createRange()
                r.selectNodeContents(codeBodyEl as unknown as Node)
                r.collapse(false)
                codeSel.removeAllRanges()
                codeSel.addRange(r)
              }
            }
            container.focus?.()
          } catch {
            container.focus?.()
          } finally {
            queueMicrotask(() => {
              this._syncingDomSelection = prevSyncing
            })
          }
          return
        }
      }
    }

    let blockIndex: number
    if (matchedBlockIndex !== null) {
      blockIndex = matchedBlockIndex
    } else if (tab.scanner.progress.complete) {
      blockIndex = idx.count - 1
      const lastBlk = idx.getBlock(blockIndex)
      if (
        !this._readOnly &&
        (lastBlk.kind === BlockKind.Table ||
          lastBlk.kind === BlockKind.Code ||
          lastBlk.kind === BlockKind.MathBlock ||
          lastBlk.kind === BlockKind.ThematicBreak ||
          lastBlk.kind === BlockKind.HtmlBlock)
      ) {
        const lastText = this.readBlockDisplayText(tab, lastBlk.byteStart, lastBlk.byteEnd)
        const insertPos = lastBlk.utf16Start + lastText.length
        this.applyGlobalTextEdit(tab, insertPos, 0, '\n', {
          isolate: true,
          nextCaretGlobalUtf16: insertPos + 1
        })
        container.focus?.()
        return
      }
    } else {
      let lastMounted = 0
      for (const mountedIdx of this._mountedByIndex.keys()) {
        if (mountedIdx > lastMounted) lastMounted = mountedIdx
      }
      blockIndex = Math.min(lastMounted, idx.count - 1)
    }

    const blk = idx.getBlock(blockIndex)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    let utf16Offset = text.length
    if (
      matchedBlockIndex !== null &&
      domSel &&
      domSel.isCollapsed === true &&
      typeof domSel.anchorOffset === 'number' &&
      domSel.anchorNode
    ) {
      const mounted = this._mountedByIndex.get(blockIndex)
      if (
        typeof (domSel.anchorNode as { data?: unknown }).data === 'string' &&
        mounted &&
        mounted.slot.rootEl.firstChild === domSel.anchorNode
      ) {
        const nodeData = (domSel.anchorNode as { data: string }).data
        utf16Offset = snapToCharBoundary(
          text,
          Math.max(0, Math.min(domSel.anchorOffset, Math.min(nodeData.length, text.length))),
          'trailing'
        )
      } else {
        const resolved = resolveDomPointToDocPosition(container, domSel.anchorNode, domSel.anchorOffset)
        if (resolved) {
          if (resolved.blockIndex === blockIndex) {
            utf16Offset = snapToCharBoundary(
              text,
              Math.max(0, Math.min(resolved.utf16Offset, text.length)),
              'trailing'
            )
          } else if (blk.kind === BlockKind.MathBlock || blk.kind === BlockKind.HtmlBlock) {
            const groupSpan =
              blk.kind === BlockKind.MathBlock
                ? this.resolveMathGroupSpan(tab, blockIndex)
                : this.resolveHtmlGroupSpan(tab, blockIndex)
            if (groupSpan && resolved.blockIndex >= groupSpan.startIndex && resolved.blockIndex <= groupSpan.endIndex) {
              blockIndex = resolved.blockIndex
              const resolvedBlk = idx.getBlock(blockIndex)
              const resolvedText = this.readBlockDisplayText(tab, resolvedBlk.byteStart, resolvedBlk.byteEnd)
              utf16Offset = snapToCharBoundary(
                resolvedText,
                Math.max(0, Math.min(resolved.utf16Offset, resolvedText.length)),
                'trailing'
              )
            }
          }
        }
      }
    }

    this.setSelection(makeCollapsedSelection({ blockIndex, utf16Offset }, 'trailing'))
    container.focus?.()
  }

  private applyCaretTarget(
    tab: InternalTabState,
    target: DocPosition,
    affinity: 'leading' | 'trailing',
    extend: boolean
  ): void {
    let resolvedTarget = target
    const idx = tab.scanner.index
    if (target.blockIndex >= 0 && target.blockIndex < idx.count) {
      const blk = idx.getBlock(target.blockIndex)
      if (blk.kind !== BlockKind.HtmlBlock && blk.kind !== BlockKind.Code) {
        const blkText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        const safeOffset = clampOffsetOutsideEmptyAnchors(
          blkText,
          target.utf16Offset,
          affinity === 'leading' ? 'left' : 'right'
        )
        if (safeOffset !== target.utf16Offset) {
          resolvedTarget = { blockIndex: target.blockIndex, utf16Offset: safeOffset }
        }
      }
    }
    if (!extend) {
      this.setSelection(makeCollapsedSelection(resolvedTarget, affinity))
      return
    }
    const anchor = tab.selection?.anchor ?? resolvedTarget
    this.setSelection({
      anchor,
      focus: resolvedTarget,
      isCollapsed: compareDocPositions(anchor, resolvedTarget) === 0,
      affinity
    })
  }

  private moveCaretToDocumentEdge(
    tab: InternalTabState,
    edge: 'start' | 'end',
    extend: boolean
  ): void {
    const idx = tab.scanner.index
    if (idx.count === 0) return
    let targetBlock = 0
    let targetOffset = 0
    if (edge === 'end') {
      targetBlock = idx.count - 1
      while (targetBlock > 0 && idx.getBlockKind(targetBlock) === BlockKind.Blank) {
        targetBlock--
      }
      targetOffset = Math.max(0, idx.getBlockUtf16End(targetBlock) - idx.getBlockUtf16Start(targetBlock))
      tab.scrollTop = Math.max(0, idx.totalHeight - this._viewportHeight)
    } else {
      tab.scrollTop = 0
    }
    this.renderViewport()
    if (this._container && 'scrollTop' in this._container) {
      const scrollEl = this._container as DomElementLike & { scrollTop?: number }
      scrollEl.scrollTop = tab.scrollTop
    }
    this.applyCaretTarget(
      tab,
      { blockIndex: targetBlock, utf16Offset: targetOffset },
      edge === 'start' ? 'leading' : 'trailing',
      extend
    )
  }

  private moveCaretToLineEdge(
    tab: InternalTabState,
    edge: 'start' | 'end',
    extend: boolean
  ): void {
    const idx = tab.scanner.index
    if (idx.count === 0) return
    const blkIdx = Math.max(0, Math.min(tab.selection?.focus.blockIndex ?? 0, idx.count - 1))
    const blk = idx.getBlock(blkIdx)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    if (blk.kind === BlockKind.Table) {
      const ranges = parseTableCellRanges(text)
      if (ranges.length > 0) {
        const curOff = tab.selection?.focus.utf16Offset ?? 0
        const colIdx = locateTableCellAtOffset(text, curOff)
        const cellRange = ranges[Math.max(0, Math.min(colIdx, ranges.length - 1))]
        const targetOff = edge === 'start' ? cellRange.innerStart : cellRange.innerEnd
        this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: targetOff }, edge === 'start' ? 'leading' : 'trailing', extend)
        return
      }
    }
    if (edge === 'start') {
      this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: 0 }, 'leading', extend)
      return
    }
    this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: text.length }, 'trailing', extend)
  }

  private findClosingInlineMarkerEnd(
    text: string,
    offset: number,
    blockKind: BlockKind
  ): number | null {
    if (
      blockKind === BlockKind.Code ||
      blockKind === BlockKind.HtmlBlock ||
      offset < 0 ||
      offset >= text.length
    ) {
      return null
    }
    const tokenBuf = createFlatTokenBuffer(Math.max(16, text.length))
    scanInlineTokens(text, tokenBuf, this.getInlineScanOptions())
    const data = tokenBuf.data
    let cursor = offset
    let advanced = false
    let progressed = true
    while (progressed && cursor < text.length) {
      progressed = false
      for (let i = 0; i < tokenBuf.count; i++) {
        const base = i * TOKEN_STRIDE
        const flags = unpackTokenFlags(data[base])
        if ((flags & TokenFlag.CloseMark) === 0 || (flags & TokenFlag.HiddenSyntax) === 0) continue
        const s = data[base + 1]
        const e = data[base + 2]
        if (cursor >= s && cursor < e) {
          cursor = e
          advanced = true
          progressed = true
          break
        }
      }
      if (!progressed && text.charCodeAt(cursor) === 0x3c) {
        const closeTagMatch = /^<\/(?:u|sub|sup|mark|b|i|s|em|strong|code)>/i.exec(text.slice(cursor))
        if (closeTagMatch) {
          cursor += closeTagMatch[0].length
          advanced = true
          progressed = true
        }
      }
    }
    return advanced ? cursor : null
  }

  private moveCaretHorizontal(
    tab: InternalTabState,
    direction: 'left' | 'right',
    extend = false
  ): void {
    const idx = tab.scanner.index
    if (idx.count === 0) return
    const sel = tab.selection ?? makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 })
    if (!extend && !sel.isCollapsed) {
      const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
      const edge = direction === 'left'
        ? (forward ? sel.anchor : sel.focus)
        : (forward ? sel.focus : sel.anchor)
      if (direction === 'right' && edge.blockIndex < idx.count) {
        const edgeBlk = idx.getBlock(edge.blockIndex)
        const edgeText = this.readBlockDisplayText(tab, edgeBlk.byteStart, edgeBlk.byteEnd)
        const exitOffset = this.findClosingInlineMarkerEnd(edgeText, edge.utf16Offset, edgeBlk.kind)
        if (exitOffset !== null) {
          this.setSelection(makeCollapsedSelection({ blockIndex: edge.blockIndex, utf16Offset: exitOffset }, 'trailing'))
          return
        }
      }
      this.setSelection(makeCollapsedSelection(edge, 'trailing'))
      return
    }
    const blkIdx = Math.max(0, Math.min(sel.focus.blockIndex, idx.count - 1))
    const blk = idx.getBlock(blkIdx)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const off = Math.max(0, Math.min(sel.focus.utf16Offset, text.length))
    const canSkipInlineAnchors = blk.kind !== BlockKind.HtmlBlock && blk.kind !== BlockKind.Code
    const inlineAnchors = canSkipInlineAnchors ? findPureEmptyAnchorsInLine(text) : []
    const jumpOutLeft = (pos: number): number => {
      let cur = pos
      for (let i = inlineAnchors.length - 1; i >= 0; i--) {
        const a = inlineAnchors[i]
        if (cur > a.start && cur <= a.end) {
          cur = a.start
        }
      }
      return cur
    }
    const jumpOutRight = (pos: number): number => {
      let cur = pos
      for (let i = 0; i < inlineAnchors.length; i++) {
        const a = inlineAnchors[i]
        if (cur >= a.start && cur < a.end) {
          cur = a.end
        }
      }
      return cur
    }
    if (direction === 'left') {
      const startOff = jumpOutLeft(off)
      if (startOff > 0) {
        let next = startOff - 1
        if (next > 0 && isLowSurrogate(text.charCodeAt(next)) && isHighSurrogate(text.charCodeAt(next - 1))) {
          next -= 1
        }
        if (canSkipInlineAnchors) {
          next = clampOffsetOutsideEmptyAnchors(text, next, 'left')
        }
        this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: next }, 'leading', extend)
      } else if (blkIdx > 0) {
        const prevBlk = idx.getBlock(blkIdx - 1)
        const prevText = this.readBlockDisplayText(tab, prevBlk.byteStart, prevBlk.byteEnd)
        this.applyCaretTarget(tab, { blockIndex: blkIdx - 1, utf16Offset: prevText.length }, 'trailing', extend)
      }
    } else {
      const startOff = jumpOutRight(off)
      if (!extend) {
        const closeEnd = this.findClosingInlineMarkerEnd(text, startOff, blk.kind)
        if (closeEnd !== null) {
          this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: closeEnd }, 'trailing', false)
          return
        }
      }
      if (startOff < text.length) {
        let next = startOff + 1
        if (next < text.length && isHighSurrogate(text.charCodeAt(startOff)) && isLowSurrogate(text.charCodeAt(next))) {
          next += 1
        }
        if (canSkipInlineAnchors) {
          next = clampOffsetOutsideEmptyAnchors(text, next, 'right')
        }
        this.applyCaretTarget(tab, { blockIndex: blkIdx, utf16Offset: next }, 'trailing', extend)
      } else if (blkIdx + 1 < idx.count) {
        this.applyCaretTarget(tab, { blockIndex: blkIdx + 1, utf16Offset: 0 }, 'leading', extend)
      }
    }
  }

  handleKeyDown(ev: EditorKeyDownEventLike): boolean {
    if (this._imeBridge?.isComposing) {
      if (ev.key === 'Escape') {
        this._editContextPendingComposition = false
        this._imeBridge.handleCompositionCancel()
        return true
      }
      // Strictly isolate active IME composition from plugin keymaps and Undo/Redo/SelectAll shortcuts
      return false
    }
    if (ev.isComposing || ev.key === 'Process' || ev.keyCode === 229) {
      if (this._imeBridge?.editContext && !this._readOnly) {
        this._editContextPendingComposition = true
      }
      return false
    }
    this._editContextPendingComposition = false

    const tab = this._activeTab
    const focusedBlockKind =
      tab && tab.selection && tab.selection.focus.blockIndex < tab.scanner.index.count
        ? tab.scanner.index.getBlockKind(tab.selection.focus.blockIndex)
        : null
    const matchedCommands = this._extensions.resolveKeymaps(ev, focusedBlockKind)
    for (let i = 0; i < matchedCommands.length; i++) {
      if (this.executeCommand(matchedCommands[i])) {
        return true
      }
    }

    const mod = Boolean(ev.metaKey || ev.ctrlKey)
    if (!mod && !ev.altKey && tab && ev.key === 'Tab') {
      const sel = tab.selection
      if (sel && sel.focus.blockIndex < tab.scanner.index.count) {
        const blkIdx = sel.focus.blockIndex
        const blk = tab.scanner.index.getBlock(blkIdx)
        if (blk.kind === BlockKind.Table) {
          return this.handleTableTab(tab, blkIdx, Boolean(ev.shiftKey))
        }
        if (blk.kind === BlockKind.BlockQuote) {
          if (this._readOnly) return false
          const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          let indentEnd = 0
          while (indentEnd < lineText.length && lineText.charCodeAt(indentEnd) === 0x20) indentEnd++
          if (lineText.charCodeAt(indentEnd) === 0x3e) {
            const caretOffset = sel.focus.utf16Offset
            if (!ev.shiftKey) {
              const nextCaret = caretOffset >= indentEnd ? caretOffset + 2 : caretOffset
              this.applyGlobalTextEdit(tab, blk.utf16Start + indentEnd, 0, '> ', {
                isolate: true,
                nextCaretGlobalUtf16: blk.utf16Start + nextCaret
              })
              return true
            }
            const removeLen = lineText.charCodeAt(indentEnd + 1) === 0x20 ? 2 : 1
            const nextCaret = caretOffset > indentEnd
              ? Math.max(indentEnd, caretOffset - removeLen)
              : caretOffset
            this.applyGlobalTextEdit(tab, blk.utf16Start + indentEnd, removeLen, '', {
              isolate: true,
              nextCaretGlobalUtf16: blk.utf16Start + nextCaret
            })
            return true
          }
        }
        const isIndentedCodeListCandidate =
          Boolean(ev.shiftKey) &&
          blk.kind === BlockKind.Code &&
          (blk.flags & BlockFlag.IndentedCode) !== 0
        if (blk.kind === BlockKind.ListItem || isIndentedCodeListCandidate) {
          if (this._readOnly) return false
          const idx = tab.scanner.index
          const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          const parsed = parseListItemLine(lineText)
          if (parsed) {
            if (!ev.shiftKey) {
              // Find previous sibling list item at the same indent level
              let prevSibling: ParsedListItem | null = null
              for (let j = blkIdx - 1; j >= 0; j--) {
                const prevBlk = idx.getBlock(j)
                if (prevBlk.kind === BlockKind.Blank) continue
                if (prevBlk.kind !== BlockKind.ListItem) break
                const prevParsed = parseListItemLine(
                  this.readBlockDisplayText(tab, prevBlk.byteStart, prevBlk.byteEnd)
                )
                if (!prevParsed) break
                if (prevParsed.indentCols < parsed.indentCols) break
                if (prevParsed.indentCols === parsed.indentCols) {
                  prevSibling = prevParsed
                  break
                }
              }
              if (!prevSibling) {
                return true
              }
              const spaces = ' '.repeat(prevSibling.markerWidth)
              const restartNum = parsed.ordered && parsed.markerRaw !== `1${parsed.orderedDelim} `
              if (restartNum) {
                const nextPrefix = `${spaces}1${parsed.orderedDelim} `
                const delta = nextPrefix.length - parsed.contentStart
                const nextCaret = Math.max(0, sel.focus.utf16Offset + delta)
                this.applyGlobalTextEdit(tab, blk.utf16Start, parsed.contentStart, nextPrefix, {
                  isolate: true,
                  nextCaretGlobalUtf16: blk.utf16Start + nextCaret
                })
              } else {
                const nextCaret = sel.focus.utf16Offset + spaces.length
                this.applyGlobalTextEdit(tab, blk.utf16Start, 0, spaces, {
                  isolate: true,
                  nextCaretGlobalUtf16: blk.utf16Start + nextCaret
                })
              }
              return true
            }
            // Shift+Tab: unindent back to previous lower-indent parent list item
            if (parsed.indentCols === 0 || parsed.indentEnd === 0) {
              return true
            }
            const removeLen = this.computeListOutdentLen(
              tab,
              idx,
              blkIdx,
              lineText,
              parsed,
              isIndentedCodeListCandidate
            )
            if (removeLen === null) {
              return false
            }
            const nextCaret = Math.max(0, sel.focus.utf16Offset - removeLen)
            this.applyGlobalTextEdit(tab, blk.utf16Start, removeLen, '', {
              isolate: true,
              nextCaretGlobalUtf16: blk.utf16Start + nextCaret
            })
            return true
          }
        }
      }
    }

    if (!mod && !ev.altKey && ev.shiftKey && ev.key === 'Enter' && tab) {
      const sel = tab.selection
      if (sel && sel.focus.blockIndex < tab.scanner.index.count) {
        const blkIdx = sel.focus.blockIndex
        if (tab.scanner.index.getBlockKind(blkIdx) === BlockKind.Table) {
          if (this._readOnly) return false
          const span = this.resolveTableSpanContaining(tab, blkIdx)
          if (span && blkIdx !== span.startIndex + 1) {
            const startGlobal = tab.selectionMapper.docPositionToGlobal(sel.focus)
            const endGlobal = tab.selectionMapper.docPositionToGlobal(sel.anchor)
            const from = Math.min(startGlobal, endGlobal)
            const to = Math.max(startGlobal, endGlobal)
            this.applyGlobalTextEdit(tab, from, to - from, '<br>', {
              isolate: true,
              nextCaretGlobalUtf16: from + 4
            })
            return true
          }
        }
      }
    }

    if (!mod && !ev.altKey && !ev.shiftKey && tab) {
      if (ev.key === 'Backspace') {
        if (this._readOnly) return false
        this.deleteAtSelection('backward')
        return true
      }
      if (ev.key === 'Delete') {
        if (this._readOnly) return false
        this.deleteAtSelection('forward')
        return true
      }
      if (ev.key === 'Enter') {
        const sel = tab.selection
        if (sel && sel.isCollapsed && sel.focus.blockIndex < tab.scanner.index.count) {
          const blkIdx = sel.focus.blockIndex
          const blk = tab.scanner.index.getBlock(blkIdx)
          if (blk.kind === BlockKind.Table) {
            return this.handleTableEnter(tab, blkIdx)
          }
          if (this._readOnly) return false
          if (blk.kind === BlockKind.Paragraph || blk.kind === BlockKind.HtmlBlock) {
            const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
            const trimmed = lineText.trim()
            const openTagMatch = /^<([a-zA-Z][\w-]*)(\s[^<>]*)?>$/.exec(trimmed)
            if (
              openTagMatch &&
              sel.focus.utf16Offset >= lineText.length &&
              !/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i.test(openTagMatch[1])
            ) {
              const tagName = openTagMatch[1]
              const expand = `\n\n</${tagName}>`
              const startGlobal = tab.selectionMapper.docPositionToGlobal(sel.focus)
              this.applyGlobalTextEdit(tab, startGlobal, 0, expand, {
                isolate: true,
                nextCaretGlobalUtf16: startGlobal + 1
              })
              return true
            }
          }
          if (blk.kind === BlockKind.ListItem) {
            const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
            const parsed = parseListItemLine(lineText)
            if (parsed && sel.focus.utf16Offset >= parsed.contentStart) {
              const effectiveContent = parsed.isTask
                ? parsed.contentText.replace(/^\[[ xX]\](?:[ \t]+|$)/, '')
                : parsed.contentText
              if (effectiveContent.trim().length === 0) {
                if (parsed.indentCols > 0 && parsed.indentEnd > 0) {
                  const removeLen = this.computeListOutdentLen(
                    tab,
                    tab.scanner.index,
                    blkIdx,
                    lineText,
                    parsed,
                    false
                  )
                  if (removeLen !== null && removeLen > 0) {
                    const nextCaret = Math.max(0, sel.focus.utf16Offset - removeLen)
                    this.applyGlobalTextEdit(tab, blk.utf16Start, removeLen, '', {
                      isolate: true,
                      nextCaretGlobalUtf16: blk.utf16Start + nextCaret
                    })
                    return true
                  }
                }
                this.applyGlobalTextEdit(tab, blk.utf16Start, lineText.length, '', {
                  isolate: true,
                  nextCaretGlobalUtf16: blk.utf16Start
                })
                return true
              }
              const indentStr = lineText.slice(0, parsed.indentEnd)
              let nextMarker = parsed.markerRaw
              if (parsed.isTask) {
                nextMarker = `${parsed.markerRaw[0]} [ ] `
              } else if (parsed.ordered) {
                const num = Number.parseInt(parsed.markerRaw, 10)
                nextMarker = `${Number.isFinite(num) ? num + 1 : 1}${parsed.orderedDelim} `
              }
              const startGlobal = tab.selectionMapper.docPositionToGlobal(sel.focus)
              const insertStr = `\n${indentStr}${nextMarker}`
              this.applyGlobalTextEdit(tab, startGlobal, 0, insertStr, {
                isolate: true,
                nextCaretGlobalUtf16: startGlobal + insertStr.length
              })
              return true
            }
          }
          if (
            blk.kind === BlockKind.Code &&
            blk.level >= 3 &&
            (blk.flags & BlockFlag.IndentedCode) === 0 &&
            (blk.flags & BlockFlag.ClosedFence) === 0
          ) {
            const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
            const parsed = parseFencedCodeOpening(lineText)
            if (parsed && sel.focus.utf16Offset >= lineText.length) {
              const span = this.resolveFencedCodeSpan(tab, blkIdx)
              if (span && span.closeIndex === -1) {
                const startGlobal = tab.selectionMapper.docPositionToGlobal(sel.focus)
                const closing = `${parsed.indent}${parsed.fenceChar.repeat(parsed.fenceLen)}`
                this.applyGlobalTextEdit(tab, startGlobal, 0, `\n\n${closing}`, {
                  isolate: true,
                  nextCaretGlobalUtf16: startGlobal + 1
                })
                return true
              }
            }
          }
        }
        this.insertTextAtSelection('\n', { isolate: true })
        return !this._readOnly
      }
    }

    if (!mod && !ev.altKey && tab) {
      if (ev.key === 'ArrowLeft') {
        this.moveCaretHorizontal(tab, 'left', Boolean(ev.shiftKey))
        return true
      }
      if (ev.key === 'ArrowRight') {
        this.moveCaretHorizontal(tab, 'right', Boolean(ev.shiftKey))
        return true
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        const sel = tab.selection
        const idx = tab.scanner.index
        const delta = ev.key === 'ArrowDown' ? 1 : -1
        if (sel && sel.focus.blockIndex < idx.count) {
          // Skip smoothly over pure empty <a id/name> HTML anchor blocks (zero ghost stop).
          let probe = sel.focus.blockIndex + delta
          let skippedAnchor = false
          while (probe >= 0 && probe < idx.count) {
            const probeKind = idx.getBlockKind(probe)
            if (probeKind === BlockKind.HtmlBlock) {
              const startIdx = this.findOwningHtmlGroupStart(tab, probe)
              const htmlStart = startIdx >= 0 ? startIdx : probe
              const span = this.resolveHtmlGroupSpan(tab, htmlStart)
              if (span && parsePureEmptyAnchorBlock(span.rawText)) {
                skippedAnchor = true
                probe = delta > 0 ? span.endIndex + 1 : span.startIndex - 1
                continue
              }
            }
            if (probeKind === BlockKind.Blank) {
              probe += delta
              continue
            }
            break
          }
          if (skippedAnchor && probe >= 0 && probe < idx.count) {
            const curBlk = idx.getBlock(sel.focus.blockIndex)
            const curText = this.readBlockDisplayText(tab, curBlk.byteStart, curBlk.byteEnd)
            const visibleCol =
              curBlk.kind !== BlockKind.HtmlBlock && curBlk.kind !== BlockKind.Code
                ? rawOffsetToVisibleColumn(curText, sel.focus.utf16Offset)
                : sel.focus.utf16Offset
            const targetBlk = idx.getBlock(probe)
            const targetText = this.readBlockDisplayText(tab, targetBlk.byteStart, targetBlk.byteEnd)
            const nextOffset =
              targetBlk.kind !== BlockKind.HtmlBlock && targetBlk.kind !== BlockKind.Code
                ? visibleColumnToRawOffset(targetText, visibleCol)
                : Math.min(sel.focus.utf16Offset, targetText.length)
            this.applyCaretTarget(tab, { blockIndex: probe, utf16Offset: nextOffset }, 'trailing', Boolean(ev.shiftKey))
            return true
          }
        }
        if (sel && sel.focus.blockIndex < idx.count && idx.getBlockKind(sel.focus.blockIndex) === BlockKind.Table) {
          const span = this.resolveTableSpanContaining(tab, sel.focus.blockIndex)
          if (span) {
            const active = this.getActiveTableCell(tab, span)
            if (active) {
              if (ev.key === 'ArrowDown') {
                if (active.row + 1 < span.rows.length) {
                  return this.focusTableCell(span.startIndex, active.row + 1, active.col, true)
                }
                const nextIdx = span.endIndex + 1
                if (nextIdx < idx.count) {
                  this.applyCaretTarget(tab, { blockIndex: nextIdx, utf16Offset: 0 }, 'leading', Boolean(ev.shiftKey))
                  return true
                }
                if (!this._readOnly) {
                  const endBlk = idx.getBlock(span.endIndex)
                  const endText = this.readBlockDisplayText(tab, endBlk.byteStart, endBlk.byteEnd)
                  const insertPos = endBlk.utf16Start + endText.length
                  this.applyGlobalTextEdit(tab, insertPos, 0, '\n', {
                    isolate: true,
                    nextCaretGlobalUtf16: insertPos + 1
                  })
                  return true
                }
              } else if (ev.key === 'ArrowUp') {
                if (active.row > 0) {
                  return this.focusTableCell(span.startIndex, active.row - 1, active.col, true)
                }
                if (span.startIndex > 0) {
                  const prevIdx = span.startIndex - 1
                  const prevBlk = idx.getBlock(prevIdx)
                  const prevText = this.readBlockDisplayText(tab, prevBlk.byteStart, prevBlk.byteEnd)
                  this.applyCaretTarget(tab, { blockIndex: prevIdx, utf16Offset: prevText.length }, 'trailing', Boolean(ev.shiftKey))
                  return true
                }
              }
            }
          }
        }
        if (sel && sel.focus.blockIndex < idx.count && idx.getBlockKind(sel.focus.blockIndex) === BlockKind.MathBlock) {
          const ownStart = this.findOwningMathGroupStart(tab, sel.focus.blockIndex)
          const mathStart = ownStart >= 0 ? ownStart : sel.focus.blockIndex
          const span = this.resolveMathGroupSpan(tab, mathStart)
          if (span && span.endIndex > span.startIndex) {
            const targetIdx = sel.focus.blockIndex + delta
            if (targetIdx >= span.startIndex && targetIdx <= span.endIndex) {
              const targetBlk = idx.getBlock(targetIdx)
              const targetText = this.readBlockDisplayText(tab, targetBlk.byteStart, targetBlk.byteEnd)
              const nextOffset = Math.min(sel.focus.utf16Offset, targetText.length)
              this.applyCaretTarget(tab, { blockIndex: targetIdx, utf16Offset: nextOffset }, 'trailing', Boolean(ev.shiftKey))
              return true
            }
          }
        }
      }
      if (ev.key === 'Home') {
        this.moveCaretToLineEdge(tab, 'start', Boolean(ev.shiftKey))
        return true
      }
      if (ev.key === 'End') {
        this.moveCaretToLineEdge(tab, 'end', Boolean(ev.shiftKey))
        return true
      }
    }

    if (mod && ev.altKey && !ev.shiftKey && tab && !this._readOnly) {
      const sel = tab.selection
      const idx = tab.scanner.index
      let isEmptyParagraph = false
      let editStart = 0
      let editLen = 0
      if (idx.count === 0) {
        isEmptyParagraph = true
      } else if (sel && sel.isCollapsed && sel.focus.blockIndex < idx.count) {
        const blk = idx.getBlock(sel.focus.blockIndex)
        const blkText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        if ((blk.kind === BlockKind.Paragraph || blk.kind === BlockKind.Blank) && blkText.trim().length === 0) {
          isEmptyParagraph = true
          editStart = blk.utf16Start
          editLen = blkText.length
        }
      }
      if (isEmptyParagraph) {
        const code = ev.code ?? ''
        const lowerKey = ev.key.toLowerCase()
        if (code === 'KeyC' || lowerKey === 'c' || lowerKey === 'ç') {
          this.applyGlobalTextEdit(tab, editStart, editLen, '```\n\n```', {
            isolate: true,
            nextCaretGlobalUtf16: editStart + 4
          })
          return true
        }
        if (code === 'KeyQ' || lowerKey === 'q' || lowerKey === 'œ') {
          this.applyGlobalTextEdit(tab, editStart, editLen, '> ', {
            isolate: true,
            nextCaretGlobalUtf16: editStart + 2
          })
          return true
        }
      }
    }

    if (!mod || ev.altKey) return false

    if (tab && (ev.key === 'Home' || ev.key === 'End')) {
      this.moveCaretToDocumentEdge(tab, ev.key === 'Home' ? 'start' : 'end', Boolean(ev.shiftKey))
      return true
    }

    if (tab && ev.metaKey && !ev.ctrlKey) {
      if (ev.key === 'ArrowLeft') {
        this.moveCaretToLineEdge(tab, 'start', Boolean(ev.shiftKey))
        return true
      }
      if (ev.key === 'ArrowRight') {
        this.moveCaretToLineEdge(tab, 'end', Boolean(ev.shiftKey))
        return true
      }
    }

    if (ev.key === 'z' || ev.key === 'Z') {
      return ev.shiftKey ? this.redo() : this.undo()
    }
    if (ev.key === 'y' || ev.key === 'Y') {
      return this.redo()
    }
    if (ev.key === 'a' || ev.key === 'A') {
      this.selectAll()
      return true
    }
    if (ev.key === 'x' || ev.key === 'X') {
      const selected = this.cutSelection()
      if (selected) {
        const nav = (globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }).navigator
        void nav?.clipboard?.writeText?.(selected)?.catch(() => {})
        return true
      }
      return false
    }
    return false
  }

  private createTabState(tabId: string, markdown: string): InternalTabState {
    const tree = PieceBTree.fromText(markdown)
    const scanner = new LazyBlockScanner()
    // Sync phase strictly scans only the initial 48 KB for fast G2a first-screen / Editable.
    scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)
    const state: InternalTabState = {
      tabId,
      tree,
      scanner,
      outlineIndex: new OutlineIndex(),
      history: new TransactionHistory({ defaultCoalesceWindowMs: DEFAULT_UNDO_COALESCE_MS }),
      scrollTop: 0,
      disposed: false,
      scanEpoch: 0,
      blockVersions: new Map(),
      calloutFoldOverrides: new Map(),
      collapsedRanges: [],
      selection: makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 }, 'trailing'),
      preedit: null,
      preeditFormats: null,
      activeComposition: null,
      activeSearchHitIndex: -1,
      selectionMapper: null as unknown as SelectionMapper<unknown>,
      tokenPool: new FlatTokenSlabPool(64),
      activeTokenBlockIndex: -1,
      activeTokenText: '',
      activeTokenSegments: null
    }
    state.selectionMapper = createSelectionMapper(scanner.index, {
      getBlockText: (blockIndex) => {
        if (blockIndex < 0 || blockIndex >= state.scanner.index.count) return ''
        const blk = state.scanner.index.getBlock(blockIndex)
        return this.readBlockDisplayText(state, blk.byteStart, blk.byteEnd)
      },
      getMountedSegments: (blockIndex) => {
        if (state.activeTokenBlockIndex === blockIndex && state.activeTokenSegments) {
          return state.activeTokenSegments
        }
        const mounted = this._mountedByIndex.get(blockIndex)
        if (!mounted) return null
        const rootEl = mounted.groupEl ?? mounted.slot.rootEl
        const first = rootEl.firstChild
        if (first && 'replaceData' in first && rootEl.childNodes.length === 1) {
          return [
            {
              kind: 'text',
              text: mounted.text,
              logicalStart: 0,
              logicalEnd: mounted.text.length,
              hidden: false,
              node: first
            }
          ]
        }
        const collected = collectTextSegmentsFromElement(rootEl)
        if (collected.length > 0) {
          return collected
        }
        return [
          {
            kind: 'text',
            text: mounted.text,
            logicalStart: 0,
            logicalEnd: mounted.text.length,
            hidden: false,
            node: first ?? rootEl
          }
        ]
      }
    })
    return state
  }

  private startTailScanIfNeeded(state: InternalTabState): void {
    this._tailScheduler.cancel()
    if (state.scanner.progress.complete) return

    this._tailScheduler.schedule((budgetMs, maxBytes) => {
      if (this._activeTab !== state || state.disposed) return false
      const prevCount = state.scanner.index.count
      state.scanner.scanTailSlice(state.tree, budgetMs, maxBytes)
      const collapsed = state.collapsedRanges
      if (collapsed.length > 0) {
        const idx = state.scanner.index
        const nextCount = idx.count
        for (let i = prevCount; i < nextCount; i++) {
          if (isIndexInCollapsedRanges(collapsed, i) && idx.getBlockHeight(i) !== 0) {
            idx.setBlockHeight(i, 0)
          }
        }
      }
      this.updateVirtualWindowAttr()
      return !state.scanner.progress.complete
    })
  }

  attachTab(tabId: string, source: string | ColdTabHandle): void {
    this._tailScheduler.cancel()
    this._selectionActive = false
    this.clearMountedSlots()

    let nextState: InternalTabState
    if (typeof source === 'string') {
      nextState = this.createTabState(tabId, source)
    } else {
      const restored = this._coldRegistry.get(source)
      if (!restored || restored.disposed) {
        throw new Error(`Invalid or disposed ColdTabHandle for tab "${tabId}"`)
      }
      nextState = restored
    }

    this._activeTab = nextState
    const g = globalThis as { requestAnimationFrame?: (cb: () => void) => unknown }
    const shouldDeferGeometry =
      this._container !== null &&
      typeof g.requestAnimationFrame === 'function' &&
      this.hasContainerLayoutGeometry(this._container)
    if (shouldDeferGeometry) {
      this._deferColdOpenGeometry = true
      this.renderViewport()
      this._deferColdOpenGeometry = false
      this.scheduleDeferredGeometryFlush(nextState)
    } else {
      this.renderViewport()
    }
    if (this._container && 'scrollTop' in this._container) {
      const scrollEl = this._container as DomElementLike & { scrollTop?: number }
      if (typeof scrollEl.scrollTop === 'number') {
        scrollEl.scrollTop = nextState.scrollTop
      }
    }
    if (this._outlineListeners.size > 0) {
      this.notifyOutlineAfterRescan(nextState)
    }
    if (nextState.selection) {
      this.syncEditContextFromSelection(nextState, nextState.selection)
      if (typeof source !== 'string') {
        this.syncDomSelection(nextState, nextState.selection)
      }
    }
    this.startTailScanIfNeeded(nextState)
  }

  detachTab(tabId: string): ColdTabHandle {
    this._tailScheduler.cancel()
    if (this._imeBridge?.isComposing) {
      this._imeBridge.handleCompositionCancel()
    }
    this._highlightLayer.clearAll()
    this._hasActiveHighlights = false
    this._activeSearchHits = []
    const state = this._activeTab
    this._selectionActive = false
    this.clearMountedSlots()
    this._activeTab = null

    if (!state) {
      const empty = this.createTabState(tabId, '')
      const handle = createColdHandle(empty)
      this._coldRegistry.set(handle, empty)
      return handle
    }
    state.tabId = tabId
    state.preedit = null
    state.preeditFormats = null
    state.activeSearchHitIndex = -1
    const handle = createColdHandle(state)
    this._coldRegistry.set(handle, state)
    return handle
  }

  captureSnapshot(): CapturedSnapshotHandle {
    const tab = this._activeTab
    if (!tab) {
      return {
        docVersion: 0,
        * toUtf8Chunks() {},
        toMarkdownString: () => '',
        release: () => {}
      }
    }
    const snap = captureSnapshot(tab.tree)
    return {
      docVersion: snap.docVersion,
      toUtf8Chunks: () => snap.iterateChunks(),
      toMarkdownString: () => {
        const out = new Uint8Array(snap.byteLength)
        let off = 0
        for (const chunk of snap.iterateChunks()) {
          out.set(chunk, off)
          off += chunk.byteLength
        }
        return sharedTextDecoder.decode(out)
      },
      release: () => snap.release()
    }
  }

  setContent(markdown: string): void {
    const tab = this._activeTab
    if (!tab) {
      this.attachTab('default', markdown)
      return
    }
    this.attachTab(tab.tabId, markdown)
    this.emitContentChange(this._activeTab?.tree.version ?? 0)
  }

  replaceBlockText(blockIndex: number, newText: string): void {
    const tab = this._activeTab
    if (!tab || this._readOnly || this._imeBridge?.isComposing) return
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return
    const blk = idx.getBlock(blockIndex)
    const rawSlice = sharedTextDecoder.decode(tab.tree.readSlice(blk.byteStart, blk.byteEnd))
    const trailingNl = rawSlice.endsWith('\r\n') ? '\r\n' : rawSlice.endsWith('\n') ? '\n' : ''
    const nextBytes = sharedTextEncoder.encode(newText + trailingNl)
    const oldByteLen = blk.byteEnd - blk.byteStart

    const selectionBefore = tab.selection ?? undefined
    const firstLineEnd = newText.search(/\r|\n/)
    const firstLineText = firstLineEnd >= 0 ? newText.slice(0, firstLineEnd) : newText
    let estimatedSelectionAfter: DocSelectionRange | undefined
    if (selectionBefore) {
      const clampEstimate = (pos: DocPosition): DocPosition => {
        if (pos.blockIndex !== blockIndex) return pos
        const safeOffset = firstLineText.length > 0
          ? snapToCharBoundary(firstLineText, Math.min(Math.max(0, pos.utf16Offset), firstLineText.length), 'trailing')
          : 0
        return { blockIndex, utf16Offset: safeOffset }
      }
      const estAnchor = clampEstimate(selectionBefore.anchor)
      const estFocus = clampEstimate(selectionBefore.focus)
      estimatedSelectionAfter = {
        anchor: estAnchor,
        focus: estFocus,
        isCollapsed: estAnchor.blockIndex === estFocus.blockIndex && estAnchor.utf16Offset === estFocus.utf16Offset,
        affinity: selectionBefore.affinity
      }
    }

    this.invalidateActiveTokenCache(tab)
    tab.history.apply(
      tab.tree,
      {
        byteOffset: blk.byteStart,
        deleteLength: oldByteLen,
        insertBytes: nextBytes
      },
      {
        isolate: true,
        selectionBefore,
        selectionAfter: estimatedSelectionAfter
      }
    )
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, {
      byteOffset: blk.byteStart,
      oldLength: oldByteLen,
      newLength: nextBytes.byteLength
    })
    if (scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const updatedId = tab.scanner.index.getBlockId(blockIndex)
      tab.blockVersions.set(updatedId, (tab.blockVersions.get(updatedId) ?? 0) + 1)
      if (!this.patchMountedBlock(blockIndex)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, blockIndex)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    if (selectionBefore && tab.scanner.index.count > 0) {
      const clampActual = (pos: DocPosition): DocPosition => {
        const nextBlockIdx = Math.max(0, Math.min(pos.blockIndex, tab.scanner.index.count - 1))
        const targetBlk = tab.scanner.index.getBlock(nextBlockIdx)
        const targetText = this.readBlockDisplayText(tab, targetBlk.byteStart, targetBlk.byteEnd)
        const safeOffset = targetText.length > 0
          ? snapToCharBoundary(targetText, Math.min(Math.max(0, pos.utf16Offset), targetText.length), 'trailing')
          : 0
        return { blockIndex: nextBlockIdx, utf16Offset: safeOffset }
      }
      const nextAnchor = clampActual(selectionBefore.anchor)
      const nextFocus = clampActual(selectionBefore.focus)
      const selectionAfter: DocSelectionRange = {
        anchor: nextAnchor,
        focus: nextFocus,
        isCollapsed: nextAnchor.blockIndex === nextFocus.blockIndex && nextAnchor.utf16Offset === nextFocus.utf16Offset,
        affinity: selectionBefore.affinity
      }
      const changed =
        nextAnchor.blockIndex !== selectionBefore.anchor.blockIndex ||
        nextAnchor.utf16Offset !== selectionBefore.anchor.utf16Offset ||
        nextFocus.blockIndex !== selectionBefore.focus.blockIndex ||
        nextFocus.utf16Offset !== selectionBefore.focus.utf16Offset
      tab.selection = selectionAfter
      this.syncHighlightLayer()
      if (changed) {
        this.emitSelectionChange(tab, selectionAfter)
      }
      if (
        selectionBefore.focus.blockIndex === blockIndex ||
        selectionBefore.anchor.blockIndex === blockIndex ||
        changed
      ) {
        this.syncActiveBlockClasses()
        if (!this._imeBridge?.isComposing) {
          this.syncDomSelection(tab, selectionAfter)
        }
        this.syncEditContextFromSelection(tab, selectionAfter)
      }
    } else {
      this.syncHighlightLayer()
    }
    this.emitContentChange(tab.tree.version, [blk.byteStart, blk.byteStart + nextBytes.byteLength])
  }

  toggleTaskCheckbox(blockIndex: number, explicitChecked?: boolean): boolean {
    const tab = this._activeTab
    if (!tab || this._readOnly) return false
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const targetBlk = idx.getBlock(blockIndex)
    if (targetBlk.kind !== BlockKind.ListItem || (targetBlk.flags & BlockFlag.TaskList) === 0) {
      return false
    }
    const targetText = this.readBlockDisplayText(tab, targetBlk.byteStart, targetBlk.byteEnd)
    const targetMarker = parseTaskListMarker(targetText)
    if (!targetMarker) return false
    const nextChecked = explicitChecked ?? !targetMarker.checked

    const pending = new Map<number, { byteOffset: number; checked: boolean }>()
    const recordToggle = (bi: number, text: string, marker: ParsedTaskMarker, checked: boolean): void => {
      const b = idx.getBlock(bi)
      const prefixBytes = sharedTextEncoder.encode(text.slice(0, marker.checkCharIndex)).byteLength
      pending.set(bi, { byteOffset: b.byteStart + prefixBytes, checked })
    }

    if (targetMarker.checked !== nextChecked) {
      recordToggle(blockIndex, targetText, targetMarker, nextChecked)
    }

    if (this._autoCheck) {
      // 1. Cascade to descendant task items (skipping blank lines)
      for (let i = blockIndex + 1; i < idx.count; i++) {
        const blk = idx.getBlock(i)
        if (blk.kind === BlockKind.Blank) continue
        if (blk.kind !== BlockKind.ListItem) break
        if (blk.indent <= targetMarker.indent) break
        if ((blk.flags & BlockFlag.TaskList) === 0) continue
        const txt = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        const m = parseTaskListMarker(txt)
        if (m && m.checked !== nextChecked) {
          recordToggle(i, txt, m, nextChecked)
        }
      }

      // 2. Re-derive ancestor task items bottom-up
      let childIndent = targetMarker.indent
      for (let i = blockIndex - 1; i >= 0; i--) {
        const blk = idx.getBlock(i)
        if (blk.kind === BlockKind.Blank) continue
        if (blk.kind !== BlockKind.ListItem) break
        if (blk.indent >= childIndent) continue
        if ((blk.flags & BlockFlag.TaskList) === 0) {
          childIndent = blk.indent
          continue
        }
        const ancTxt = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        const ancMarker = parseTaskListMarker(ancTxt)
        if (!ancMarker) {
          childIndent = blk.indent
          continue
        }
        let hasDescendant = false
        let allChecked = true
        for (let j = i + 1; j < idx.count; j++) {
          const dBlk = idx.getBlock(j)
          if (dBlk.kind === BlockKind.Blank) continue
          if (dBlk.kind !== BlockKind.ListItem) break
          if (dBlk.indent <= ancMarker.indent) break
          if ((dBlk.flags & BlockFlag.TaskList) === 0) continue
          hasDescendant = true
          const override = pending.get(j)
          const checkedState = override
            ? override.checked
            : (dBlk.flags & BlockFlag.TaskChecked) !== 0
          if (!checkedState) {
            allChecked = false
            break
          }
        }
        if (hasDescendant) {
          if (ancMarker.checked !== allChecked) {
            recordToggle(i, ancTxt, ancMarker, allChecked)
          } else {
            pending.delete(i)
          }
        }
        childIndent = ancMarker.indent
      }
    }

    if (pending.size === 0) return false
    const checkByte = sharedTextEncoder.encode('x')
    const uncheckByte = sharedTextEncoder.encode(' ')
    const patches = Array.from(pending.values()).map((entry) => ({
      byteOffset: entry.byteOffset,
      deleteLength: 1,
      insertBytes: entry.checked ? checkByte : uncheckByte
    }))

    const savedScrollTop = tab.scrollTop
    this.invalidateActiveTokenCache(tab)
    const txRes = tab.history.apply(tab.tree, patches, { isolate: true })
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, txRes.affectedRange)
    if (patches.length === 1 && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const updatedBlk = tab.scanner.index.getBlock(blockIndex)
      tab.blockVersions.set(updatedBlk.id, (tab.blockVersions.get(updatedBlk.id) ?? 0) + 1)
      if (!this.patchMountedBlock(blockIndex)) {
        this.renderViewport()
      }
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
    }
    tab.scrollTop = savedScrollTop
    if (this._container && 'scrollTop' in this._container) {
      const scrollEl = this._container as DomElementLike & { scrollTop?: number }
      if (typeof scrollEl.scrollTop === 'number' && scrollEl.scrollTop !== savedScrollTop) {
        scrollEl.scrollTop = savedScrollTop
      }
    }
    this._lastUserInputAt = Date.now()
    this.syncHighlightLayer()
    this.emitContentChange(tab.tree.version, [
      txRes.affectedRange.byteOffset,
      txRes.affectedRange.byteOffset + txRes.affectedRange.newLength
    ])
    return true
  }

  /**
   * Single-block in-place edit fast path. Never tears down or rebuilds the viewport.
   */
  setCodeBlockLanguage(openBlockIndex: number, nextLang: string): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const idx = tab.scanner.index
    if (openBlockIndex < 0 || openBlockIndex >= idx.count) return false
    const blk = idx.getBlock(openBlockIndex)
    if (
      blk.kind !== BlockKind.Code ||
      (blk.flags & BlockFlag.IndentedCode) !== 0 ||
      (blk.flags & BlockFlag.ClosedFence) !== 0
    ) {
      return false
    }
    const rawSlice = sharedTextDecoder.decode(tab.tree.readSlice(blk.byteStart, blk.byteEnd))
    const trailingNl = rawSlice.endsWith('\r\n') ? '\r\n' : rawSlice.endsWith('\n') ? '\n' : ''
    const displayLine = trailingNl ? rawSlice.slice(0, -trailingNl.length) : rawSlice
    const parsed = parseFencedCodeOpening(displayLine)
    if (!parsed) return false

    const singleLine = nextLang.replace(/[\r\n]/g, ' ').trim()
    const ws = singleLine.search(/\s/)
    let cleanLang = ws === -1 ? singleLine : singleLine.slice(0, ws)
    if (parsed.fenceChar === '`' && cleanLang.indexOf('`') !== -1) {
      cleanLang = cleanLang.replace(/`/g, '')
    }
    const nextLine = `${parsed.indent}${parsed.fenceChar.repeat(parsed.fenceLen)}${cleanLang}`
    if (nextLine === displayLine) return true

    const nextBytes = sharedTextEncoder.encode(nextLine + trailingNl)
    const oldByteLen = blk.byteEnd - blk.byteStart
    this.invalidateActiveTokenCache(tab)
    tab.history.apply(
      tab.tree,
      {
        byteOffset: blk.byteStart,
        deleteLength: oldByteLen,
        insertBytes: nextBytes
      },
      { isolate: true }
    )
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, {
      byteOffset: blk.byteStart,
      oldLength: oldByteLen,
      newLength: nextBytes.byteLength
    })
    if (scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const updatedBlk = tab.scanner.index.getBlock(openBlockIndex)
      tab.blockVersions.set(updatedBlk.id, (tab.blockVersions.get(updatedBlk.id) ?? 0) + 1)
      if (!this.patchMountedBlock(openBlockIndex)) {
        this.renderViewport()
      }
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
    }
    this.syncHighlightLayer()
    this._lastUserInputAt = Date.now()
    this.emitContentChange(tab.tree.version, [blk.byteStart, blk.byteStart + nextBytes.byteLength])
    return true
  }

  private resolveFencedCodeSpan(tab: InternalTabState, openIndex: number): FencedCodeSpan | null {
    const idx = tab.scanner.index
    if (openIndex < 0 || openIndex >= idx.count) return null
    const openBlk = idx.getBlock(openIndex)
    if (
      openBlk.kind !== BlockKind.Code ||
      openBlk.level < 3 ||
      (openBlk.flags & BlockFlag.IndentedCode) !== 0 ||
      (openBlk.flags & BlockFlag.ClosedFence) !== 0
    ) {
      return null
    }
    const openText = this.readBlockDisplayText(tab, openBlk.byteStart, openBlk.byteEnd)
    const parsed = parseFencedCodeOpening(openText)
    if (!parsed) return null

    const total = idx.count
    let closeIndex = -1
    let spanEnd = openIndex
    const limit = Math.min(total - 1, openIndex + MAX_FENCED_GROUP_LINES)
    for (let j = openIndex + 1; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.Code) break
      if ((b.flags & BlockFlag.IndentedCode) !== 0) break
      spanEnd = j
      if ((b.flags & BlockFlag.ClosedFence) !== 0) {
        closeIndex = j
        break
      }
    }
    // Keep huge unclosed code blocks virtualized line-by-line
    if (
      closeIndex === -1 &&
      spanEnd === limit &&
      spanEnd + 1 < total &&
      idx.getBlock(spanEnd + 1).kind === BlockKind.Code
    ) {
      return null
    }

    const bodyStart = openIndex + 1
    const bodyEnd = closeIndex !== -1 ? closeIndex - 1 : spanEnd
    const lines: string[] = []
    for (let j = bodyStart; j <= bodyEnd; j++) {
      const b = idx.getBlock(j)
      lines.push(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd))
    }
    return {
      openIndex,
      spanEnd,
      closeIndex,
      bodyStart,
      bodyEnd,
      lang: parsed.lang,
      fenceChar: parsed.fenceChar,
      fenceLen: parsed.fenceLen,
      indent: parsed.indent,
      lineCount: Math.max(1, lines.length),
      bodyText: lines.join('\n')
    }
  }

  private findOwningFencedCodeOpen(tab: InternalTabState, blockIndex: number): number {
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    const blk = idx.getBlock(blockIndex)
    if (blk.kind !== BlockKind.Code || (blk.flags & BlockFlag.IndentedCode) !== 0) return -1

    const floor = Math.max(0, blockIndex - MAX_FENCED_GROUP_LINES)
    for (let j = blockIndex - 1; j >= floor; j--) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.Code || (b.flags & BlockFlag.IndentedCode) !== 0) return -1
      if ((b.flags & BlockFlag.ClosedFence) !== 0) return -1
      if (b.level >= 3) {
        const span = this.resolveFencedCodeSpan(tab, j)
        if (span && span.spanEnd >= blockIndex) {
          return j
        }
        return -1
      }
    }
    return -1
  }

  private renderFencedCodeBlock(
    slot: DomBlockSlot,
    span: FencedCodeSpan,
    factory: DomFactoryLike
  ): void {
    const root = slot.rootEl
    clearCodeDomChildren(root)
    clearFencedCodeAttributes(root, true)
    slot.textNodes.length = 0

    updateClassToken(root, 'mu-code-block', true)
    updateClassToken(root, 'mu-fenced-code', true)
    if (this._codeBlockLineNumbers) {
      updateClassToken(root, 'mu-line-numbers', true)
    }
    root.setAttribute('data-fenced-end', String(span.spanEnd))
    if (span.lang) {
      root.setAttribute('data-code-lang', span.lang)
    }

    const langInput = factory.createElement('span')
    langInput.setAttribute('class', 'mu-language-input')
    langInput.setAttribute('contenteditable', this._readOnly ? 'false' : 'plaintext-only')
    langInput.setAttribute('spellcheck', 'false')
    langInput.setAttribute('data-code-lang-input', 'true')
    langInput.appendChild(factory.createTextNode(span.lang))
    root.appendChild(langInput)

    const codeEl = factory.createElement('code')
    codeEl.setAttribute('class', 'mu-code')
    const contentSpan = factory.createElement('span')
    contentSpan.setAttribute('class', 'mu-codeblock-content')
    contentSpan.setAttribute('data-code-body', 'true')
    if (span.bodyText) {
      contentSpan.appendChild(factory.createTextNode(span.bodyText))
    }
    codeEl.appendChild(contentSpan)
    root.appendChild(codeEl)

    if (this._codeBlockLineNumbers) {
      const gutter = factory.createElement('span')
      gutter.setAttribute('class', 'mu-line-numbers-rows')
      gutter.setAttribute('aria-hidden', 'true')
      for (let line = 0; line < span.lineCount; line++) {
        gutter.appendChild(factory.createElement('span'))
      }
      root.appendChild(gutter)
    }
  }

  private resolveListGroupSpan(tab: InternalTabState, startIndex: number): ListGroupSpan | null {
    const idx = tab.scanner.index
    const total = idx.count
    if (startIndex < 0 || startIndex >= total) return null
    const startBlk = idx.getBlock(startIndex)
    if (startBlk.kind !== BlockKind.ListItem || (startBlk.flags & BlockFlag.TaskList) !== 0) {
      return null
    }
    if (startIndex > 0) {
      const prevBlk = idx.getBlock(startIndex - 1)
      if (prevBlk.kind === BlockKind.ListItem && (prevBlk.flags & BlockFlag.TaskList) !== 0) {
        const prevParsed = parseListItemLine(this.readBlockDisplayText(tab, prevBlk.byteStart, prevBlk.byteEnd))
        const startParsed = parseListItemLine(this.readBlockDisplayText(tab, startBlk.byteStart, startBlk.byteEnd))
        if (!prevParsed || !startParsed || startParsed.indentCols <= prevParsed.indentCols) {
          return null
        }
      }
    }
    const items: ListGroupItem[] = []
    const limit = Math.min(total - 1, startIndex + MAX_LIST_GROUP_LINES - 1)
    let endIndex = startIndex
    for (let j = startIndex; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.ListItem) break
      if ((b.flags & BlockFlag.TaskList) !== 0) break
      const parsed = parseListItemLine(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd))
      if (!parsed || parsed.isTask) break
      items.push({ blockIndex: j, blockId: b.id, parsed })
      endIndex = j
    }
    if (items.length === 0) return null
    return { startIndex, endIndex, items }
  }

  private findOwningListGroupStart(tab: InternalTabState, blockIndex: number): number {
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    const blk = idx.getBlock(blockIndex)
    if (blk.kind !== BlockKind.ListItem || (blk.flags & BlockFlag.TaskList) !== 0) return -1
    const floor = Math.max(0, blockIndex - MAX_LIST_GROUP_LINES + 1)
    let start = blockIndex
    for (let j = blockIndex - 1; j >= floor; j--) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.ListItem) break
      if ((b.flags & BlockFlag.TaskList) !== 0) break
      start = j
    }
    return start < blockIndex ? start : -1
  }

  private tryPatchListGroupItemInPlace(
    entry: MountedSlotEntry,
    span: ListGroupSpan,
    blockIndex: number,
    factory: DomFactoryLike
  ): boolean {
    const groupEl = entry.groupEl
    if (!groupEl) return false
    if (groupEl.getAttribute('data-list-group-end') !== String(span.endIndex)) return false
    const rootOrdered = span.items[0].parsed.ordered
    const expectedRootTag = rootOrdered ? 'OL' : 'UL'
    if (groupEl.tagName.toUpperCase() !== expectedRootTag) return false
    const rootIndentCols = span.items[0].parsed.indentCols
    const existingRootIndent = groupEl.getAttribute('data-list-indent-cols')
    if (rootIndentCols > 0 ? existingRootIndent !== String(rootIndentCols) : existingRootIndent !== null) {
      return false
    }

    const liByBlockIndex = new Map<number, DomElementLike>()
    const collectLis = (el: DomElementLike): void => {
      const children = el.childNodes
      for (let i = 0; i < children.length; i++) {
        const child = children[i]
        if ('replaceData' in child) continue
        if (child.tagName.toUpperCase() === 'LI') {
          const idxAttr = child.getAttribute('data-block-index')
          if (idxAttr !== null) {
            const parsed = Number.parseInt(idxAttr, 10)
            if (Number.isInteger(parsed)) {
              liByBlockIndex.set(parsed, child)
            }
          }
        }
        collectLis(child)
      }
    }
    collectLis(groupEl)
    if (liByBlockIndex.size !== span.items.length) return false

    const targetItem = span.items.find((item) => item.blockIndex === blockIndex)
    if (!targetItem) return false
    for (const item of span.items) {
      const li = liByBlockIndex.get(item.blockIndex)
      if (!li) return false
      if (li.getAttribute('data-block-id') !== String(item.blockId)) return false
      if (li.getAttribute('data-content-offset') !== String(item.parsed.contentStart)) return false
    }

    const targetLi = liByBlockIndex.get(blockIndex)
    if (!targetLi) return false
    let contentSpan: DomElementLike | null = null
    const liChildren = targetLi.childNodes
    for (let i = 0; i < liChildren.length; i++) {
      const child = liChildren[i]
      if ('replaceData' in child || child.tagName.toUpperCase() !== 'P') continue
      const pChildren = child.childNodes
      for (let j = 0; j < pChildren.length; j++) {
        const pChild = pChildren[j]
        if ('replaceData' in pChild) continue
        if ((pChild.getAttribute('class') ?? '').split(/\s+/).includes('mu-paragraph-content')) {
          contentSpan = pChild
          break
        }
      }
      if (contentSpan) break
    }
    if (!contentSpan) return false
    while (contentSpan.firstChild) {
      contentSpan.removeChild(contentSpan.firstChild)
    }
    this.appendInlineOrPlainText(contentSpan, entry.slot, targetItem.parsed.contentText, factory)
    return true
  }

  private buildListGroupElement(
    slot: DomBlockSlot,
    span: ListGroupSpan,
    factory: DomFactoryLike
  ): DomElementLike {
    const rootOrdered = span.items[0].parsed.ordered
    const rootIndentCols = span.items[0].parsed.indentCols
    const rootList = factory.createElement(rootOrdered ? 'ol' : 'ul')
    rootList.setAttribute('class', rootOrdered ? 'mu-order-list' : 'mu-bullet-list')
    if (rootIndentCols > 0) {
      rootList.setAttribute('data-list-indent-cols', String(rootIndentCols))
      const styled = rootList as DomElementLike & { style?: { marginLeft?: string } }
      if (styled.style) {
        styled.style.marginLeft = `${rootIndentCols * 12}px`
      }
    }
    if (rootOrdered && span.items[0].parsed.startNumber !== 1) {
      rootList.setAttribute('start', String(span.items[0].parsed.startNumber))
    }
    rootList.setAttribute('data-block-id', String(span.items[0].blockId))
    rootList.setAttribute('data-block-index', String(span.startIndex))
    rootList.setAttribute('data-block-kind', 'list-item')
    rootList.setAttribute('data-list-group-end', String(span.endIndex))

    const stack: Array<{ indent: number; ordered: boolean; listEl: DomElementLike; lastLi: DomElementLike | null }> = [
      { indent: span.items[0].parsed.indentCols, ordered: rootOrdered, listEl: rootList, lastLi: null }
    ]

    for (let i = 0; i < span.items.length; i++) {
      const item = span.items[i]
      const { indentCols, ordered, startNumber, contentText } = item.parsed
      while (stack.length > 1 && indentCols < stack[stack.length - 1].indent) {
        stack.pop()
      }
      const top = stack[stack.length - 1]
      if (indentCols > top.indent && top.lastLi) {
        const subList = factory.createElement(ordered ? 'ol' : 'ul')
        subList.setAttribute('class', ordered ? 'mu-order-list' : 'mu-bullet-list')
        if (ordered && startNumber !== 1) {
          subList.setAttribute('start', String(startNumber))
        }
        top.lastLi.appendChild(subList)
        stack.push({ indent: indentCols, ordered, listEl: subList, lastLi: null })
      }
      const active = stack[stack.length - 1]
      const li = factory.createElement('li')
      li.setAttribute('class', 'mu-list-item')
      li.setAttribute('data-block-id', String(item.blockId))
      li.setAttribute('data-block-index', String(item.blockIndex))
      li.setAttribute('data-block-kind', 'list-item')
      li.setAttribute('data-content-offset', String(item.parsed.contentStart))
      const p = factory.createElement('p')
      p.setAttribute('class', 'mu-paragraph')
      const contentSpan = factory.createElement('span')
      contentSpan.setAttribute('class', 'mu-paragraph-content')
      this.appendInlineOrPlainText(contentSpan, slot, contentText, factory)
      p.appendChild(contentSpan)
      li.appendChild(p)
      active.listEl.appendChild(li)
      active.lastLi = li
    }
    return rootList
  }

  private resolveTableGroupSpan(tab: InternalTabState, startIndex: number): TableGroupSpan | null {
    const idx = tab.scanner.index
    const total = idx.count
    if (startIndex < 0 || startIndex + 1 >= total) return null
    const first = idx.getBlock(startIndex)
    const second = idx.getBlock(startIndex + 1)
    if (first.kind !== BlockKind.Table || second.kind !== BlockKind.Table) return null
    if (startIndex > 0 && idx.getBlock(startIndex - 1).kind === BlockKind.Table) return null
    const alignments = parseTableDelimiterAlignments(
      this.readBlockDisplayText(tab, second.byteStart, second.byteEnd)
    )
    if (!alignments) return null
    const rows: TableGroupSpan['rows'] = [
      {
        blockIndex: startIndex,
        blockId: first.id,
        cells: parseTableCells(this.readBlockDisplayText(tab, first.byteStart, first.byteEnd)),
        isHeader: true
      }
    ]
    let endIndex = startIndex + 1
    const limit = Math.min(total - 1, startIndex + MAX_TABLE_GROUP_LINES - 1)
    for (let j = startIndex + 2; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.Table) break
      rows.push({
        blockIndex: j,
        blockId: b.id,
        cells: parseTableCells(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd)),
        isHeader: false
      })
      endIndex = j
    }
    return { startIndex, endIndex, alignments, rows }
  }

  private findOwningTableGroupStart(tab: InternalTabState, blockIndex: number): number {
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    if (idx.getBlock(blockIndex).kind !== BlockKind.Table) return -1
    const floor = Math.max(0, blockIndex - MAX_TABLE_GROUP_LINES + 1)
    let start = blockIndex
    for (let j = blockIndex - 1; j >= floor; j--) {
      if (idx.getBlock(j).kind !== BlockKind.Table) break
      start = j
    }
    return start < blockIndex ? start : -1
  }

  private resolveTableSpanContaining(tab: InternalTabState, blockIndex: number): TableGroupSpan | null {
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return null
    if (idx.getBlock(blockIndex).kind !== BlockKind.Table) return null
    const owning = this.findOwningTableGroupStart(tab, blockIndex)
    return this.resolveTableGroupSpan(tab, owning >= 0 ? owning : blockIndex)
  }

  private getActiveTableCell(tab: InternalTabState, span: TableGroupSpan): TableCellPosition | null {
    const sel = tab.selection
    if (!sel) return null
    const blkIdx = sel.focus.blockIndex
    if (blkIdx < span.startIndex || blkIdx > span.endIndex || blkIdx === span.startIndex + 1) {
      return null
    }
    const row = blkIdx === span.startIndex ? 0 : blkIdx - span.startIndex - 1
    const blk = tab.scanner.index.getBlock(blkIdx)
    const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const col = locateTableCellAtOffset(lineText, sel.focus.utf16Offset)
    return { row, col }
  }

  private getTableColCount(span: TableGroupSpan): number {
    let maxCols = Math.max(1, span.alignments.length)
    for (let r = 0; r < span.rows.length; r++) {
      if (span.rows[r].cells.length > maxCols) maxCols = span.rows[r].cells.length
    }
    return maxCols
  }

  private replaceTableSpan(
    tab: InternalTabState,
    span: TableGroupSpan,
    rows: readonly (readonly string[])[],
    alignments: readonly TableColumnAlign[],
    focusCell?: TableCellPosition
  ): boolean {
    const idx = tab.scanner.index
    const firstBlk = idx.getBlock(span.startIndex)
    const lastBlk = idx.getBlock(span.endIndex)
    const lastText = this.readBlockDisplayText(tab, lastBlk.byteStart, lastBlk.byteEnd)
    const startGlobal = firstBlk.utf16Start
    const endGlobal = lastBlk.utf16Start + lastText.length
    const nextText = formatTableLines(rows, alignments)
    let nextCaretGlobal = startGlobal
    if (focusCell) {
      const clampedRow = Math.max(0, Math.min(focusCell.row, rows.length - 1))
      const lineIdx = clampedRow === 0 ? 0 : clampedRow + 1
      const lines = nextText.split('\n')
      let lineStart = startGlobal
      for (let i = 0; i < lineIdx && i < lines.length; i++) {
        lineStart += lines[i].length + 1
      }
      const line = lines[lineIdx] ?? ''
      const ranges = parseTableCellRanges(line)
      const clampedCol = Math.max(0, Math.min(focusCell.col, Math.max(0, ranges.length - 1)))
      nextCaretGlobal = lineStart + (ranges[clampedCol]?.innerEnd ?? 0)
    }
    this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, nextText, {
      isolate: true,
      nextCaretGlobalUtf16: nextCaretGlobal
    })
    return true
  }

  private handleTableTab(tab: InternalTabState, blockIndex: number, shift: boolean): boolean {
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const active = this.getActiveTableCell(tab, span)
    if (!active) return false
    const colCount = this.getTableColCount(span)
    const rowCount = span.rows.length
    if (shift) {
      if (active.col > 0) {
        return this.focusTableCell(span.startIndex, active.row, active.col - 1, true)
      }
      if (active.row > 0) {
        return this.focusTableCell(span.startIndex, active.row - 1, colCount - 1, true)
      }
      return true
    }
    if (active.col + 1 < colCount) {
      return this.focusTableCell(span.startIndex, active.row, active.col + 1, true)
    }
    if (active.row + 1 < rowCount) {
      return this.focusTableCell(span.startIndex, active.row + 1, 0, true)
    }
    // Final cell Tab: atomically append a new row and focus column 0
    if (this._readOnly) return false
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    nextRows.push(new Array<string>(colCount).fill(''))
    return this.replaceTableSpan(tab, span, nextRows, span.alignments, { row: rowCount, col: 0 })
  }

  private handleTableEnter(tab: InternalTabState, blockIndex: number): boolean {
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const active = this.getActiveTableCell(tab, span)
    if (!active) return false
    const colCount = this.getTableColCount(span)
    const rowCount = span.rows.length
    if (active.row + 1 < rowCount) {
      return this.focusTableCell(span.startIndex, active.row + 1, active.col, true)
    }
    if (this._readOnly) return false
    const lastRow = span.rows[rowCount - 1]
    const isLastRowEmpty = rowCount > 1 && lastRow.cells.every((cell) => cell.trim().length === 0)
    if (isLastRowEmpty) {
      const idx = tab.scanner.index
      const firstBlk = idx.getBlock(span.startIndex)
      const lastBlk = idx.getBlock(span.endIndex)
      const lastText = this.readBlockDisplayText(tab, lastBlk.byteStart, lastBlk.byteEnd)
      const startGlobal = firstBlk.utf16Start
      const endGlobal = lastBlk.utf16Start + lastText.length
      const nextRows = span.rows.slice(0, rowCount - 1).map((r) => normalizeRowCells(r.cells, colCount))
      const tableText = formatTableLines(nextRows, span.alignments)
      const hasNextBlock = span.endIndex + 1 < idx.count
      const replacement = hasNextBlock ? tableText : `${tableText}\n`
      const nextCaretGlobal = hasNextBlock
        ? startGlobal + tableText.length + 1
        : startGlobal + replacement.length
      this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, replacement, {
        isolate: true,
        nextCaretGlobalUtf16: nextCaretGlobal
      })
      return true
    }
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    nextRows.push(new Array<string>(colCount).fill(''))
    return this.replaceTableSpan(tab, span, nextRows, span.alignments, { row: rowCount, col: active.col })
  }

  getTableInfo(blockIndex: number): TableInfo | null {
    const tab = this._activeTab
    if (!tab) return null
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return null
    const cols = this.getTableColCount(span)
    const alignments: TableColumnAlign[] = new Array(cols)
    for (let c = 0; c < cols; c++) {
      alignments[c] = span.alignments[c] ?? null
    }
    return {
      startIndex: span.startIndex,
      endIndex: span.endIndex,
      rows: span.rows.length,
      cols,
      alignments,
      cells: span.rows.map((r) => normalizeRowCells(r.cells, cols)),
      activeCell: this.getActiveTableCell(tab, span)
    }
  }

  focusTableCell(blockIndex: number, row: number, col: number, atEnd = true): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    if (row < 0 || row >= span.rows.length) return false
    const rowEntry = span.rows[row]
    const blk = tab.scanner.index.getBlock(rowEntry.blockIndex)
    const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const ranges = parseTableCellRanges(lineText)
    if (ranges.length === 0) return false
    const clampedCol = Math.max(0, Math.min(col, ranges.length - 1))
    const range = ranges[clampedCol]
    const offset = atEnd ? range.innerEnd : range.innerStart
    this.setSelection(makeCollapsedSelection({ blockIndex: rowEntry.blockIndex, utf16Offset: offset }, 'trailing'))
    return true
  }

  setTableCellText(blockIndex: number, row: number, col: number, text: string): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const colCount = this.getTableColCount(span)
    if (row < 0 || row >= span.rows.length || col < 0 || col >= colCount) return false
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    nextRows[row][col] = text
    return this.replaceTableSpan(tab, span, nextRows, span.alignments, { row, col })
  }

  insertTableRow(blockIndex: number, position: 'above' | 'below', targetRow?: number): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const colCount = this.getTableColCount(span)
    const active = this.getActiveTableCell(tab, span)
    const rawRow = targetRow ?? active?.row ?? span.rows.length - 1
    const clampedRow = Math.max(0, Math.min(rawRow, span.rows.length - 1))
    const insertIdx = position === 'above' ? clampedRow : clampedRow + 1
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    nextRows.splice(insertIdx, 0, new Array<string>(colCount).fill(''))
    return this.replaceTableSpan(tab, span, nextRows, span.alignments, { row: insertIdx, col: active?.col ?? 0 })
  }

  deleteTableRow(blockIndex: number, targetRow?: number): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span || span.rows.length <= 1) return false
    const colCount = this.getTableColCount(span)
    const active = this.getActiveTableCell(tab, span)
    const rawRow = targetRow ?? active?.row ?? span.rows.length - 1
    if (rawRow < 0 || rawRow >= span.rows.length) return false
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    nextRows.splice(rawRow, 1)
    const nextFocusRow = Math.max(0, Math.min(rawRow, nextRows.length - 1))
    return this.replaceTableSpan(tab, span, nextRows, span.alignments, { row: nextFocusRow, col: active?.col ?? 0 })
  }

  insertTableColumn(blockIndex: number, position: 'left' | 'right', targetCol?: number): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const colCount = this.getTableColCount(span)
    const active = this.getActiveTableCell(tab, span)
    const rawCol = targetCol ?? active?.col ?? colCount - 1
    const clampedCol = Math.max(0, Math.min(rawCol, colCount - 1))
    const insertIdx = position === 'left' ? clampedCol : clampedCol + 1
    const nextRows = span.rows.map((r) => {
      const norm = normalizeRowCells(r.cells, colCount)
      norm.splice(insertIdx, 0, '')
      return norm
    })
    const nextAligns: TableColumnAlign[] = new Array(colCount)
    for (let c = 0; c < colCount; c++) nextAligns[c] = span.alignments[c] ?? null
    nextAligns.splice(insertIdx, 0, null)
    return this.replaceTableSpan(tab, span, nextRows, nextAligns, { row: active?.row ?? 0, col: insertIdx })
  }

  deleteTableColumn(blockIndex: number, targetCol?: number): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const colCount = this.getTableColCount(span)
    if (colCount <= 1) return false
    const active = this.getActiveTableCell(tab, span)
    const rawCol = targetCol ?? active?.col ?? colCount - 1
    if (rawCol < 0 || rawCol >= colCount) return false
    const nextRows = span.rows.map((r) => {
      const norm = normalizeRowCells(r.cells, colCount)
      norm.splice(rawCol, 1)
      return norm
    })
    const nextAligns: TableColumnAlign[] = new Array(colCount)
    for (let c = 0; c < colCount; c++) nextAligns[c] = span.alignments[c] ?? null
    nextAligns.splice(rawCol, 1)
    const nextFocusCol = Math.max(0, Math.min(rawCol, colCount - 2))
    return this.replaceTableSpan(tab, span, nextRows, nextAligns, { row: active?.row ?? 0, col: nextFocusCol })
  }

  setTableColumnAlignment(blockIndex: number, col: number, align: TableColumnAlign): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const colCount = this.getTableColCount(span)
    if (col < 0 || col >= colCount) return false
    const nextRows = span.rows.map((r) => normalizeRowCells(r.cells, colCount))
    const nextAligns: TableColumnAlign[] = new Array(colCount)
    for (let c = 0; c < colCount; c++) nextAligns[c] = span.alignments[c] ?? null
    nextAligns[col] = align
    const active = this.getActiveTableCell(tab, span)
    return this.replaceTableSpan(tab, span, nextRows, nextAligns, active ?? { row: 0, col })
  }

  resizeTable(blockIndex: number, targetRows: number, targetCols: number): boolean {
    if (this._readOnly) return false
    if (!Number.isInteger(targetRows) || !Number.isInteger(targetCols) || targetRows < 1 || targetCols < 1) {
      return false
    }
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const nextRows: string[][] = []
    for (let r = 0; r < targetRows; r++) {
      nextRows.push(r < span.rows.length ? normalizeRowCells(span.rows[r].cells, targetCols) : new Array<string>(targetCols).fill(''))
    }
    const nextAligns: TableColumnAlign[] = new Array(targetCols)
    for (let c = 0; c < targetCols; c++) {
      nextAligns[c] = span.alignments[c] ?? null
    }
    const active = this.getActiveTableCell(tab, span)
    const focusCell = active
      ? { row: Math.min(active.row, targetRows - 1), col: Math.min(active.col, targetCols - 1) }
      : { row: 0, col: 0 }
    return this.replaceTableSpan(tab, span, nextRows, nextAligns, focusCell)
  }

  deleteTable(blockIndex: number): boolean {
    if (this._readOnly) return false
    const tab = this._activeTab
    if (!tab) return false
    const span = this.resolveTableSpanContaining(tab, blockIndex)
    if (!span) return false
    const idx = tab.scanner.index
    const firstBlk = idx.getBlock(span.startIndex)
    const lastBlk = idx.getBlock(span.endIndex)
    const lastText = this.readBlockDisplayText(tab, lastBlk.byteStart, lastBlk.byteEnd)
    let startGlobal = firstBlk.utf16Start
    let endGlobal = lastBlk.utf16Start + lastText.length
    const totalUtf16 = tab.tree.utf16Length
    if (endGlobal < totalUtf16) {
      endGlobal += 1
    } else if (startGlobal > 0) {
      startGlobal -= 1
    }
    this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, '', {
      isolate: true,
      nextCaretGlobalUtf16: Math.max(0, startGlobal)
    })
    return true
  }

  private buildTableGroupElement(
    slot: DomBlockSlot,
    span: TableGroupSpan,
    factory: DomFactoryLike
  ): DomElementLike {
    const table = factory.createElement('table')
    table.setAttribute('class', 'mu-table')
    table.setAttribute('style', 'display:block;max-width:100%;overflow-x:auto')
    table.setAttribute('data-block-id', String(span.rows[0].blockId))
    table.setAttribute('data-block-index', String(span.startIndex))
    table.setAttribute('data-block-kind', 'table')
    table.setAttribute('data-table-group-end', String(span.endIndex))
    if (this._activeTab) {
      const activeCell = this.getActiveTableCell(this._activeTab, span)
      if (activeCell) {
        table.setAttribute('data-active-table-row', String(activeCell.row))
        table.setAttribute('data-active-table-col', String(activeCell.col))
        this._lastActiveTableEl = table
      }
    }
    for (let r = 0; r < span.rows.length; r++) {
      const row = span.rows[r]
      const tr = factory.createElement('tr')
      tr.setAttribute('data-block-id', String(row.blockId))
      tr.setAttribute('data-block-index', String(row.blockIndex))
      tr.setAttribute('data-block-kind', 'table')
      const colCount = Math.max(span.alignments.length, row.cells.length)
      for (let c = 0; c < colCount; c++) {
        const td = factory.createElement('td')
        td.setAttribute('class', 'mu-table-cell')
        td.setAttribute('data-table-row', String(r))
        td.setAttribute('data-table-col', String(c))
        const align = span.alignments[c] ?? null
        if (align) td.setAttribute('data-align', align)
        const contentSpan = factory.createElement('span')
        contentSpan.setAttribute('class', 'mu-table-cell-content')
        contentSpan.setAttribute('data-table-row', String(r))
        contentSpan.setAttribute('data-table-col', String(c))
        const cellText = row.cells[c] ?? ''
        if (cellText.includes('<br') || cellText.includes('<BR')) {
          const parts = cellText.split(/<br\s*\/?>/i)
          for (let p = 0; p < parts.length; p++) {
            if (p > 0) {
              const marker = factory.createElement('span')
              marker.setAttribute('class', 'mu-hide mu-html-tag mu-output-remove')
              marker.setAttribute('data-syntax', '<br>')
              marker.setAttribute('aria-hidden', 'true')
              marker.setAttribute('style', 'display:inline-block;width:0;height:0;overflow:hidden')
              contentSpan.appendChild(marker)
              contentSpan.appendChild(factory.createElement('br'))
            }
            if (parts[p].length > 0) {
              this.appendInlineOrPlainText(contentSpan, slot, parts[p], factory, false)
            }
          }
        } else {
          this.appendInlineOrPlainText(contentSpan, slot, cellText, factory, false)
        }
        td.appendChild(contentSpan)
        tr.appendChild(td)
      }
      table.appendChild(tr)
    }
    return table
  }

  private buildHeadingElement(
    slot: DomBlockSlot,
    level: number,
    blockId: number,
    blockIndex: number,
    text: string,
    factory: DomFactoryLike
  ): DomElementLike {
    const hEl = factory.createElement(`h${level}`)
    hEl.setAttribute('data-block-id', String(blockId))
    hEl.setAttribute('data-block-index', String(blockIndex))
    hEl.setAttribute('data-block-kind', 'heading')
    hEl.setAttribute('data-heading-level', String(level))
    hEl.setAttribute('aria-level', String(level))
    this.appendHeadingContent(hEl, slot, text, factory)
    return hEl
  }

  private syncHeadingSlotElement(
    entry: MountedSlotEntry,
    blockId: number,
    level: number,
    blockIndex: number,
    nextText: string,
    container: DomElementLike,
    factory: DomFactoryLike
  ): void {
    const headingLevel = Math.min(6, Math.max(1, Math.trunc(level) || 1))
    if (headingLevel > 1) {
      const nextTag = `H${headingLevel}`
      const curGroup = entry.groupEl
      if (curGroup && curGroup.tagName === nextTag) {
        curGroup.setAttribute('data-block-id', String(blockId))
        curGroup.setAttribute('data-block-index', String(blockIndex))
        curGroup.setAttribute('data-block-kind', 'heading')
        curGroup.setAttribute('data-heading-level', String(headingLevel))
        curGroup.setAttribute('aria-level', String(headingLevel))
        while (curGroup.firstChild) {
          const child = curGroup.firstChild
          curGroup.removeChild(child)
          if ('replaceData' in child) entry.slot.textNodes.push(child)
        }
        this.appendHeadingContent(curGroup, entry.slot, nextText, factory)
      } else {
        const nextGroup = this.buildHeadingElement(
          entry.slot,
          headingLevel,
          blockId,
          blockIndex,
          nextText,
          factory
        )
        const prevDom = curGroup ?? entry.slot.rootEl
        if (entry.groupEl) {
          this.replaceEntryGroupDom(entry, nextGroup, container)
        } else {
          container.insertBefore(nextGroup, prevDom)
          container.removeChild(prevDom)
          entry.groupEl = nextGroup
          if (this._activeBlockEls.has(prevDom)) {
            updateClassToken(prevDom, 'mu-active', false)
            this._activeBlockEls.delete(prevDom)
            if (this._selectionActive) {
              updateClassToken(nextGroup, 'mu-active', true)
              this._activeBlockEls.add(nextGroup)
            }
          }
        }
      }
      entry.text = nextText
      return
    }
    if (entry.groupEl) {
      this.replaceEntryGroupDom(entry, entry.slot.rootEl, container)
      this.clearElementChildren(entry.slot.rootEl)
      entry.slot.textNodes.length = 0
      this.renderBlockTextContent(entry.slot, BlockKind.Heading, BlockFlag.None, '', nextText, factory)
    } else {
      this.renderBlockTextContent(entry.slot, BlockKind.Heading, BlockFlag.None, entry.text, nextText, factory)
    }
    entry.text = nextText
  }

  private toggleCalloutFold(blockIndex: number, toggleBtn: DomElementLike): void {
    const tab = this._activeTab
    if (!tab) return
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return
    const blk = idx.getBlock(blockIndex)
    if (blk.kind !== BlockKind.Callout) return
    const header = parseCalloutHeaderLine(this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd))
    if (!header || !header.foldable) return
    const prevCollapsed = tab.calloutFoldOverrides.get(blk.id) ?? header.defaultCollapsed
    const nextCollapsed = !prevCollapsed
    tab.calloutFoldOverrides.set(blk.id, nextCollapsed)
    const entry = this._mountedByIndex.get(blockIndex)
    if (entry?.groupEl) {
      updateClassToken(entry.groupEl, 'mu-callout-collapsed', nextCollapsed)
      for (let i = 0; i < entry.groupEl.childNodes.length; i++) {
        const ch = entry.groupEl.childNodes[i]
        if ('replaceData' in ch) continue
        if (ch.getAttribute('class')?.split(/\s+/).includes('mu-alert-header')) continue
        const styled = ch as DomElementLike & { style?: { display?: string } }
        if (styled.style) {
          styled.style.display = nextCollapsed ? 'none' : ''
        }
      }
    }
    toggleBtn.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true')
    if (nextCollapsed && tab.selection) {
      const span = this.resolveCalloutGroupSpan(tab, blockIndex)
      if (span && tab.selection.focus.blockIndex > span.startIndex && tab.selection.focus.blockIndex <= span.endIndex) {
        this.setSelection(makeCollapsedSelection({ blockIndex: span.startIndex, utf16Offset: 0 }, 'leading'))
      }
    }
    this.syncMountedBlockHeights(tab)
    this.refreshVirtualSpacersFromIndex(tab)
    if (!this._isBackfillingViewport && this.needsViewportBackfill(tab)) {
      this.backfillViewport()
    }
  }

  private jumpToFootnoteReference(footnoteId: string): void {
    const tab = this._activeTab
    if (!tab || !footnoteId) return
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    const targetLower = footnoteId.toLowerCase()
    for (let i = 0; i < idx.count; i++) {
      const b = idx.getBlock(i)
      if (
        b.kind === BlockKind.Code ||
        b.kind === BlockKind.MathBlock ||
        b.kind === BlockKind.Frontmatter ||
        b.kind === BlockKind.HtmlBlock ||
        b.kind === BlockKind.FootnoteDef ||
        b.kind === BlockKind.Blank ||
        b.kind === BlockKind.ThematicBreak
      ) {
        continue
      }
      const lineText = this.readBlockDisplayText(tab, b.byteStart, b.byteEnd)
      if (lineText.indexOf('[^') === -1) continue
      const hitOffset = findFirstFootnoteRefInText(lineText, targetLower)
      if (hitOffset >= 0) {
        this.expandCollapsedTarget(tab, i)
        this.revealBlock(i, { viewportOffset: 120 })
        this.setSelection(makeCollapsedSelection({ blockIndex: i, utf16Offset: hitOffset }, 'trailing'))
        return
      }
    }
  }

  private resolveHtmlGroupSpan(tab: InternalTabState, startIndex: number): HtmlGroupSpan | null {
    const idx = tab.scanner.index
    const total = idx.count
    if (startIndex < 0 || startIndex >= total) return null
    const first = idx.getBlock(startIndex)
    if (first.kind !== BlockKind.HtmlBlock) return null
    if (startIndex > 0 && idx.getBlock(startIndex - 1).kind === BlockKind.HtmlBlock) return null
    if (this.findOwningHtmlGroupStart(tab, startIndex) >= 0) return null
    const firstLine = this.readBlockDisplayText(tab, first.byteStart, first.byteEnd)
    const lines: string[] = [firstLine]
    let endIndex = startIndex
    const limit = Math.min(total - 1, startIndex + MAX_HTML_GROUP_LINES - 1)
    const openMatch = /^<([a-zA-Z][\w-]*)(\s[^<>]*)?>$/.exec(firstLine.trim())
    const expectedClose = openMatch ? `</${openMatch[1].toLowerCase()}>` : null
    for (let j = startIndex + 1; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind === BlockKind.HtmlBlock) {
        lines.push(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd))
        endIndex = j
        continue
      }
      if (expectedClose && b.kind === BlockKind.Blank && j + 1 <= limit) {
        const after = idx.getBlock(j + 1)
        if (after.kind === BlockKind.HtmlBlock) {
          const afterLine = this.readBlockDisplayText(tab, after.byteStart, after.byteEnd)
          if (afterLine.trim().toLowerCase() === expectedClose) {
            lines.push(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd))
            lines.push(afterLine)
            endIndex = j + 1
            break
          }
        }
      }
      break
    }
    return {
      startIndex,
      endIndex,
      blockId: first.id,
      rawText: lines.join('\n')
    }
  }

  private findOwningHtmlGroupStart(tab: InternalTabState, blockIndex: number): number {
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    const curBlk = idx.getBlock(blockIndex)
    if (curBlk.kind === BlockKind.Blank && blockIndex >= 1 && blockIndex + 1 < idx.count) {
      const prev = idx.getBlock(blockIndex - 1)
      const next = idx.getBlock(blockIndex + 1)
      if (prev.kind === BlockKind.HtmlBlock && next.kind === BlockKind.HtmlBlock) {
        const openMatch = /^<([a-zA-Z][\w-]*)(\s[^<>]*)?>$/.exec(
          this.readBlockDisplayText(tab, prev.byteStart, prev.byteEnd).trim()
        )
        const closeText = this.readBlockDisplayText(tab, next.byteStart, next.byteEnd).trim().toLowerCase()
        if (openMatch && closeText === `</${openMatch[1].toLowerCase()}>`) {
          return blockIndex - 1
        }
      }
      return -1
    }
    if (curBlk.kind !== BlockKind.HtmlBlock) return -1
    const floor = Math.max(0, blockIndex - MAX_HTML_GROUP_LINES + 1)
    let start = blockIndex
    for (let j = blockIndex - 1; j >= floor; j--) {
      if (idx.getBlock(j).kind !== BlockKind.HtmlBlock) break
      start = j
    }
    if (start < blockIndex) return start
    if (blockIndex >= 2 && idx.getBlock(blockIndex - 1).kind === BlockKind.Blank && idx.getBlock(blockIndex - 2).kind === BlockKind.HtmlBlock) {
      const openMatch = /^<([a-zA-Z][\w-]*)(\s[^<>]*)?>$/.exec(
        this.readBlockDisplayText(tab, idx.getBlock(blockIndex - 2).byteStart, idx.getBlock(blockIndex - 2).byteEnd).trim()
      )
      const curText = this.readBlockDisplayText(tab, curBlk.byteStart, curBlk.byteEnd).trim().toLowerCase()
      if (openMatch && curText === `</${openMatch[1].toLowerCase()}>`) {
        return blockIndex - 2
      }
    }
    return -1
  }

  private resolveMathGroupSpan(
    tab: InternalTabState,
    startIndex: number
  ): { startIndex: number; endIndex: number; blockId: number; rawText: string; tex: string } | null {
    const MAX_MATH_GROUP_LINES = 500
    const idx = tab.scanner.index
    const total = idx.count
    if (startIndex < 0 || startIndex >= total) return null
    const first = idx.getBlock(startIndex)
    if (first.kind !== BlockKind.MathBlock) return null
    if (this.findOwningMathGroupStart(tab, startIndex) >= 0) return null

    const firstLine = this.readBlockDisplayText(tab, first.byteStart, first.byteEnd)
    const extractSingleTex = (raw: string): string => {
      const trimmed = raw.replace(/\r\n/g, '\n').trim()
      if (!trimmed.startsWith('$$')) return trimmed
      const afterOpen = trimmed.slice(2)
      return (afterOpen.endsWith('$$') && afterOpen.length >= 2
        ? afterOpen.slice(0, -2)
        : afterOpen
      ).trim()
    }

    if ((first.flags & BlockFlag.ClosedFence) !== 0) {
      return {
        startIndex,
        endIndex: startIndex,
        blockId: first.id,
        rawText: firstLine,
        tex: extractSingleTex(firstLine)
      }
    }

    const lines: string[] = [firstLine]
    let endIndex = startIndex
    let closed = false
    const limit = Math.min(total - 1, startIndex + MAX_MATH_GROUP_LINES - 1)
    for (let j = startIndex + 1; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.MathBlock) break
      lines.push(this.readBlockDisplayText(tab, b.byteStart, b.byteEnd))
      endIndex = j
      if ((b.flags & BlockFlag.ClosedFence) !== 0) {
        closed = true
        break
      }
    }
    const rawText = lines.join('\n')
    const bodyLines = closed ? lines.slice(1, -1) : lines.slice(1)
    return {
      startIndex,
      endIndex,
      blockId: first.id,
      rawText,
      tex: bodyLines.join('\n').trim()
    }
  }

  private findOwningMathGroupStart(tab: InternalTabState, blockIndex: number): number {
    const MAX_MATH_GROUP_LINES = 500
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    if (idx.getBlock(blockIndex).kind !== BlockKind.MathBlock) return -1
    const floor = Math.max(0, blockIndex - MAX_MATH_GROUP_LINES + 1)
    let start = blockIndex
    for (let j = blockIndex - 1; j >= floor; j--) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.MathBlock) break
      if ((b.flags & BlockFlag.ClosedFence) !== 0) break
      start = j
    }
    return start < blockIndex ? start : -1
  }

  private buildMathGroupElement(
    slot: DomBlockSlot,
    span: { startIndex: number; endIndex: number; blockId: number; rawText: string; tex: string },
    factory: DomFactoryLike
  ): DomElementLike {
    const figure = factory.createElement('figure')
    figure.setAttribute('class', 'mu-math-block')
    figure.setAttribute('data-block-id', String(span.blockId))
    figure.setAttribute('data-block-index', String(span.startIndex))
    figure.setAttribute('data-block-kind', 'math-block')
    figure.setAttribute('data-math-group-end', String(span.endIndex))
    figure.setAttribute('data-math-tex', span.tex)
    const container = factory.createElement('div')
    container.setAttribute('class', 'mu-math-container')
    const pre = factory.createElement('pre')
    pre.setAttribute('class', 'mu-math-source')
    pre.appendChild(factory.createTextNode(span.rawText))
    container.appendChild(pre)
    figure.appendChild(container)
    void slot
    return figure
  }

  private buildHtmlGroupElement(
    slot: DomBlockSlot,
    span: HtmlGroupSpan,
    factory: DomFactoryLike
  ): DomElementLike {
    const figure = factory.createElement('figure')
    const anchorIds = parsePureEmptyAnchorBlock(span.rawText)
    figure.setAttribute(
      'class',
      anchorIds ? 'mu-html-block mu-empty-anchor-block' : 'mu-html-block'
    )
    figure.setAttribute('data-block-id', String(span.blockId))
    figure.setAttribute('data-block-index', String(span.startIndex))
    figure.setAttribute('data-block-kind', 'html-block')
    figure.setAttribute('data-html-group-end', String(span.endIndex))
    if (anchorIds) {
      figure.setAttribute('data-empty-anchor-only', 'true')
      figure.setAttribute('data-anchor-id', anchorIds[0])
      figure.setAttribute('aria-hidden', 'true')
      for (let k = 1; k < anchorIds.length; k++) {
        const targetEl = factory.createElement('span')
        targetEl.setAttribute('class', 'mu-empty-anchor-target')
        targetEl.setAttribute('data-anchor-id', anchorIds[k])
        targetEl.setAttribute('aria-hidden', 'true')
        figure.appendChild(targetEl)
      }
      const preview = factory.createElement('div')
      preview.setAttribute('class', 'mu-html-preview')
      figure.appendChild(preview)
      void slot
      return figure
    }
    const preview = factory.createElement('div')
    preview.setAttribute('class', 'mu-html-preview')
    const pre = factory.createElement('pre')
    const code = factory.createElement('code')
    // Strictly pure DOM text node: no raw HTML parsing or script execution
    code.appendChild(factory.createTextNode(span.rawText))
    pre.appendChild(code)
    preview.appendChild(pre)
    figure.appendChild(preview)
    void slot
    return figure
  }

  private resolveCalloutGroupSpan(tab: InternalTabState, startIndex: number): CalloutGroupSpan | null {
    const idx = tab.scanner.index
    const total = idx.count
    if (startIndex < 0 || startIndex >= total) return null
    const first = idx.getBlock(startIndex)
    if (first.kind !== BlockKind.Callout) return null
    const header = parseCalloutHeaderLine(this.readBlockDisplayText(tab, first.byteStart, first.byteEnd))
    if (!header) return null
    const bodyLines: CalloutGroupSpan['bodyLines'] = []
    let endIndex = startIndex
    const limit = Math.min(total - 1, startIndex + MAX_CALLOUT_GROUP_LINES - 1)
    for (let j = startIndex + 1; j <= limit; j++) {
      const b = idx.getBlock(j)
      if (b.kind !== BlockKind.BlockQuote) break
      const rawLine = this.readBlockDisplayText(tab, b.byteStart, b.byteEnd)
      const quoted = parseBlockQuoteLine(rawLine)
      bodyLines.push({
        blockIndex: j,
        blockId: b.id,
        content: quoted ? quoted.content : rawLine,
        contentOffset: quoted ? rawLine.length - quoted.content.length : 0
      })
      endIndex = j
    }
    return {
      startIndex,
      endIndex,
      header,
      headerBlockId: first.id,
      bodyLines
    }
  }

  private findOwningCalloutGroupStart(tab: InternalTabState, blockIndex: number): number {
    const idx = tab.scanner.index
    if (blockIndex <= 0 || blockIndex >= idx.count) return -1
    if (idx.getBlock(blockIndex).kind !== BlockKind.BlockQuote) return -1
    const floor = Math.max(0, blockIndex - MAX_CALLOUT_GROUP_LINES + 1)
    for (let j = blockIndex - 1; j >= floor; j--) {
      const k = idx.getBlock(j).kind
      if (k === BlockKind.Callout) return j
      if (k !== BlockKind.BlockQuote) return -1
    }
    return -1
  }

  private buildCalloutGroupElement(
    tab: InternalTabState,
    slot: DomBlockSlot,
    span: CalloutGroupSpan,
    factory: DomFactoryLike
  ): DomElementLike {
    const bq = factory.createElement('blockquote')
    const classes = ['mu-alert', `mu-alert-${span.header.kind}`]
    const collapsed = span.header.foldable
      ? (tab.calloutFoldOverrides.get(span.headerBlockId) ?? span.header.defaultCollapsed)
      : false
    if (span.header.foldable) {
      classes.push('mu-callout')
      if (collapsed) classes.push('mu-callout-collapsed')
      // Keep source fold attribute intact so selectors matching [data-callout-fold="collapsed"] stay valid across toggles
      bq.setAttribute('data-callout-fold', span.header.defaultCollapsed ? 'collapsed' : 'expanded')
    }
    bq.setAttribute('class', classes.join(' '))
    bq.setAttribute('data-block-id', String(span.headerBlockId))
    bq.setAttribute('data-block-index', String(span.startIndex))
    bq.setAttribute('data-block-kind', 'blockquote')
    bq.setAttribute('data-callout-group-end', String(span.endIndex))

    const headerEl = factory.createElement('div')
    headerEl.setAttribute('class', 'mu-alert-header')
    headerEl.setAttribute('contenteditable', 'false')

    const titleWrap = factory.createElement('span')
    titleWrap.setAttribute('class', 'mu-alert-title')
    const iconWrap = factory.createElement('span')
    iconWrap.setAttribute('class', 'mu-alert-icon')
    iconWrap.appendChild(createAlertIconSvg(span.header.kind, factory))
    titleWrap.appendChild(iconWrap)
    const titleText = factory.createElement('span')
    titleText.setAttribute('class', 'mu-alert-title-text')
    titleText.appendChild(factory.createTextNode(span.header.title))
    titleWrap.appendChild(titleText)
    headerEl.appendChild(titleWrap)

    if (span.header.foldable) {
      const toggleBtn = factory.createElement('button')
      toggleBtn.setAttribute('type', 'button')
      toggleBtn.setAttribute('class', 'mu-callout-toggle')
      toggleBtn.setAttribute('aria-label', 'Toggle callout')
      toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
      toggleBtn.appendChild(factory.createTextNode('▾'))
      headerEl.appendChild(toggleBtn)
    }
    bq.appendChild(headerEl)

    for (let i = 0; i < span.bodyLines.length; i++) {
      const line = span.bodyLines[i]
      const p = factory.createElement('p')
      p.setAttribute('class', 'mu-paragraph')
      p.setAttribute('data-block-id', String(line.blockId))
      p.setAttribute('data-block-index', String(line.blockIndex))
      p.setAttribute('data-block-kind', 'blockquote')
      if (line.contentOffset > 0) {
        p.setAttribute('data-content-offset', String(line.contentOffset))
      }
      if (collapsed) {
        const styled = p as DomElementLike & { style?: { display?: string } }
        if (styled.style) {
          styled.style.display = 'none'
        }
      }
      const contentSpan = factory.createElement('span')
      contentSpan.setAttribute('class', 'mu-paragraph-content')
      this.appendInlineOrPlainText(contentSpan, slot, line.content, factory)
      p.appendChild(contentSpan)
      bq.appendChild(p)
    }
    return bq
  }

  private renderFootnoteDefContent(
    slot: DomBlockSlot,
    parsed: ParsedFootnoteDef,
    factory: DomFactoryLike,
    baseOffset = 0
  ): void {
    const root = slot.rootEl
    clearCodeDomChildren(root)
    clearStructuredBlockAttributes(root)
    slot.textNodes.length = 0
    updateClassToken(root, 'mu-footnote', true)
    root.setAttribute('data-footnote-id', parsed.id)
    if (baseOffset > 0) {
      root.setAttribute('data-content-offset', String(baseOffset))
    }

    const inputEl = factory.createElement('span')
    inputEl.setAttribute('class', 'mu-footnote-input')
    inputEl.appendChild(factory.createTextNode(parsed.id))
    root.appendChild(inputEl)

    const p = factory.createElement('p')
    p.setAttribute('class', 'mu-paragraph')
    const contentSpan = factory.createElement('span')
    contentSpan.setAttribute('class', 'mu-paragraph-content')
    if (baseOffset > 0) {
      contentSpan.setAttribute('data-content-offset', String(baseOffset))
    }
    this.appendInlineOrPlainText(contentSpan, slot, parsed.body, factory, true, baseOffset)
    p.appendChild(contentSpan)
    root.appendChild(p)

    const backlink = factory.createElement('i')
    backlink.setAttribute('class', 'mu-footnote-backlink')
    backlink.setAttribute('data-footnote-backlink', parsed.id)
    backlink.setAttribute('role', 'button')
    backlink.setAttribute('aria-label', 'Jump to footnote reference')
    backlink.appendChild(factory.createTextNode('↩︎'))
    root.appendChild(backlink)
  }

  private renderBlockQuoteContent(
    slot: DomBlockSlot,
    quoted: ParsedQuoteLine,
    factory: DomFactoryLike,
    contentOffset = 0
  ): void {
    const root = slot.rootEl
    clearCodeDomChildren(root)
    clearStructuredBlockAttributes(root)
    slot.textNodes.length = 0
    updateClassToken(root, 'mu-block-quote', true)
    root.setAttribute('data-quote-depth', String(quoted.depth))
    if (contentOffset > 0) {
      root.setAttribute('data-content-offset', String(contentOffset))
    }
    let target = root
    for (let d = 1; d < quoted.depth; d++) {
      const inner = factory.createElement('blockquote')
      target.appendChild(inner)
      target = inner
    }
    if (quoted.content.length > 0) {
      const p = factory.createElement('p')
      p.setAttribute('class', 'mu-paragraph')
      const contentSpan = factory.createElement('span')
      contentSpan.setAttribute('class', 'mu-paragraph-content')
      this.appendInlineOrPlainText(contentSpan, slot, quoted.content, factory)
      p.appendChild(contentSpan)
      target.appendChild(p)
    }
  }

  private refreshMountedCodeBlocks(): void {
    const tab = this._activeTab
    const factory = this._factory
    if (!tab || !factory || this._mountedByIndex.size === 0) return
    const idx = tab.scanner.index
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex < 0 || blockIndex >= idx.count) continue
      const blk = idx.getBlock(blockIndex)
      if (blk.kind !== BlockKind.Code || entry.nodeView) continue
      const span = this.resolveFencedCodeSpan(tab, blockIndex)
      if (span) {
        this.renderFencedCodeBlock(entry.slot, span, factory)
      }
    }
  }

  patchMountedBlock(blockIndex: number): boolean {
    const tab = this._activeTab
    const factory = this._factory
    if (!tab || !factory) return false
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const blk = idx.getBlock(blockIndex)
    const entry = this._mountedByIndex.get(blockIndex)
    if (!entry) {
      if (blk.kind === BlockKind.Code) {
        const openIdx = this.findOwningFencedCodeOpen(tab, blockIndex)
        if (openIdx >= 0) {
          const openEntry = this._mountedByIndex.get(openIdx)
          if (openEntry && !openEntry.nodeView) {
            const span = this.resolveFencedCodeSpan(tab, openIdx)
            if (span) {
              this.renderFencedCodeBlock(openEntry.slot, span, factory)
              return true
            }
          }
        }
      }
      if (blk.kind === BlockKind.ListItem && (blk.flags & BlockFlag.TaskList) === 0) {
        const startIdx = this.findOwningListGroupStart(tab, blockIndex)
        if (startIdx >= 0) {
          const startEntry = this._mountedByIndex.get(startIdx)
          if (startEntry && startEntry.groupEl && this._container) {
            const span = this.resolveListGroupSpan(tab, startIdx)
            if (span) {
              const nextGroup = this.buildListGroupElement(startEntry.slot, span, factory)
              this.replaceEntryGroupDom(startEntry, nextGroup, this._container)
              return true
            }
          }
        }
      }
      if (blk.kind === BlockKind.Table) {
        const startIdx = this.findOwningTableGroupStart(tab, blockIndex)
        if (startIdx >= 0) {
          const startEntry = this._mountedByIndex.get(startIdx)
          if (startEntry && startEntry.groupEl && this._container) {
            const rowText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
            if (this.patchTableRowInPlace(startEntry.groupEl, blockIndex, rowText, factory)) {
              return true
            }
            const span = this.resolveTableGroupSpan(tab, startIdx)
            if (span) {
              const nextGroup = this.buildTableGroupElement(startEntry.slot, span, factory)
              this.replaceEntryGroupDom(startEntry, nextGroup, this._container)
              return true
            }
          }
        }
      }
      if (blk.kind === BlockKind.MathBlock) {
        const startIdx = this.findOwningMathGroupStart(tab, blockIndex)
        if (startIdx >= 0) {
          const startEntry = this._mountedByIndex.get(startIdx)
          if (startEntry && startEntry.groupEl && this._container) {
            const span = this.resolveMathGroupSpan(tab, startIdx)
            if (span) {
              const nextGroup = this.buildMathGroupElement(startEntry.slot, span, factory)
              this.replaceEntryGroupDom(startEntry, nextGroup, this._container)
              return true
            }
          }
        }
      }
      if (blk.kind === BlockKind.HtmlBlock) {
        const startIdx = this.findOwningHtmlGroupStart(tab, blockIndex)
        if (startIdx >= 0) {
          const startEntry = this._mountedByIndex.get(startIdx)
          if (startEntry && startEntry.groupEl && this._container) {
            const span = this.resolveHtmlGroupSpan(tab, startIdx)
            if (span) {
              const nextGroup = this.buildHtmlGroupElement(startEntry.slot, span, factory)
              this.replaceEntryGroupDom(startEntry, nextGroup, this._container)
              return true
            }
          }
        }
      }
      if (blk.kind === BlockKind.BlockQuote) {
        const startIdx = this.findOwningCalloutGroupStart(tab, blockIndex)
        if (startIdx >= 0) {
          const startEntry = this._mountedByIndex.get(startIdx)
          if (startEntry && startEntry.groupEl && this._container) {
            const span = this.resolveCalloutGroupSpan(tab, startIdx)
            if (span) {
              const nextGroup = this.buildCalloutGroupElement(tab, startEntry.slot, span, factory)
              this.replaceEntryGroupDom(startEntry, nextGroup, this._container)
              return true
            }
          }
        }
      }
      return false
    }
    if (entry.blockId !== blk.id) return false

    if (entry.groupEl && this._container && blk.kind === BlockKind.MathBlock) {
      const span = this.resolveMathGroupSpan(tab, blockIndex)
      if (span) {
        const nextGroup = this.buildMathGroupElement(entry.slot, span, factory)
        this.replaceEntryGroupDom(entry, nextGroup, this._container)
        entry.text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }

    if (entry.groupEl && this._container && blk.kind === BlockKind.HtmlBlock) {
      const span = this.resolveHtmlGroupSpan(tab, blockIndex)
      if (span) {
        const nextGroup = this.buildHtmlGroupElement(entry.slot, span, factory)
        this.replaceEntryGroupDom(entry, nextGroup, this._container)
        entry.text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }

    if (entry.groupEl && this._container && blk.kind === BlockKind.Callout) {
      const span = this.resolveCalloutGroupSpan(tab, blockIndex)
      if (span) {
        const nextGroup = this.buildCalloutGroupElement(tab, entry.slot, span, factory)
        this.replaceEntryGroupDom(entry, nextGroup, this._container)
        entry.text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }

    if (entry.groupEl && this._container && blk.kind === BlockKind.Table) {
      const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
      if (this.patchTableRowInPlace(entry.groupEl, blockIndex, nextText, factory)) {
        entry.text = nextText
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
      const span = this.resolveTableGroupSpan(tab, blockIndex)
      if (span) {
        const nextGroup = this.buildTableGroupElement(entry.slot, span, factory)
        this.replaceEntryGroupDom(entry, nextGroup, this._container)
        entry.text = nextText
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }

    if (entry.groupEl && this._container && blk.kind === BlockKind.ListItem && (blk.flags & BlockFlag.TaskList) === 0) {
      const span = this.resolveListGroupSpan(tab, blockIndex)
      if (span) {
        if (this.tryPatchListGroupItemInPlace(entry, span, blockIndex, factory)) {
          entry.text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          entry.version = tab.blockVersions.get(blk.id) ?? 0
          entry.scanEpoch = tab.scanEpoch
          return true
        }
        const nextGroup = this.buildListGroupElement(entry.slot, span, factory)
        this.replaceEntryGroupDom(entry, nextGroup, this._container)
        entry.text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }

    this.applyBlockAttributes(entry.slot, blk.kind, blk.level, blk.id, blockIndex, blk.flags, blk.indent)
    const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    if (entry.nodeView) {
      const updated = entry.nodeView.update({ blockIndex, rawText: nextText })
      if (!updated) {
        this.unmountEntryNodeView(entry)
        this.populateSlotContent(entry, factory, blockIndex, blk.id, blk.kind, blk.flags, nextText)
      }
      entry.text = nextText
      entry.version = tab.blockVersions.get(blk.id) ?? 0
      entry.scanEpoch = tab.scanEpoch
      return true
    }
    if (
      blk.kind === BlockKind.Heading &&
      this._container &&
      this._extensions.getNodeViewProviders(blk.kind).length === 0
    ) {
      this.syncHeadingSlotElement(entry, blk.id, blk.level, blockIndex, nextText, this._container, factory)
      entry.version = tab.blockVersions.get(blk.id) ?? 0
      entry.scanEpoch = tab.scanEpoch
      return true
    }
    if (blk.kind === BlockKind.Code) {
      const span = this.resolveFencedCodeSpan(tab, blockIndex)
      if (span) {
        this.renderFencedCodeBlock(entry.slot, span, factory)
        entry.text = nextText
        entry.version = tab.blockVersions.get(blk.id) ?? 0
        entry.scanEpoch = tab.scanEpoch
        return true
      }
    }
    this.renderBlockTextContent(entry.slot, blk.kind, blk.flags, entry.text, nextText, factory)
    entry.text = nextText
    entry.version = tab.blockVersions.get(blk.id) ?? 0
    entry.scanEpoch = tab.scanEpoch
    return true
  }

  undo(): boolean {
    const tab = this._activeTab
    if (!tab || this._readOnly || this._imeBridge?.isComposing) return false
    this._lastAutoReplace = null
    const res = tab.history.undo(tab.tree)
    if (!res) return false
    this.invalidateActiveTokenCache(tab)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, res.affectedRange)
    if (res.selectionAfter) {
      tab.selection = res.selectionAfter
    }
    if (scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blkId = tab.scanner.index.getBlockId(scanStats.startBlock)
      tab.blockVersions.set(blkId, (tab.blockVersions.get(blkId) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    this.syncHighlightLayer()
    if (tab.selection) {
      this.syncActiveBlockClasses()
      this.emitSelectionChange(tab, tab.selection)
      this.syncEditContextFromSelection(tab, tab.selection)
      if (!this._imeBridge?.isComposing) {
        this.syncDomSelection(tab, tab.selection)
      }
    }
    this.emitContentChange(tab.tree.version, [
      res.affectedRange.byteOffset,
      res.affectedRange.byteOffset + res.affectedRange.newLength
    ])
    return true
  }

  redo(): boolean {
    const tab = this._activeTab
    if (!tab || this._readOnly || this._imeBridge?.isComposing) return false
    this._lastAutoReplace = null
    const res = tab.history.redo(tab.tree)
    if (!res) return false
    this.invalidateActiveTokenCache(tab)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, res.affectedRange)
    if (res.selectionAfter) {
      tab.selection = res.selectionAfter
    }
    if (scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blkId = tab.scanner.index.getBlockId(scanStats.startBlock)
      tab.blockVersions.set(blkId, (tab.blockVersions.get(blkId) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    this.syncHighlightLayer()
    if (tab.selection) {
      this.syncActiveBlockClasses()
      this.emitSelectionChange(tab, tab.selection)
      this.syncEditContextFromSelection(tab, tab.selection)
      if (!this._imeBridge?.isComposing) {
        this.syncDomSelection(tab, tab.selection)
      }
    }
    this.emitContentChange(tab.tree.version, [
      res.affectedRange.byteOffset,
      res.affectedRange.byteOffset + res.affectedRange.newLength
    ])
    return true
  }

  search(
    query: string,
    opts?: { caseSensitive?: boolean; wholeWord?: boolean; regexp?: boolean }
  ): SearchHandle {
    const tab = this._activeTab
    if (!tab || query.length === 0) {
      this._activeSearchHits = []
      if (tab) tab.activeSearchHitIndex = -1
      this._highlightLayer.clear('inkivaya-search-match')
      this._highlightLayer.clear('inkivaya-search-active')
      this._hasActiveHighlights = Boolean(
        tab &&
        ((tab.selection && !tab.selection.isCollapsed) || (tab.preedit && tab.preedit.text.length > 0))
      )
      return {
        total: 0,
        jumpTo: () => false,
        clear: () => {
          this._highlightLayer.clear('inkivaya-search-match')
          this._highlightLayer.clear('inkivaya-search-active')
        }
      }
    }
    const snap = captureSnapshot(tab.tree)
    const hits = this._searchEngine.searchImmediate(snap, {
      query,
      caseSensitive: opts?.caseSensitive,
      wholeWord: opts?.wholeWord,
      regexp: opts?.regexp
    })
    snap.release()
    this._activeSearchHits = hits
    tab.activeSearchHitIndex = hits.length > 0 ? 0 : -1
    this.syncHighlightLayer()

    return {
      total: hits.length,
      jumpTo: (index: number) => {
        if (index < 0 || index >= this._activeSearchHits.length) return false
        const hit = this._activeSearchHits[index]
        tab.activeSearchHitIndex = index
        const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
        const blkIdx = idx.findBlockAtByte(hit.byteStart)
        this.expandCollapsedTarget(tab, blkIdx)
        const ok = this.revealBlock(blkIdx, { viewportOffset: 24 })
        if (ok && blkIdx >= 0 && blkIdx < idx.count) {
          const blk = idx.getBlock(blkIdx)
          const localOffset = sharedTextDecoder.decode(
            tab.tree.readSlice(blk.byteStart, Math.min(Math.max(hit.byteStart, blk.byteStart), blk.byteEnd))
          ).length
          const nextRange = makeCollapsedSelection({ blockIndex: blkIdx, utf16Offset: localOffset }, 'trailing')
          const activeEl = (globalThis as { document?: { activeElement?: unknown } }).document?.activeElement
          const focusOutsideEditor = Boolean(
            this._container &&
            activeEl &&
            activeEl !== this._container &&
            !isNodeInsideContainer(this._container, activeEl)
          )
          if (focusOutsideEditor) {
            // Preserve DOM focus/selection when jumpTo() runs from the Find bar or another external input.
            tab.selection = nextRange
            this.syncActiveBlockClasses()
            this.emitSelectionChange(tab, nextRange)
            this.syncEditContextFromSelection(tab, nextRange)
          } else {
            this.setSelection(nextRange)
          }
        }
        this.syncHighlightLayer()
        return ok
      },
      clear: () => {
        this._activeSearchHits = []
        tab.activeSearchHitIndex = -1
        this._highlightLayer.clear('inkivaya-search-match')
        this._highlightLayer.clear('inkivaya-search-active')
      }
    }
  }

  getTOC(): TocEntry[] {
    return this.getOutlineSnapshot()
  }

  getOutlineSnapshot(): TocEntry[] {
    const tab = this._activeTab
    if (!tab) return []
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    tab.outlineIndex.ensureSynced(idx, tab.tree, tab.tree.version)
    return tab.outlineIndex.getSnapshot()
  }

  getActiveHeadingAtY(y: number): ActiveOutlineHeading | null {
    const tab = this._activeTab
    if (!tab) return null
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    tab.outlineIndex.ensureSynced(idx, tab.tree, tab.tree.version)
    return tab.outlineIndex.findActiveHeadingAtY(idx, y)
  }

  private notifyOutlineAfterSingleBlock(tab: InternalTabState, blockIndex: number): void {
    const changed = tab.outlineIndex.patchSingleBlock(
      tab.scanner.index,
      tab.tree,
      blockIndex,
      tab.tree.version
    )
    if (changed && this._outlineListeners.size > 0) {
      this.emitOutlineChange(tab)
    }
  }

  private notifyOutlineAfterRescan(tab: InternalTabState, scanStats?: RescanStats): void {
    if (scanStats && tab.outlineIndex.synced) {
      const changed = tab.outlineIndex.patchRange(
        tab.scanner.index,
        tab.tree,
        scanStats.startBlock,
        scanStats.deletedCount,
        scanStats.insertedCount,
        tab.tree.version
      )
      if (changed && this._outlineListeners.size > 0) {
        this.emitOutlineChange(tab)
      }
      return
    }
    tab.outlineIndex.invalidate()
    if (this._outlineListeners.size > 0) {
      const idx = tab.scanner.index
      if (tab.outlineIndex.rebuild(idx, tab.tree, tab.tree.version)) {
        this.emitOutlineChange(tab)
      }
    }
  }

  private emitOutlineChange(tab: InternalTabState): void {
    const snapshot = tab.outlineIndex.getSnapshot()
    for (const listener of this._outlineListeners) {
      listener(snapshot)
    }
  }

  scrollTo(scrollTop: number): void {
    const tab = this._activeTab
    if (!tab) return
    const nextScrollTop = Math.max(0, scrollTop)
    if (nextScrollTop === tab.scrollTop) return
    const scrollEl = this._container as (DomElementLike & {
      scrollTop?: number
      scrollHeight?: number
      clientHeight?: number
    }) | null
    const prevSh = typeof scrollEl?.scrollHeight === 'number' ? scrollEl.scrollHeight : 0
    const ch = typeof scrollEl?.clientHeight === 'number' ? scrollEl.clientHeight : 0
    const wasAtBottom =
      scrollEl !== null &&
      ch > 0 &&
      prevSh > ch &&
      nextScrollTop >= prevSh - ch - 2
    if (this._resizeAnchor && Date.now() < this._resizeSettleUntil && !wasAtBottom) {
      if (scrollEl && typeof scrollEl.scrollTop === 'number' && Math.abs(scrollEl.scrollTop - tab.scrollTop) > 1) {
        scrollEl.scrollTop = tab.scrollTop
      }
      return
    }
    this._resizeAnchor = null
    this._resizeSettleUntil = 0
    this._isScrolling = true
    if (this._scrollIdleTimer !== null) {
      clearTimeout(this._scrollIdleTimer)
    }
    this._scrollIdleTimer = setTimeout(() => {
      this.onScrollIdle()
    }, 120)
    tab.scrollTop = nextScrollTop
    this.renderViewport()
    // Keep scrollTop pinned to the true bottom when virtual spacer/block height
    // reconciliation changes scrollHeight while scrolled to the end (including
    // duplicate scroll callbacks from host adapters).
    if (wasAtBottom && scrollEl && typeof scrollEl.scrollHeight === 'number') {
      const maxScroll = Math.max(0, scrollEl.scrollHeight - ch)
      if (maxScroll !== scrollEl.scrollTop) {
        scrollEl.scrollTop = maxScroll
      }
    }
    if (this._imeBridge?.editContext && !this._readOnly) {
      this.syncEditContextBounds()
    }
  }

  getPoolStats(): { active: number; pooled: number; createdTotal: number; reusedTotal: number } {
    return this._pool?.stats() ?? { active: 0, pooled: 0, createdTotal: 0, reusedTotal: 0 }
  }

  private emitContentChange(docVersion: number, dirtyByteRange?: [number, number]): void {
    const payload: ContentChangeEvent = dirtyByteRange
      ? { docVersion, dirtyByteRange }
      : { docVersion }
    for (const listener of this._contentListeners) {
      listener(payload)
    }
  }

  private emitSelectionChange(tab: InternalTabState, range: DocSelectionRange): void {
    if (this._selectionListeners.size === 0) return
    const forward = compareDocPositions(range.anchor, range.focus) <= 0
    const s = forward ? range.anchor : range.focus
    const e = forward ? range.focus : range.anchor
    const payload: SelectionChangeEvent = {
      utf16Start: tab.selectionMapper.docPositionToGlobal(s),
      utf16End: tab.selectionMapper.docPositionToGlobal(e),
      line: range.focus.blockIndex,
      column: range.focus.utf16Offset
    }
    for (const listener of this._selectionListeners) {
      listener(payload)
    }
  }

  private patchTableRowInPlace(
    tableEl: DomElementLike,
    blockIndex: number,
    rowText: string,
    factory: DomFactoryLike
  ): boolean {
    const targetAttr = String(blockIndex)
    const rows = tableEl.childNodes
    if (!rows) return false
    let tr: DomElementLike | null = null
    for (let i = 0; i < rows.length; i++) {
      const node = rows[i]
      if (!('replaceData' in node) && node.getAttribute('data-block-index') === targetAttr) {
        tr = node
        break
      }
    }
    if (!tr) return false
    const cells = parseTableCells(rowText)
    const tds = tr.childNodes
    if (!tds || cells.length !== tds.length) return false
    for (let c = 0; c < cells.length; c++) {
      if (cells[c].includes('<br') || cells[c].includes('<BR')) return false
    }
    for (let c = 0; c < cells.length; c++) {
      const td = tds[c]
      if ('replaceData' in td) return false
      const span = td.firstChild
      if (!span || 'replaceData' in span) return false
      const nextVal = cells[c]
      const tn = span.firstChild
      if (tn && 'replaceData' in tn && span.childNodes.length === 1) {
        if (tn.data !== nextVal) {
          tn.replaceData(0, tn.length, nextVal)
        }
      } else if (span.textContent !== nextVal) {
        while (span.firstChild) span.removeChild(span.firstChild)
        span.appendChild(factory.createTextNode(nextVal))
      }
    }
    return true
  }

  private cancelPendingGeometryFlush(): void {
    if (this._pendingGeometryRaf === null) return
    const g = globalThis as { cancelAnimationFrame?: (h: unknown) => void }
    g.cancelAnimationFrame?.(this._pendingGeometryRaf)
    this._pendingGeometryRaf = null
  }

  private scheduleDeferredGeometryFlush(tab: InternalTabState): void {
    this.cancelPendingGeometryFlush()
    const g = globalThis as { requestAnimationFrame?: (cb: () => void) => unknown }
    if (typeof g.requestAnimationFrame !== 'function') return
    this._pendingGeometryRaf = g.requestAnimationFrame(() => {
      this._pendingGeometryRaf = null
      if (this._activeTab !== tab || !this._container) return
      if (!this._containerResizeObserver && this.hasContainerLayoutGeometry(this._container)) {
        this.attachResizeObservers(this._container)
      }
      const measured = this.syncMountedBlockHeights(tab)
      if (measured.changed) {
        this.refreshVirtualSpacersFromIndex(tab)
        if (!this._isBackfillingViewport && this.needsViewportBackfill(tab)) {
          if (this.backfillViewport()) return
        }
      }
      if (measured.anchorIndex >= 0) {
        this._lastViewportAnchorIndex = measured.anchorIndex
      }
      this.syncObservedBlockElements()
    })
  }

  private detachContainerBindings(): void {
    this.cancelPendingGeometryFlush()
    this._containerResizeObserver?.disconnect()
    this._containerResizeObserver = null
    this._blockResizeObserver?.disconnect()
    this._blockResizeObserver = null
    this._observedBlockEls.clear()
    this._lastObservedContentWidth = 0
    this._lastViewportAnchorIndex = -1
    this._cachedContainerPaddingTop = null
    this.clearResizeAnchorGuard()
    if (this._selectionChangeTarget && this._selectionChangeHandler) {
      this._selectionChangeTarget.removeEventListener('selectionchange', this._selectionChangeHandler)
    }
    this._selectionChangeTarget = null
    this._selectionChangeHandler = null
    if (this._listenerTarget) {
      for (let i = 0; i < this._containerListeners.length; i++) {
        const [type, handler, options] = this._containerListeners[i]
        if (options?.capture !== undefined) {
          this._listenerTarget.removeEventListener(type, handler, { capture: options.capture })
        } else {
          this._listenerTarget.removeEventListener(type, handler)
        }
      }
    }
    this._containerListeners = []
    this._listenerTarget = null
    if (this._editContextContainer && this._ownedEditContext) {
      if (this._editContextContainer.editContext === this._ownedEditContext) {
        this._editContextContainer.editContext = null
      }
    }
    this._ownedEditContext = null
    this._editContextContainer = null
    this._applyingEditContextUpdate = false
    this._editContextPendingComposition = false
  }

  private invalidateActiveTokenCache(tab: InternalTabState): void {
    if (tab.activeTokenBlockIndex >= 0 && tab.activeTokenBlockIndex < tab.scanner.index.count) {
      const prevBlk = tab.scanner.index.getBlock(tab.activeTokenBlockIndex)
      tab.tokenPool.release(prevBlk.id)
    }
    tab.activeTokenBlockIndex = -1
    tab.activeTokenText = ''
    tab.activeTokenSegments = null
  }

  private getPairCloserForOpener(ch: string): string | null {
    if (this._autoPairBracket && ch in AUTO_PAIR_BRACKETS) return AUTO_PAIR_BRACKETS[ch]
    if (this._autoPairQuote && ch in AUTO_PAIR_QUOTES) return AUTO_PAIR_QUOTES[ch]
    if (this._autoPairMarkdownSyntax && ch in AUTO_PAIR_MARKDOWN) return AUTO_PAIR_MARKDOWN[ch]
    return null
  }

  private isPairCloserEnabled(ch: string): boolean {
    if (this._autoPairBracket && AUTO_PAIR_BRACKET_CLOSERS.has(ch)) return true
    if (this._autoPairQuote && ch in AUTO_PAIR_QUOTES) return true
    if (this._autoPairMarkdownSyntax && ch in AUTO_PAIR_MARKDOWN) return true
    return false
  }

  private getInlineScanOptions(): InlineScanOptions | undefined {
    return this._strictDoubleTildeStrikethrough
      ? STRICT_DOUBLE_TILDE_SCAN_OPTIONS
      : undefined
  }

  private shouldSkipAutoReplace(tab: InternalTabState, blockIndex: number): boolean {
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const kind = idx.getBlock(blockIndex).kind
    return (
      kind === BlockKind.Code ||
      kind === BlockKind.MathBlock ||
      kind === BlockKind.Frontmatter ||
      kind === BlockKind.HtmlBlock
    )
  }

  private shouldSkipAutoPair(tab: InternalTabState, blockIndex: number): boolean {
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    return idx.getBlock(blockIndex).kind === BlockKind.Code
  }

  private applyUserTypedText(
    tab: InternalTabState,
    rawAnchorUtf16: number,
    deleteUtf16Length: number,
    text: string,
    opts: {
      timestampMs?: number
      isolate?: boolean
      coalesceWindowMs?: number
      nextCaretGlobalUtf16?: number
    }
  ): void {
    if (this._readOnly) return
    // Guard BEFORE auto-replace / auto-pair / multi-char insertion so typing
    // never lands inside a hidden pure empty anchor tag.
    const anchorUtf16 =
      deleteUtf16Length === 0
        ? this.clampGlobalOffsetOutsideEmptyAnchors(tab, rawAnchorUtf16, 'right')
        : rawAnchorUtf16
    if (
      this._autoReplaceEnabled &&
      text === ' ' &&
      deleteUtf16Length === 0 &&
      !this._imeBridge?.isComposing
    ) {
      const anchorPos = tab.selectionMapper.globalToDocPosition(anchorUtf16)
      if (!this.shouldSkipAutoReplace(tab, anchorPos.blockIndex)) {
        const idx = tab.scanner.index
        const blk = anchorPos.blockIndex < idx.count ? idx.getBlock(anchorPos.blockIndex) : null
        const blkText = blk ? this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd) : ''
        const localOffset = blk ? Math.max(0, Math.min(anchorUtf16 - blk.utf16Start, blkText.length)) : 0
        const match = matchAutoReplaceBeforeSpace(
          blkText.slice(0, localOffset),
          this._compiledAutoReplace
        )
        if (match) {
          const replaceStartGlobal = anchorUtf16 - match.deleteLength
          const insertedText = `${match.replacement} `
          this.runWithEditContextWindowSync(() => {
            this.applyGlobalTextEdit(tab, replaceStartGlobal, match.deleteLength, insertedText, {
              isolate: true,
              undoLabel: 'auto-replace',
              nextCaretGlobalUtf16: replaceStartGlobal + insertedText.length
            })
          })
          this._lastAutoReplace = {
            tabId: tab.tabId,
            replaceStartGlobal,
            insertedText,
            originalText: match.original,
            docVersionAfter: tab.tree.version
          }
          return
        }
      }
    }
    this._lastAutoReplace = null
    if (text.length === 1 && !this._imeBridge?.isComposing) {
      const ch = text
      const anchorPos = tab.selectionMapper.globalToDocPosition(anchorUtf16)
      if (!this.shouldSkipAutoPair(tab, anchorPos.blockIndex)) {
        const idx = tab.scanner.index
        const blk = anchorPos.blockIndex < idx.count ? idx.getBlock(anchorPos.blockIndex) : null
        const blkText = blk ? this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd) : ''
        const localOffset = blk ? Math.max(0, Math.min(anchorUtf16 - blk.utf16Start, blkText.length)) : 0
        const closer = this.getPairCloserForOpener(ch)

        // 1. Wrap non-collapsed selection with paired delimiters and keep inner text selected
        if (deleteUtf16Length > 0 && closer !== null && !isEscapedAt(blkText, localOffset)) {
          const delStartByte = tab.tree.utf16ToByte(anchorUtf16)
          const delEndByte = tab.tree.utf16ToByte(anchorUtf16 + deleteUtf16Length)
          const selected = sharedTextDecoder.decode(tab.tree.readSlice(delStartByte, delEndByte))
          if (selected.length > 0 && !selected.includes('\n')) {
            const innerStart = anchorPos.utf16Offset + 1
            const innerEnd = innerStart + selected.length
            this.runWithEditContextWindowSync(() => {
              this.applyGlobalTextEdit(tab, anchorUtf16, deleteUtf16Length, `${ch}${selected}${closer}`, {
                isolate: true,
                nextSelectionRange: {
                  anchor: { blockIndex: anchorPos.blockIndex, utf16Offset: innerStart },
                  focus: { blockIndex: anchorPos.blockIndex, utf16Offset: innerEnd },
                  isCollapsed: false,
                  affinity: 'trailing'
                }
              })
            })
            return
          }
        }

        // 2. Absorb manually typed closer when caret sits directly before the identical closer
        if (
          deleteUtf16Length === 0 &&
          this.isPairCloserEnabled(ch) &&
          blk !== null &&
          localOffset < blkText.length &&
          blkText[localOffset] === ch &&
          !isEscapedAt(blkText, localOffset)
        ) {
          this.runWithEditContextWindowSync(() => {
            this.setSelection(
              makeCollapsedSelection({ blockIndex: anchorPos.blockIndex, utf16Offset: localOffset + 1 }, 'trailing')
            )
          })
          return
        }

        // 3. Auto-pair opener with caret placed inside the pair
        const isTaskListOpenBracket =
          ch === '[' && /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+$/.test(blkText.slice(0, localOffset))
        if (
          deleteUtf16Length === 0 &&
          closer !== null &&
          !isEscapedAt(blkText, localOffset) &&
          !(ch === '_' && isIntrawordUnderscoreContext(blkText, localOffset)) &&
          !isTaskListOpenBracket
        ) {
          this.runWithEditContextWindowSync(() => {
            this.applyGlobalTextEdit(tab, anchorUtf16, 0, `${ch}${closer}`, {
              isolate: true,
              nextCaretGlobalUtf16: anchorUtf16 + 1
            })
          })
          return
        }
      }
    }

    this.applyGlobalTextEdit(tab, anchorUtf16, deleteUtf16Length, text, opts)
  }

  private handleBeforeInput(inputType: string, data: string | null): boolean {
    if (this._readOnly) return true
    switch (inputType) {
      case 'insertText':
        if (typeof data === 'string' && data.length > 0) {
          const tab = this._activeTab
          if (tab && data.length === 1) {
            const sel = tab.selection ?? makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 })
            const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
            const startGlobal = tab.selectionMapper.docPositionToGlobal(forward ? sel.anchor : sel.focus)
            const endGlobal = tab.selectionMapper.docPositionToGlobal(forward ? sel.focus : sel.anchor)
            this.applyUserTypedText(tab, startGlobal, endGlobal - startGlobal, data, {})
          } else {
            this.insertTextAtSelection(data)
          }
          return true
        }
        return false
      case 'insertParagraph':
      case 'insertLineBreak':
        this.insertTextAtSelection('\n', { isolate: true })
        return true
      case 'deleteContentBackward':
        this.deleteAtSelection('backward')
        return true
      case 'deleteContentForward':
        this.deleteAtSelection('forward')
        return true
      case 'historyUndo':
        return this.undo()
      case 'historyRedo':
        return this.redo()
      default:
        return false
    }
  }

  private deleteAtSelection(direction: 'backward' | 'forward'): void {
    const tab = this._activeTab
    if (!tab || this._readOnly) return
    const sel = tab.selection ?? makeCollapsedSelection({ blockIndex: 0, utf16Offset: 0 })
    if (!sel.isCollapsed) {
      const forward = compareDocPositions(sel.anchor, sel.focus) <= 0
      const startGlobal = tab.selectionMapper.docPositionToGlobal(forward ? sel.anchor : sel.focus)
      const endGlobal = tab.selectionMapper.docPositionToGlobal(forward ? sel.focus : sel.anchor)
      if (endGlobal > startGlobal) {
        this.applyGlobalTextEdit(tab, startGlobal, endGlobal - startGlobal, '', {
          nextCaretGlobalUtf16: startGlobal
        })
      }
      return
    }
    const caretGlobal = tab.selectionMapper.docPositionToGlobal(sel.focus)
    const docLen = tab.tree.utf16Length
    if (direction === 'backward') {
      const lastAuto = this._lastAutoReplace
      if (
        lastAuto &&
        tab.tabId === lastAuto.tabId &&
        tab.tree.version === lastAuto.docVersionAfter &&
        caretGlobal === lastAuto.replaceStartGlobal + lastAuto.insertedText.length
      ) {
        this._lastAutoReplace = null
        this.applyGlobalTextEdit(
          tab,
          lastAuto.replaceStartGlobal,
          lastAuto.insertedText.length,
          lastAuto.originalText,
          {
            isolate: true,
            undoLabel: 'auto-replace-revert',
            nextCaretGlobalUtf16: lastAuto.replaceStartGlobal + lastAuto.originalText.length
          }
        )
        return
      }
      this._lastAutoReplace = null
      const idx = tab.scanner.index
      if (sel.focus.blockIndex < idx.count) {
        const blk = idx.getBlock(sel.focus.blockIndex)
        if (blk.kind === BlockKind.ListItem) {
          const lineText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          const indentInfo = findListItemIndentInfo(lineText)
          const parsedList = indentInfo ? parseListItemLine(lineText) : null
          const promoteLimit = parsedList ? parsedList.contentStart : (indentInfo?.markerStart ?? 0)
          if (indentInfo && sel.focus.utf16Offset <= promoteLimit) {
            const nextOffset = Math.max(0, sel.focus.utf16Offset - indentInfo.removeLen)
            this.applyGlobalTextEdit(tab, blk.utf16Start, indentInfo.removeLen, '', {
              isolate: true,
              nextCaretGlobalUtf16: blk.utf16Start + nextOffset
            })
            return
          }
        }
      }
      if (caretGlobal <= 0) return
      if (
        caretGlobal < docLen &&
        !this.shouldSkipAutoPair(tab, sel.focus.blockIndex) &&
        sel.focus.blockIndex < tab.scanner.index.count
      ) {
        const blk = tab.scanner.index.getBlock(sel.focus.blockIndex)
        const blkText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        const localOffset = caretGlobal - blk.utf16Start
        if (
          localOffset > 0 &&
          localOffset < blkText.length &&
          this.getPairCloserForOpener(blkText[localOffset - 1]) === blkText[localOffset] &&
          !isEscapedAt(blkText, localOffset - 1)
        ) {
          this.applyGlobalTextEdit(tab, caretGlobal - 1, 2, '', {
            isolate: true,
            nextCaretGlobalUtf16: caretGlobal - 1
          })
          return
        }
      }
      let delStart = caretGlobal - 1
      const byteEnd = tab.tree.utf16ToByte(caretGlobal)
      const sampleStart = tab.tree.utf16ToByte(Math.max(0, caretGlobal - 2))
      const sample = sharedTextDecoder.decode(tab.tree.readSlice(sampleStart, byteEnd))
      if (sample.length >= 2) {
        const last = sample.charCodeAt(sample.length - 1)
        const prev = sample.charCodeAt(sample.length - 2)
        if ((isLowSurrogate(last) && isHighSurrogate(prev)) || (last === 0x0a && prev === 0x0d)) {
          delStart = caretGlobal - 2
        }
      }
      this.applyGlobalTextEdit(tab, delStart, caretGlobal - delStart, '', {
        nextCaretGlobalUtf16: delStart
      })
    } else {
      if (caretGlobal >= docLen) return
      let delEnd = caretGlobal + 1
      const byteStart = tab.tree.utf16ToByte(caretGlobal)
      const sampleEnd = tab.tree.utf16ToByte(Math.min(docLen, caretGlobal + 2))
      const sample = sharedTextDecoder.decode(tab.tree.readSlice(byteStart, sampleEnd))
      if (sample.length >= 2) {
        const first = sample.charCodeAt(0)
        const next = sample.charCodeAt(1)
        if ((isHighSurrogate(first) && isLowSurrogate(next)) || (first === 0x0d && next === 0x0a)) {
          delEnd = caretGlobal + 2
        }
      }
      this.applyGlobalTextEdit(tab, caretGlobal, delEnd - caretGlobal, '', {
        nextCaretGlobalUtf16: caretGlobal
      })
    }
  }

  private clearActiveBlockClasses(): void {
    const tab = this._activeTab
    for (const el of this._activeBlockEls) {
      updateClassToken(el, 'mu-active', false)
      const styled = el as DomElementLike & { style?: { display?: string; minHeight?: string } }
      if (styled.style && tab) {
        const rawIdx = el.getAttribute?.('data-block-index')
        const idxNum = rawIdx !== null && rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : NaN
        if (
          Number.isInteger(idxNum) &&
          idxNum >= 0 &&
          idxNum < tab.scanner.index.count &&
          tab.scanner.index.getBlockKind(idxNum) === BlockKind.Blank &&
          !this.shouldKeepBlankBlockVisible(tab, idxNum)
        ) {
          styled.style.display = 'none'
          if (styled.style.minHeight) styled.style.minHeight = ''
        }
      }
    }
    this._activeBlockEls.clear()
  }

  private replaceEntryGroupDom(
    entry: MountedSlotEntry,
    nextEl: DomElementLike,
    container: DomElementLike
  ): void {
    const prevDom = entry.groupEl ?? entry.slot.rootEl
    if (prevDom === nextEl) {
      entry.groupEl = nextEl === entry.slot.rootEl ? undefined : nextEl
      return
    }
    const wasActive = this._activeBlockEls.has(prevDom)
    container.insertBefore(nextEl, prevDom)
    container.removeChild(prevDom)
    entry.groupEl = nextEl === entry.slot.rootEl ? undefined : nextEl
    if (wasActive) {
      updateClassToken(prevDom, 'mu-active', false)
      this._activeBlockEls.delete(prevDom)
      if (this._selectionActive) {
        updateClassToken(nextEl, 'mu-active', true)
        this._activeBlockEls.add(nextEl)
      }
    }
  }

  private resolveActiveBlockRootEl(tab: InternalTabState, blockIndex: number): DomElementLike | null {
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return null
    const direct = this._mountedByIndex.get(blockIndex)
    if (direct) return direct.groupEl ?? direct.slot.rootEl
    const blk = idx.getBlock(blockIndex)
    let ownerIdx = -1
    if (blk.kind === BlockKind.Table) {
      ownerIdx = this.findOwningTableGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.Code) {
      ownerIdx = this.findOwningFencedCodeOpen(tab, blockIndex)
    } else if (blk.kind === BlockKind.ListItem) {
      ownerIdx = this.findOwningListGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.MathBlock) {
      ownerIdx = this.findOwningMathGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.HtmlBlock) {
      ownerIdx = this.findOwningHtmlGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.BlockQuote) {
      ownerIdx = this.findOwningCalloutGroupStart(tab, blockIndex)
    }
    if (ownerIdx >= 0) {
      const ownerEntry = this._mountedByIndex.get(ownerIdx)
      if (ownerEntry) return ownerEntry.groupEl ?? ownerEntry.slot.rootEl
    }
    return null
  }

  private shouldKeepBlankBlockVisible(tab: InternalTabState | null, blockIndex: number): boolean {
    if (!tab) return false
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const blk = idx.getBlock(blockIndex)
    if (blk.kind !== BlockKind.Blank) return false
    if (tab.selection?.focus.blockIndex === blockIndex) return true
    if (blockIndex === idx.count - 1 && blk.byteStart === blk.byteEnd) return true
    return false
  }

  private syncActiveBlockClasses(): void {
    const tab = this._activeTab
    const range = tab?.selection
    if (!tab || !range || !this._selectionActive) {
      this.clearActiveBlockClasses()
      return
    }
    const targetEl = this.resolveActiveBlockRootEl(tab, range.focus.blockIndex)
    if (this._activeBlockEls.size === 1 && targetEl && this._activeBlockEls.has(targetEl)) {
      return
    }
    this.clearActiveBlockClasses()
    if (targetEl) {
      const styledTarget = targetEl as DomElementLike & { style?: { display?: string; minHeight?: string } }
      if (
        styledTarget.style &&
        range.focus.blockIndex >= 0 &&
        range.focus.blockIndex < tab.scanner.index.count &&
        tab.scanner.index.getBlockKind(range.focus.blockIndex) === BlockKind.Blank
      ) {
        if (styledTarget.style.display === 'none') styledTarget.style.display = ''
        styledTarget.style.minHeight = '1.6em'
      }
      updateClassToken(targetEl, 'mu-active', true)
      this._activeBlockEls.add(targetEl)
    }
  }

  private syncActiveTableCellDomAttrs(tab: InternalTabState, range: DocSelectionRange): void {
    const clearPrev = (keep: DomElementLike | null): void => {
      const prev = this._lastActiveTableEl
      if (prev && prev !== keep) {
        prev.removeAttribute?.('data-active-table-row')
        prev.removeAttribute?.('data-active-table-col')
        this._lastActiveTableEl = null
      }
    }
    const blkIdx = range.focus.blockIndex
    if (blkIdx < 0 || blkIdx >= tab.scanner.index.count) {
      clearPrev(null)
      return
    }
    const span = this.resolveTableSpanContaining(tab, blkIdx)
    if (!span) {
      clearPrev(null)
      return
    }
    const active = this.getActiveTableCell(tab, span)
    if (!active) {
      clearPrev(null)
      return
    }
    const entry = this._mountedByIndex.get(span.startIndex)
    const tableEl = entry?.groupEl ?? null
    if (!tableEl) {
      clearPrev(null)
      return
    }
    clearPrev(tableEl)
    tableEl.setAttribute('data-active-table-row', String(active.row))
    tableEl.setAttribute('data-active-table-col', String(active.col))
    this._lastActiveTableEl = tableEl
  }

  private toDomRect(x: number, y: number, width: number, height: number): BoundsRectLike {
    const g = globalThis as { DOMRect?: new (x: number, y: number, width: number, height: number) => BoundsRectLike }
    if (typeof g.DOMRect === 'function') {
      return new g.DOMRect(x, y, width, height)
    }
    return { x, y, width, height }
  }

  private getEditContextControlBounds(): BoundsRectLike | null {
    const container = this._container as (DomElementLike & {
      getBoundingClientRect?: () => { x?: number; y?: number; left?: number; top?: number; width: number; height: number }
    }) | null
    if (!container || typeof container.getBoundingClientRect !== 'function') return null
    const r = container.getBoundingClientRect()
    const x = typeof r.x === 'number' ? r.x : (r.left ?? 0)
    const y = typeof r.y === 'number' ? r.y : (r.top ?? 0)
    if (r.width <= 0 && r.height <= 0) return null
    return this.toDomRect(x, y, r.width, r.height)
  }

  private resolveMountedBlockTarget(
    tab: InternalTabState,
    blockIndex: number,
    utf16Offset: number
  ): { el: DomElementLike; offset: number } | null {
    const toLocal = (el: DomElementLike, off: number): number => {
      const rawBase = el.getAttribute?.('data-content-offset')
      const baseOff = rawBase !== null && rawBase !== undefined ? Number.parseInt(rawBase, 10) : 0
      return Number.isInteger(baseOff) && baseOff > 0 ? Math.max(0, off - baseOff) : Math.max(0, off)
    }
    const direct = this._mountedByIndex.get(blockIndex)
    if (direct) {
      const root = direct.groupEl ?? direct.slot.rootEl
      const hasNested =
        root.getAttribute?.('data-list-group-end') != null ||
        root.getAttribute?.('data-callout-group-end') != null
      if (hasNested) {
        const q = (root as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
        const matched = typeof q === 'function' ? q.call(root, `[data-block-index="${blockIndex}"]`) : null
        if (matched) return { el: matched, offset: toLocal(matched, utf16Offset) }
      }
      return { el: root, offset: toLocal(root, utf16Offset) }
    }
    const idx = tab.scanner.index
    for (const [mountedIdx, entry] of this._mountedByIndex) {
      const root = entry.groupEl ?? entry.slot.rootEl
      if (mountedIdx > blockIndex) continue
      const groupEndAttr =
        root.getAttribute?.('data-list-group-end') ??
        root.getAttribute?.('data-callout-group-end')
      const groupEnd = groupEndAttr !== null && groupEndAttr !== undefined ? Number(groupEndAttr) : NaN
      if (Number.isInteger(groupEnd) && blockIndex <= groupEnd) {
        const q = (root as DomElementLike & { querySelector?: (sel: string) => DomElementLike | null }).querySelector
        const matched = typeof q === 'function' ? q.call(root, `[data-block-index="${blockIndex}"]`) : null
        if (matched) return { el: matched, offset: toLocal(matched, utf16Offset) }
      }
      const lineGroupEndAttr =
        root.getAttribute?.('data-math-group-end') ??
        root.getAttribute?.('data-html-group-end') ??
        root.getAttribute?.('data-fenced-end')
      const lineGroupEnd = lineGroupEndAttr !== null && lineGroupEndAttr !== undefined ? Number(lineGroupEndAttr) : NaN
      if (Number.isInteger(lineGroupEnd) && blockIndex <= lineGroupEnd) {
        let groupOffset = Math.max(0, utf16Offset)
        for (let j = mountedIdx; j < blockIndex && j < idx.count; j++) {
          const b = idx.getBlock(j)
          groupOffset += this.readBlockDisplayText(tab, b.byteStart, b.byteEnd).length + 1
        }
        return { el: root, offset: groupOffset }
      }
    }
    return null
  }

  private resolveBlockViewportCaretRect(
    tab: InternalTabState,
    blockIndex: number,
    utf16Offset: number
  ): BoundsRectLike | null {
    const target = this.resolveMountedBlockTarget(tab, blockIndex, utf16Offset)
    if (!target) return null
    const g = globalThis as {
      document?: {
        createRange?: () => {
          setStart(node: unknown, offset: number): void
          collapse(toStart?: boolean): void
          getBoundingClientRect?: () => { x?: number; y?: number; left?: number; top?: number; width: number; height: number }
          getClientRects?: () => ArrayLike<{ x?: number; y?: number; left?: number; top?: number; width: number; height: number }>
        }
      }
      getComputedStyle?: (el: unknown) => { paddingLeft?: string; paddingTop?: string; lineHeight?: string }
    }
    const doc = g.document
    if (doc && typeof doc.createRange === 'function') {
      try {
        const bound = findDomBoundaryInElement(target.el, target.offset)
        const r = doc.createRange()
        r.setStart(bound.node, bound.offset)
        r.collapse(true)
        const br = r.getBoundingClientRect?.()
        if (br && (br.width > 0 || br.height > 0)) {
          const x = typeof br.x === 'number' ? br.x : (br.left ?? 0)
          const y = typeof br.y === 'number' ? br.y : (br.top ?? 0)
          return this.toDomRect(x, y, Math.max(1, br.width), Math.max(16, br.height))
        }
        const rects = r.getClientRects?.()
        if (rects && rects.length > 0) {
          const first = rects[0]
          if (first && (first.width > 0 || first.height > 0)) {
            const x = typeof first.x === 'number' ? first.x : (first.left ?? 0)
            const y = typeof first.y === 'number' ? first.y : (first.top ?? 0)
            return this.toDomRect(x, y, Math.max(1, first.width), Math.max(16, first.height))
          }
        }
      } catch {
        // Fall through to block element bounding rect
      }
    }
    const elWithRect = target.el as DomElementLike & {
      getBoundingClientRect?: () => { x?: number; y?: number; left?: number; top?: number; width: number; height: number }
    }
    if (typeof elWithRect.getBoundingClientRect === 'function') {
      const er = elWithRect.getBoundingClientRect()
      if (er && (er.width > 0 || er.height > 0)) {
        const baseX = typeof er.x === 'number' ? er.x : (er.left ?? 0)
        const baseY = typeof er.y === 'number' ? er.y : (er.top ?? 0)
        const cs = typeof g.getComputedStyle === 'function' ? g.getComputedStyle(target.el) : null
        const padLeft = cs?.paddingLeft ? Number.parseFloat(cs.paddingLeft) : 0
        const padTop = cs?.paddingTop ? Number.parseFloat(cs.paddingTop) : 0
        const parsedLineH = cs?.lineHeight ? Number.parseFloat(cs.lineHeight) : NaN
        const h = Number.isFinite(parsedLineH) && parsedLineH > 0
          ? parsedLineH
          : Math.max(16, Math.min(er.height || 24, 32))
        return this.toDomRect(
          baseX + (Number.isFinite(padLeft) ? padLeft : 0),
          baseY + (Number.isFinite(padTop) ? padTop : 0),
          1,
          h
        )
      }
    }
    return null
  }

  private getEditContextSelectionBounds(): BoundsRectLike | null {
    const tab = this._activeTab
    if (!tab || !tab.selection) return null
    const focus = tab.selection.focus
    return this.resolveBlockViewportCaretRect(tab, focus.blockIndex, focus.utf16Offset)
  }

  private getEditContextCharacterBounds(rangeStart: number, rangeEnd: number): readonly BoundsRectLike[] | null {
    const tab = this._activeTab
    if (!tab || rangeEnd <= rangeStart) return null
    const baseGlobal = this._imeBridge?.baseGlobalUtf16 ?? 0
    const count = Math.min(rangeEnd - rangeStart, 256)
    const g = globalThis as {
      document?: {
        createRange?: () => {
          setStart(node: unknown, offset: number): void
          setEnd(node: unknown, offset: number): void
          getBoundingClientRect?: () => { x?: number; y?: number; left?: number; top?: number; width: number; height: number }
        }
      }
    }
    const doc = g.document
    const out: BoundsRectLike[] = []
    for (let i = 0; i < count; i++) {
      const globalStart = baseGlobal + rangeStart + i
      const globalEnd = globalStart + 1
      const startPos = tab.selectionMapper.globalToDocPosition(globalStart)
      const endPos = tab.selectionMapper.globalToDocPosition(globalEnd)
      let rect: BoundsRectLike | null = null
      if (doc && typeof doc.createRange === 'function') {
        const startTarget = this.resolveMountedBlockTarget(tab, startPos.blockIndex, startPos.utf16Offset)
        const endTarget = this.resolveMountedBlockTarget(tab, endPos.blockIndex, endPos.utf16Offset)
        if (startTarget && endTarget) {
          try {
            const sb = findDomBoundaryInElement(startTarget.el, startTarget.offset)
            const eb = findDomBoundaryInElement(endTarget.el, endTarget.offset)
            const r = doc.createRange()
            r.setStart(sb.node, sb.offset)
            r.setEnd(eb.node, eb.offset)
            const br = r.getBoundingClientRect?.()
            if (br && (br.width > 0 || br.height > 0)) {
              const x = typeof br.x === 'number' ? br.x : (br.left ?? 0)
              const y = typeof br.y === 'number' ? br.y : (br.top ?? 0)
              rect = this.toDomRect(x, y, br.width, br.height)
            }
          } catch {
            // Fall through to caret fallback
          }
        }
      }
      if (!rect) {
        rect = this.resolveBlockViewportCaretRect(tab, startPos.blockIndex, startPos.utf16Offset)
      }
      if (!rect) return null
      out.push(rect)
    }
    return out.length > 0 ? out : null
  }

  private runWithEditContextWindowSync(fn: () => void): void {
    const prev = this._applyingEditContextUpdate
    this._applyingEditContextUpdate = false
    try {
      fn()
    } finally {
      this._applyingEditContextUpdate = prev
    }
  }

  private syncEditContextBounds(): void {
    if (!this._imeBridge?.editContext || this._readOnly) return
    this._imeBridge.updateEditContextBounds()
  }

  private syncEditContextFromSelection(tab: InternalTabState, range: DocSelectionRange): void {
    this.syncActiveTableCellDomAttrs(tab, range)
    // Never push updateText/updateSelection back into EditContext while composing or read-only
    if (this._readOnly || !this._imeBridge?.editContext || this._imeBridge.isComposing) return
    const idx = tab.scanner.index
    if (idx.count === 0) return
    const blkIdx = Math.max(0, Math.min(range.focus.blockIndex, idx.count - 1))
    const blk = idx.getBlock(blkIdx)
    if (this._applyingEditContextUpdate) {
      this._imeBridge.setBaseGlobalUtf16(blk.utf16Start)
      this.syncEditContextBounds()
      return
    }
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const selStart = range.anchor.blockIndex === blkIdx ? range.anchor.utf16Offset : 0
    const selEnd = range.focus.utf16Offset
    this._imeBridge.syncEditContextWindow(
      text,
      Math.min(selStart, selEnd),
      Math.max(selStart, selEnd),
      blk.utf16Start
    )
    this.syncEditContextBounds()
  }

  /**
   * Applies an in-flight `EditContext` `textupdate` directly to the live tree for
   * zero-lag preedit rendering WITHOUT pushing undo steps or calling `ec.updateText`.
   * On `compositionend`, `flushEditContextComposition` commits a single atomic transaction.
   */
  private applyComposingPreviewEdit(
    tab: InternalTabState,
    rawAnchorUtf16: number,
    deleteUtf16Length: number,
    text: string,
    nextCaretGlobalUtf16?: number
  ): void {
    if (this._readOnly) return
    const anchorUtf16 =
      deleteUtf16Length === 0 && !tab.activeComposition
        ? this.clampGlobalOffsetOutsideEmptyAnchors(tab, rawAnchorUtf16, 'right')
        : rawAnchorUtf16
    const byteOffset = tab.tree.utf16ToByte(anchorUtf16)
    const delByteEnd = tab.tree.utf16ToByte(anchorUtf16 + deleteUtf16Length)
    const insertBytes = sharedTextEncoder.encode(text)

    if (tab.activeComposition) {
      const prevStart = tab.activeComposition.startByte
      const prevEnd = prevStart + tab.activeComposition.currentInsertedBytes.byteLength
      // If a synthetic event jumps outside the active span, flush the prior span first
      if (byteOffset > prevEnd || delByteEnd < prevStart) {
        this.flushEditContextComposition(tab)
      }
    }

    const oldLength = delByteEnd - byteOffset
    const isStructural =
      bytesContainNewline(insertBytes) || rangeContainsNewline(tab.tree, byteOffset, delByteEnd)

    if (!tab.activeComposition) {
      const originalBytes = tab.tree.readSlice(byteOffset, delByteEnd)
      const selectionBefore =
        tab.selection ?? makeCollapsedSelection(tab.selectionMapper.globalToDocPosition(anchorUtf16))
      tab.activeComposition = {
        startByte: byteOffset,
        originalBytes,
        currentInsertedBytes: insertBytes,
        selectionBefore,
        isStructural
      }
    } else {
      const comp = tab.activeComposition
      const prevStart = comp.startByte
      const prevEnd = prevStart + comp.currentInsertedBytes.byteLength

      const prefixOrig = byteOffset < prevStart ? tab.tree.readSlice(byteOffset, prevStart) : new Uint8Array(0)
      const suffixOrig = delByteEnd > prevEnd ? tab.tree.readSlice(prevEnd, delByteEnd) : new Uint8Array(0)
      if (prefixOrig.byteLength > 0 || suffixOrig.byteLength > 0) {
        const mergedOrig = new Uint8Array(
          prefixOrig.byteLength + comp.originalBytes.byteLength + suffixOrig.byteLength
        )
        mergedOrig.set(prefixOrig, 0)
        mergedOrig.set(comp.originalBytes, prefixOrig.byteLength)
        mergedOrig.set(suffixOrig, prefixOrig.byteLength + comp.originalBytes.byteLength)
        comp.originalBytes = mergedOrig
        comp.startByte = Math.min(prevStart, byteOffset)
      }

      const prefixKept =
        byteOffset > prevStart
          ? comp.currentInsertedBytes.subarray(0, byteOffset - prevStart)
          : new Uint8Array(0)
      const suffixKept =
        delByteEnd < prevEnd
          ? comp.currentInsertedBytes.subarray(delByteEnd - prevStart)
          : new Uint8Array(0)
      const mergedInserted = new Uint8Array(
        prefixKept.byteLength + insertBytes.byteLength + suffixKept.byteLength
      )
      mergedInserted.set(prefixKept, 0)
      mergedInserted.set(insertBytes, prefixKept.byteLength)
      mergedInserted.set(suffixKept, prefixKept.byteLength + insertBytes.byteLength)
      comp.currentInsertedBytes = mergedInserted
      comp.isStructural = comp.isStructural || isStructural
    }

    this.invalidateActiveTokenCache(tab)
    tab.tree.replaceBytes(byteOffset, oldLength, insertBytes)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, {
      byteOffset,
      oldLength,
      newLength: insertBytes.byteLength
    })
    if (!tab.activeComposition.isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blk = tab.scanner.index.getBlock(scanStats.startBlock)
      tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
    }

    const nextGlobal = nextCaretGlobalUtf16 ?? anchorUtf16 + text.length
    const nextPos = tab.selectionMapper.globalToDocPosition(nextGlobal)
    tab.selection = makeCollapsedSelection(nextPos, 'trailing')
    const activeComp = tab.activeComposition
    if (activeComp && activeComp.currentInsertedBytes.byteLength > 0) {
      const compStartGlobal = tab.tree.byteToUtf16(activeComp.startByte)
      const compEndGlobal = tab.tree.byteToUtf16(
        activeComp.startByte + activeComp.currentInsertedBytes.byteLength
      )
      const compStartPos = tab.selectionMapper.globalToDocPosition(compStartGlobal)
      const compEndPos = tab.selectionMapper.globalToDocPosition(compEndGlobal)
      const compText = sharedTextDecoder.decode(activeComp.currentInsertedBytes)
      const endUtf16 =
        compEndPos.blockIndex === compStartPos.blockIndex
          ? compEndPos.utf16Offset
          : compStartPos.utf16Offset + compText.length
      tab.preedit = {
        blockIndex: compStartPos.blockIndex,
        startUtf16: compStartPos.utf16Offset,
        endUtf16,
        text: compText
      }
    } else {
      tab.preedit = null
    }
    this.syncHighlightLayer()
    this.syncDomSelection(tab, tab.selection)
    this.syncEditContextBounds()
  }

  private rollbackEditContextComposition(tab: InternalTabState): void {
    const comp = tab.activeComposition
    if (!comp) return
    tab.activeComposition = null
    tab.preeditFormats = null
    this.invalidateActiveTokenCache(tab)
    const oldLength = comp.currentInsertedBytes.byteLength
    tab.tree.replaceBytes(comp.startByte, oldLength, comp.originalBytes)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, {
      byteOffset: comp.startByte,
      oldLength,
      newLength: comp.originalBytes.byteLength
    })
    if (!comp.isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blk = tab.scanner.index.getBlock(scanStats.startBlock)
      tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
    }
    tab.selection = comp.selectionBefore
    this.syncHighlightLayer()
    this.syncActiveBlockClasses()
    this.emitSelectionChange(tab, comp.selectionBefore)
    if (!this._imeBridge?.isComposing) {
      this.syncDomSelection(tab, comp.selectionBefore)
    }
    this.syncEditContextFromSelection(tab, comp.selectionBefore)
  }

  private flushEditContextComposition(tab: InternalTabState): void {
    if (this._readOnly) return
    const comp = tab.activeComposition
    if (!comp) return
    tab.activeComposition = null
    tab.preeditFormats = null
    this.invalidateActiveTokenCache(tab)

    const previewLen = comp.currentInsertedBytes.byteLength
    const origLen = comp.originalBytes.byteLength
    const selectionAfter = tab.selection ?? comp.selectionBefore

    // Roll back preview bytes so TransactionHistory captures one clean atomic diff
    tab.tree.replaceBytes(comp.startByte, previewLen, comp.originalBytes)

    if (bytesEqual(comp.originalBytes, comp.currentInsertedBytes)) {
      const scanStats = tab.scanner.rescanAfterEdit(tab.tree, {
        byteOffset: comp.startByte,
        oldLength: previewLen,
        newLength: origLen
      })
      if (!comp.isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
        const blk = tab.scanner.index.getBlock(scanStats.startBlock)
        tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)
        if (!this.patchMountedBlock(scanStats.startBlock)) {
          this.renderViewport()
        }
      } else {
        tab.scanEpoch += 1
        tab.blockVersions.clear()
        this.renderViewport()
      }
      tab.selection = comp.selectionBefore
      this.syncHighlightLayer()
      this.syncActiveBlockClasses()
      this.emitSelectionChange(tab, comp.selectionBefore)
      if (!this._imeBridge?.isComposing) {
        this.syncDomSelection(tab, comp.selectionBefore)
      }
      this.syncEditContextFromSelection(tab, comp.selectionBefore)
      return
    }

    const txRes = tab.history.apply(
      tab.tree,
      {
        byteOffset: comp.startByte,
        deleteLength: origLen,
        insertBytes: comp.currentInsertedBytes
      },
      {
        isolate: true,
        selectionBefore: comp.selectionBefore,
        selectionAfter
      }
    )
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, txRes.affectedRange)
    if (!comp.isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blk = tab.scanner.index.getBlock(scanStats.startBlock)
      tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }
    tab.selection = selectionAfter
    this.syncHighlightLayer()
    this.syncActiveBlockClasses()
    this.emitSelectionChange(tab, selectionAfter)
    if (!this._imeBridge?.isComposing) {
      this.syncDomSelection(tab, selectionAfter)
    }
    this.syncEditContextFromSelection(tab, selectionAfter)
    this.emitContentChange(tab.tree.version, [
      comp.startByte,
      comp.startByte + comp.currentInsertedBytes.byteLength
    ])
  }

  getLastUndoMetadata(): UndoMetadata | null {
    return this._activeTab?.history.peekLastUndoMetadata() ?? null
  }

  private applyGlobalTextEdit(
    tab: InternalTabState,
    anchorUtf16: number,
    deleteUtf16Length: number,
    text: string,
    opts: {
      timestampMs?: number
      isolate?: boolean
      coalesceWindowMs?: number
      origin?: TransactionOrigin
      undoGroupId?: string
      undoLabel?: string
      nextCaretGlobalUtf16?: number
      nextSelectionRange?: DocSelectionRange
    }
  ): void {
    if (this._readOnly) return
    const byteOffset = tab.tree.utf16ToByte(anchorUtf16)
    const delByteEnd = tab.tree.utf16ToByte(anchorUtf16 + deleteUtf16Length)
    const deleteBytesLen = delByteEnd - byteOffset
    const insertBytes = sharedTextEncoder.encode(text)
    const isStructural =
      text.includes('\n') ||
      text.includes('\r') ||
      rangeContainsNewline(tab.tree, byteOffset, delByteEnd)

    const selectionBefore = tab.selection ?? makeCollapsedSelection(
      tab.selectionMapper.globalToDocPosition(anchorUtf16)
    )
    const startPos = tab.selectionMapper.globalToDocPosition(anchorUtf16)
    let estimatedSelectionAfter: DocSelectionRange
    if (opts.nextSelectionRange) {
      estimatedSelectionAfter = opts.nextSelectionRange
    } else if (opts.nextCaretGlobalUtf16 === undefined || opts.nextCaretGlobalUtf16 === anchorUtf16 + text.length) {
      let nlCount = 0
      let lastNlIdx = -1
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 0x0a) {
          nlCount++
          lastNlIdx = i
        }
      }
      const afterPos: DocPosition = nlCount === 0
        ? { blockIndex: startPos.blockIndex, utf16Offset: startPos.utf16Offset + text.length }
        : { blockIndex: startPos.blockIndex + nlCount, utf16Offset: text.length - lastNlIdx - 1 }
      estimatedSelectionAfter = makeCollapsedSelection(afterPos, 'trailing')
    } else {
      estimatedSelectionAfter = makeCollapsedSelection(
        tab.selectionMapper.globalToDocPosition(opts.nextCaretGlobalUtf16),
        'trailing'
      )
    }

    const txRes = tab.history.apply(
      tab.tree,
      {
        byteOffset,
        deleteLength: deleteBytesLen,
        insertBytes
      },
      {
        timestampMs: opts.timestampMs,
        isolate: opts.isolate ?? isStructural,
        coalesceWindowMs: opts.coalesceWindowMs,
        origin: opts.origin,
        undoGroupId: opts.undoGroupId,
        undoLabel: opts.undoLabel,
        selectionBefore,
        selectionAfter: estimatedSelectionAfter
      }
    )

    this.invalidateActiveTokenCache(tab)
    const scanStats = tab.scanner.rescanAfterEdit(tab.tree, txRes.affectedRange)
    if (!isStructural && scanStats.convergedEarly && scanStats.rescannedBlocks === 1) {
      const blkId = tab.scanner.index.getBlockId(scanStats.startBlock)
      tab.blockVersions.set(blkId, (tab.blockVersions.get(blkId) ?? 0) + 1)
      if (!this.patchMountedBlock(scanStats.startBlock)) {
        this.renderViewport()
      }
      this.notifyOutlineAfterSingleBlock(tab, scanStats.startBlock)
    } else {
      tab.scanEpoch += 1
      tab.blockVersions.clear()
      this.renderViewport()
      this.notifyOutlineAfterRescan(tab, scanStats)
    }

    const nextGlobal = opts.nextCaretGlobalUtf16 ?? anchorUtf16 + text.length
    const nextPos = tab.selectionMapper.globalToDocPosition(nextGlobal)
    let selectionAfter: DocSelectionRange
    if (opts.nextSelectionRange) {
      selectionAfter = opts.nextSelectionRange
    } else if (nextPos.blockIndex < tab.scanner.index.count) {
      const b = tab.scanner.index.getBlock(nextPos.blockIndex)
      const blkLen = b.utf16End - b.utf16Start
      const blkText = this.readBlockDisplayText(tab, b.byteStart, b.byteEnd)
      // Preserve caret after a freshly inserted trailing newline at EOF so
      // typing immediately after Enter lands on the new line instead of before `\n`.
      const atTrailingNewline =
        text.includes('\n') &&
        nextGlobal >= b.utf16Start + blkText.length &&
        nextGlobal <= b.utf16Start + blkLen &&
        blkLen > blkText.length
      if (atTrailingNewline) {
        selectionAfter = makeCollapsedSelection(
          { blockIndex: nextPos.blockIndex, utf16Offset: nextGlobal - b.utf16Start },
          'trailing'
        )
      } else {
        const safeOffset = blkText.length > 0
          ? snapToCharBoundary(blkText, Math.min(nextPos.utf16Offset, blkText.length), 'trailing')
          : nextPos.utf16Offset
        selectionAfter = makeCollapsedSelection(
          { blockIndex: nextPos.blockIndex, utf16Offset: safeOffset },
          'trailing'
        )
      }
    } else {
      selectionAfter = makeCollapsedSelection(nextPos, 'trailing')
    }
    tab.selection = selectionAfter

    if ((opts.origin ?? 'user') === 'user') {
      this._lastUserInputAt = opts.timestampMs ?? Date.now()
    }
    this.syncActiveBlockClasses()
    this.syncHighlightLayer()
    this.emitSelectionChange(tab, selectionAfter)
    if (!this._imeBridge?.isComposing) {
      this.syncDomSelection(tab, selectionAfter)
    }
    this.syncEditContextFromSelection(tab, selectionAfter)
    this.emitContentChange(tab.tree.version, [byteOffset, byteOffset + insertBytes.byteLength])
  }

  private syncHighlightLayer(): void {
    const tab = this._activeTab
    if (!tab || !this._highlightLayer.supported) return

    const hasSelection = Boolean(tab.selection && !tab.selection.isCollapsed)
    const hasSearch = this._activeSearchHits.length > 0
    const hasPreedit = Boolean(tab.preedit && tab.preedit.text.length > 0)
    const pluginProviders = this._extensions.getActiveHighlightProviders()
    const hasPluginHighlights =
      pluginProviders.length > 0 ||
      this._highlightLayer.getActivePluginHighlightNames().length > 0
    if (!hasSelection && !hasSearch && !hasPreedit && !hasPluginHighlights) {
      if (this._hasActiveHighlights) {
        this._highlightLayer.clearAll()
        this._hasActiveHighlights = false
      }
      return
    }
    this._hasActiveHighlights = true

    const collectGroupIndexedNodes = (node: DomElementLike, out: Array<{ blockIndex: number; el: DomElementLike }>): void => {
      const children = node.childNodes
      for (let i = 0; i < children.length; i++) {
        const child = children[i]
        if ('replaceData' in child) continue
        const rawIdx = child.getAttribute('data-block-index')
        if (rawIdx !== null && /^\d+$/.test(rawIdx)) {
          out.push({ blockIndex: Number(rawIdx), el: child })
        }
        collectGroupIndexedNodes(child, out)
      }
    }

    const collectAlignedTextSegments = (el: DomElementLike, logicalText: string): MountedSegment<unknown>[] => {
      const rawSegments = collectTextSegmentsFromElement(el)
      if (rawSegments.length === 0 || el.tagName !== 'TR') return rawSegments
      const aligned: MountedSegment<unknown>[] = []
      let cursor = 0
      for (const seg of rawSegments) {
        if (!seg.text) continue
        const pos = logicalText.indexOf(seg.text, cursor)
        const logicalStart = pos >= 0 ? pos : seg.logicalStart
        const logicalEnd = logicalStart + seg.text.length
        aligned.push({ ...seg, logicalStart, logicalEnd })
        if (pos >= 0) cursor = logicalEnd
      }
      return aligned.length > 0 ? aligned : rawSegments
    }

    const registerView = (blockIndex: number, rootEl: DomElementLike, getText: () => string): void => {
      const first = rootEl.firstChild
      const isSingleTextNode = Boolean(first && 'replaceData' in first && rootEl.childNodes.length === 1)
      if (isSingleTextNode) {
        this._mountedViewsCache.set(blockIndex, {
          blockIndex,
          rootEl,
          textNode: first as DomTextLike,
          getText
        })
      } else {
        let cachedSegments: MountedSegment<unknown>[] | null = null
        const getSegments = (): MountedSegment<unknown>[] => {
          if (!cachedSegments) {
            cachedSegments = collectAlignedTextSegments(rootEl, getText())
          }
          return cachedSegments
        }
        this._mountedViewsCache.set(blockIndex, {
          blockIndex,
          rootEl,
          textNode: first && 'replaceData' in first ? (first as DomTextLike) : null,
          getText,
          logicalToDom: (utf16Offset, affinity) =>
            mapLogicalOffsetInSegments(getSegments(), utf16Offset, affinity)
        })
      }
    }

    this._mountedViewsCache.clear()
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (entry.groupEl) {
        const grouped: Array<{ blockIndex: number; el: DomElementLike }> = []
        collectGroupIndexedNodes(entry.groupEl, grouped)
        if (grouped.length > 0) {
          const idx = tab.scanner.index
          for (const g of grouped) {
            if (g.blockIndex < 0 || g.blockIndex >= idx.count) continue
            const blk = idx.getBlock(g.blockIndex)
            const rowText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
            registerView(g.blockIndex, g.el, () => rowText)
          }
          continue
        }
      }
      registerView(blockIndex, entry.groupEl ?? entry.slot.rootEl, () => entry.text)
    }

    this._highlightLayer.syncSelection(tab.selection, this._mountedViewsCache)

    if (this._activeSearchHits.length > 0) {
      const idx = tab.scanner.index
      const resolveSpan = (hit: SearchHit): SearchHitBlockSpan | null => {
        if (idx.count === 0) return null
        let blkIdx = hit.blockIndex
        if (blkIdx < 0 || blkIdx >= idx.count) {
          blkIdx = idx.findBlockAtByte(hit.byteStart)
        } else {
          const candidate = idx.getBlock(blkIdx)
          if (hit.byteStart < candidate.byteStart || hit.byteStart >= candidate.byteEnd) {
            blkIdx = idx.findBlockAtByte(hit.byteStart)
          }
        }
        const blk = idx.getBlock(blkIdx)
        return {
          blockIndex: blkIdx,
          utf16Start: Math.max(0, hit.utf16Start - blk.utf16Start),
          utf16End: Math.max(0, hit.utf16End - blk.utf16Start)
        }
      }
      this._highlightLayer.syncSearchHits(
        this._activeSearchHits,
        tab.activeSearchHitIndex,
        this._mountedViewsCache,
        resolveSpan,
        { prioritySegmentEnd: 0 }
      )
    } else {
      this._highlightLayer.clear('inkivaya-search-match')
      this._highlightLayer.clear('inkivaya-search-active')
      this._hasActiveHighlights = Boolean(
        hasSelection || hasPreedit || hasPluginHighlights
      )
    }

    if (tab.preedit && tab.preedit.text.length > 0) {
      let formatRanges: PreeditFormatRange[] | undefined
      if (tab.preeditFormats && tab.preeditFormats.length > 0) {
        const idx = tab.scanner.index
        const blkStartGlobal =
          tab.preedit.blockIndex >= 0 && tab.preedit.blockIndex < idx.count
            ? idx.getBlock(tab.preedit.blockIndex).utf16Start
            : 0
        const baseGlobal = this._imeBridge?.baseGlobalUtf16 ?? blkStartGlobal
        const mapped: PreeditFormatRange[] = []
        for (let i = 0; i < tab.preeditFormats.length; i++) {
          const fmt = tab.preeditFormats[i]
          if (fmt.underlineStyle?.toLowerCase() === 'none') continue
          const startUtf16 = Math.max(0, baseGlobal + fmt.rangeStart - blkStartGlobal)
          const endUtf16 = Math.max(startUtf16, baseGlobal + fmt.rangeEnd - blkStartGlobal)
          if (endUtf16 <= startUtf16) continue
          mapped.push({
            startUtf16,
            endUtf16,
            active: fmt.underlineThickness?.toLowerCase() === 'thick'
          })
        }
        if (mapped.length > 0) {
          formatRanges = mapped
        }
      }
      this._highlightLayer.syncImePreedit(
        tab.preedit.blockIndex,
        tab.preedit.startUtf16,
        tab.preedit.endUtf16,
        this._mountedViewsCache,
        formatRanges
      )
    } else {
      this._highlightLayer.clear('inkivaya-ime-preedit')
      this._highlightLayer.clear('inkivaya-ime-preedit-active')
    }

    if (hasPluginHighlights) {
      let firstBlock = Infinity
      let lastBlock = -1
      for (const blockIndex of this._mountedByIndex.keys()) {
        if (blockIndex < firstBlock) firstBlock = blockIndex
        if (blockIndex > lastBlock) lastBlock = blockIndex
      }
      if (lastBlock >= firstBlock) {
        this._highlightLayer.syncPluginDecorations(
          pluginProviders,
          firstBlock,
          lastBlock,
          this._mountedViewsCache,
          (blockIndex) => {
            const mounted = this._mountedByIndex.get(blockIndex)
            if (mounted) return mounted.text
            const idx = tab.scanner.index
            if (blockIndex < 0 || blockIndex >= idx.count) return ''
            const blk = idx.getBlock(blockIndex)
            return this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          }
        )
      } else {
        this._highlightLayer.syncPluginDecorations([], 0, -1, this._mountedViewsCache, () => '')
      }
    }
  }

  private ensureFullIndexForNavigation(scanner: LazyBlockScanner, tree: PieceBTree): BlockIndexTree {
    if (!scanner.progress.complete) {
      this._tailScheduler.cancel()
      while (!scanner.progress.complete) {
        scanner.scanTailSlice(tree, 50, 512 * 1024)
      }
      this.updateVirtualWindowAttr()
    }
    return scanner.index
  }

  private prepareForNavigation(): void {
    const tab = this._activeTab
    if (!tab) return
    this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
  }

  private isWindowed(): boolean {
    const tab = this._activeTab
    if (!tab) return false
    return tab.scanner.index.count > this._mountedByIndex.size
  }

  private getContainerPaddingTop(): number {
    const container = this._container
    if (!container) return 0
    if (this._cachedContainerPaddingTop !== null) {
      return this._cachedContainerPaddingTop
    }
    if (typeof Element !== 'undefined' && !(container instanceof Element)) {
      this._cachedContainerPaddingTop = 0
      return 0
    }
    const g = globalThis as {
      getComputedStyle?: (el: unknown) => { paddingTop?: string }
    }
    if (typeof g.getComputedStyle !== 'function') return 0
    try {
      const parsed = Number.parseFloat(g.getComputedStyle(container).paddingTop ?? '0')
      const resolved = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
      this._cachedContainerPaddingTop = resolved
      return resolved
    } catch {
      this._cachedContainerPaddingTop = 0
      return 0
    }
  }

  private getBlockOffset(index: number): number | null {
    const tab = this._activeTab
    if (!tab) return null
    const idx = tab.scanner.index
    if (index < 0 || index >= idx.count) return null
    return idx.getBlockOffsetY(index)
  }

  private clearResizeAnchorGuard(): void {
    this._resizeAnchor = null
    this._resizeSettleUntil = 0
  }

  private hasContainerLayoutGeometry(container: DomElementLike): boolean {
    const el = container as DomElementLike & {
      getBoundingClientRect?: () => { width: number; height: number }
    }
    if (typeof el.getBoundingClientRect !== 'function') return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }

  private attachResizeObservers(container: DomElementLike): void {
    const ResizeObserverCtor = (globalThis as { ResizeObserver?: ResizeObserverCtorLike }).ResizeObserver
    if (typeof ResizeObserverCtor !== 'function') return
    if (!this.hasContainerLayoutGeometry(container)) return

    this._containerResizeObserver?.disconnect()
    this._blockResizeObserver?.disconnect()
    this._observedBlockEls.clear()
    this._lastObservedContentWidth = 0

    const containerObserver = new ResizeObserverCtor((entries) => {
      const entry = entries[0]
      if (!entry || !this._activeTab || this._container !== container) return
      this._cachedContainerPaddingTop = null
      const nextWidth = entry.contentRect?.width ?? 0
      if (!Number.isFinite(nextWidth) || nextWidth <= 0) return
      if (this._lastObservedContentWidth <= 0) {
        this._lastObservedContentWidth = nextWidth
        const tab = this._activeTab
        if (tab && tab.scanner.index.count > 0 && !this._measuringHeights) {
          this.reestimateHeightsForWidth(tab, nextWidth)
          this.syncMountedBlockHeights(tab)
          this.renderViewport()
        }
        return
      }
      if (Math.abs(nextWidth - this._lastObservedContentWidth) > 1) {
        this.handleContainerWidthChange(nextWidth)
      }
    })
    containerObserver.observe(container)
    this._containerResizeObserver = containerObserver

    const blockObserver = new ResizeObserverCtor((entries) => {
      this.handleBlockResizeEntries(entries)
    })
    this._blockResizeObserver = blockObserver
    this.syncObservedBlockElements()
  }

  private syncObservedBlockElements(): void {
    const observer = this._blockResizeObserver
    if (!observer) return
    for (const [blockIndex, prevEl] of this._observedBlockEls) {
      const entry = this._mountedByIndex.get(blockIndex)
      const nextEl = entry ? (entry.groupEl ?? entry.slot.rootEl) : null
      if (!nextEl || nextEl !== prevEl) {
        observer.unobserve(prevEl)
        this._observedBlockEls.delete(blockIndex)
      }
    }
    for (const [blockIndex, entry] of this._mountedByIndex) {
      const el = entry.groupEl ?? entry.slot.rootEl
      if (this._observedBlockEls.get(blockIndex) !== el) {
        observer.observe(el, { box: 'border-box' })
        this._observedBlockEls.set(blockIndex, el)
      }
    }
  }

  private captureViewportAnchor(
    tab: InternalTabState,
    container: DomElementLike
  ): { blockIndex: number; offsetPx: number } | null {
    const styledContainer = container as DomElementLike & {
      getBoundingClientRect?: () => { top: number; height: number }
    }
    if (typeof styledContainer.getBoundingClientRect !== 'function') return null
    const containerRect = styledContainer.getBoundingClientRect()
    const viewportTop = containerRect.top
    const idx = tab.scanner.index
    let bestIndex = -1
    let bestDist = Infinity
    let bestOffset = 0
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex < 0 || blockIndex >= idx.count) continue
      if (idx.getBlockKind(blockIndex) === BlockKind.Blank) continue
      const el = (entry.groupEl ?? entry.slot.rootEl) as DomElementLike & {
        getBoundingClientRect?: () => { top: number; bottom: number; height: number }
      }
      if (typeof el.getBoundingClientRect !== 'function') continue
      const rect = el.getBoundingClientRect()
      if (rect.height <= 0 && rect.bottom <= rect.top) continue
      if (rect.bottom <= viewportTop) continue
      const dist = rect.top >= viewportTop ? rect.top - viewportTop : (viewportTop - rect.top) + 10000
      if (dist < bestDist) {
        bestDist = dist
        bestIndex = blockIndex
        bestOffset = rect.top - viewportTop
      }
    }
    return bestIndex >= 0 ? { blockIndex: bestIndex, offsetPx: bestOffset } : null
  }

  private reestimateHeightsForWidth(tab: InternalTabState, contentWidth: number): void {
    const idx = tab.scanner.index
    const total = idx.count
    const collapsedRanges = tab.collapsedRanges
    const mountedChildRanges: Array<readonly [number, number]> = []
    for (const startIdx of this._mountedByIndex.keys()) {
      if (startIdx < 0 || startIdx >= total) continue
      const endIdx = this.resolveMountedEndIndex(tab, startIdx)
      if (endIdx > startIdx) {
        mountedChildRanges.push([startIdx + 1, endIdx])
      }
    }
    const isMountedChild = (blockIndex: number): boolean => {
      for (let r = 0; r < mountedChildRanges.length; r++) {
        const [lo, hi] = mountedChildRanges[r]
        if (blockIndex >= lo && blockIndex <= hi) return true
      }
      return false
    }
    for (let i = 0; i < total; i++) {
      if (this._mountedByIndex.has(i)) continue
      if (mountedChildRanges.length > 0 && isMountedChild(i)) continue
      if (collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, i)) continue
      const byteLen = Math.max(0, idx.getBlockByteEnd(i) - idx.getBlockByteStart(i))
      const utf16Len = Math.max(0, idx.getBlockUtf16End(i) - idx.getBlockUtf16Start(i))
      const estimated = estimateBlockHeightForWidth(
        idx.getBlockKind(i),
        idx.getBlockLevel(i),
        byteLen,
        contentWidth,
        utf16Len
      )
      idx.setBlockHeight(i, estimated)
    }
  }

  private handleContainerWidthChange(nextWidth: number): void {
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container || this._measuringHeights) return
    const idx = tab.scanner.index
    if (idx.count === 0) {
      this._lastObservedContentWidth = nextWidth
      return
    }
    const anchor =
      this._resizeAnchor && Date.now() < this._resizeSettleUntil
        ? this._resizeAnchor
        : this.captureViewportAnchor(tab, container)
    if (anchor) {
      this._resizeAnchor = anchor
      this._resizeSettleUntil = Date.now() + RESIZE_SETTLE_WINDOW_MS
    }
    this._lastObservedContentWidth = nextWidth
    this.reestimateHeightsForWidth(tab, nextWidth)
    this.syncMountedBlockHeights(tab)
    if (anchor && anchor.blockIndex >= 0 && anchor.blockIndex < idx.count) {
      const padTop = this.getContainerPaddingTop()
      const nextScrollTop = Math.max(0, Math.round(padTop + idx.getBlockOffsetY(anchor.blockIndex) - anchor.offsetPx))
      tab.scrollTop = nextScrollTop
      this.renderViewport()
      const scrollEl = container as DomElementLike & { scrollTop?: number }
      if (typeof scrollEl.scrollTop === 'number') {
        scrollEl.scrollTop = tab.scrollTop
      }
    } else {
      this.renderViewport()
    }
  }

  private onScrollIdle(): void {
    this._scrollIdleTimer = null
    this._isScrolling = false
    if (!this._pendingResizeFlush) return
    this._pendingResizeFlush = false
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container) return
    this.flushPendingBlockResizes(tab, container)
  }

  private flushPendingBlockResizes(tab: InternalTabState, container: DomElementLike): void {
    const anchor = this.captureViewportAnchor(tab, container)
    const anchorIndex = anchor?.blockIndex ?? -1
    const result = this.syncMountedBlockHeights(tab, anchorIndex)
    if (!result.changed) return
    const scrollEl = container as DomElementLike & { scrollTop?: number }
    if (result.deltaAbove !== 0 && anchorIndex >= 0) {
      const nextScrollTop = Math.max(0, Math.round(tab.scrollTop + result.deltaAbove))
      tab.scrollTop = nextScrollTop
      if (typeof scrollEl.scrollTop === 'number') {
        scrollEl.scrollTop = nextScrollTop
      }
    }
    this.refreshVirtualSpacersFromIndex(tab)
    if (!this._isBackfillingViewport && this.needsViewportBackfill(tab)) {
      if (this.backfillViewport()) return
    }
    const nextAnchor = this.captureViewportAnchor(tab, container)
    if (nextAnchor) this._lastViewportAnchorIndex = nextAnchor.blockIndex
  }

  private handleBlockResizeEntries(entries: readonly ResizeObserverEntryLike[]): void {
    if (this._measuringHeights || entries.length === 0) return
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container) return
    let touchesMountedBlock = false
    let needsMeasure = false
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      const target = entry.target
      let observed = false
      for (const el of this._observedBlockEls.values()) {
        if (el === target) {
          observed = true
          break
        }
      }
      if (!observed) continue
      touchesMountedBlock = true
      const box = entry.borderBoxSize?.[0]
      const prev = typeof target === 'object' && target !== null
        ? this._lastMeasuredBoxByEl.get(target)
        : undefined
      if (
        !box ||
        !prev ||
        Math.abs(box.inlineSize - prev.width) > 0.5 ||
        Math.abs(box.blockSize - prev.height) > 0.5
      ) {
        needsMeasure = true
      }
    }
    if (!touchesMountedBlock || !needsMeasure) return

    if (this._isScrolling) {
      this._pendingResizeFlush = true
      return
    }
    this.flushPendingBlockResizes(tab, container)
  }

  private resolveMountedEndIndex(tab: InternalTabState, blockIndex: number): number {
    const entry = this._mountedByIndex.get(blockIndex)
    if (!entry) return blockIndex
    const blk = tab.scanner.index.getBlock(blockIndex)
    if (entry.groupEl) {
      if (blk.kind === BlockKind.Table) return this.resolveTableGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
      if (blk.kind === BlockKind.ListItem) return this.resolveListGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
      if (blk.kind === BlockKind.MathBlock) return this.resolveMathGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
      if (blk.kind === BlockKind.HtmlBlock) return this.resolveHtmlGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
      if (blk.kind === BlockKind.Callout) return this.resolveCalloutGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
    } else if (
      blk.kind === BlockKind.Code &&
      blk.level >= 3 &&
      (blk.flags & BlockFlag.IndentedCode) === 0 &&
      (blk.flags & BlockFlag.ClosedFence) === 0
    ) {
      return this.resolveFencedCodeSpan(tab, blockIndex)?.spanEnd ?? blockIndex
    }
    return blockIndex
  }

  private resolveTrailingViewportGapPx(tab: InternalTabState): number | null {
    const container = this._container as (DomElementLike & {
      getBoundingClientRect?: () => { top: number; bottom: number; height: number }
    }) | null
    if (!container || typeof container.getBoundingClientRect !== 'function') return null
    const containerRect = container.getBoundingClientRect()
    if (containerRect.height <= 0) return null
    const idx = tab.scanner.index
    let lastVisibleIdx = -1
    let lastBottom = -Infinity
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex < 0 || blockIndex >= idx.count) continue
      const el = (entry.groupEl ?? entry.slot.rootEl) as DomElementLike & {
        getBoundingClientRect?: () => { top: number; bottom: number; height: number }
      }
      if (typeof el.getBoundingClientRect !== 'function') return null
      const rect = el.getBoundingClientRect()
      if (rect.height <= 0 && rect.bottom <= rect.top) continue
      if (blockIndex > lastVisibleIdx) {
        lastVisibleIdx = blockIndex
        lastBottom = rect.bottom
      }
    }
    if (lastVisibleIdx < 0) return null
    return containerRect.bottom - lastBottom
  }

  private resolveBackfillTargetLast(
    tab: InternalTabState,
    lastMounted: number,
    viewBottomY: number
  ): number {
    const idx = tab.scanner.index
    const total = idx.count
    const lastCovered = lastMounted >= 0 ? this.resolveMountedEndIndex(tab, lastMounted) : -1
    const gapPx = this.resolveTrailingViewportGapPx(tab)
    if (gapPx !== null) {
      if (gapPx <= 1) return Math.max(lastMounted, 0)
      if (lastCovered + 1 >= total) return total - 1
      // Advance strictly by the actual remaining DOM gap below the last visible mounted block
      // so underestimated pending blocks (e.g. data-diagram-pending) never overshoot offscreen.
      const targetY = idx.getBlockOffsetY(lastCovered + 1) + gapPx
      return Math.min(total - 1, Math.max(lastCovered + 1, idx.findBlockAtY(targetY)))
    }
    return Math.min(total - 1, idx.findBlockAtY(viewBottomY))
  }

  private needsViewportBackfill(tab: InternalTabState): boolean {
    if (this._mountedByIndex.size === 0) return false
    const idx = tab.scanner.index
    if (typeof idx.findBlockAtY !== 'function' || typeof idx.getBlock !== 'function') return false
    const total = idx.count
    if (total === 0) return false
    let first = Infinity
    let last = -1
    for (const blockIndex of this._mountedByIndex.keys()) {
      if (blockIndex < first) first = blockIndex
      if (blockIndex > last) last = blockIndex
    }
    if (!Number.isFinite(first) || last < 0) return false
    const lastCovered = this.resolveMountedEndIndex(tab, last)
    const padTop = this.getContainerPaddingTop()
    const viewTopY = Math.max(0, tab.scrollTop - padTop)
    const viewBottomY = Math.max(0, tab.scrollTop + this._viewportHeight - padTop)
    const visibleFirst = idx.findBlockAtY(viewTopY)
    const visibleLast = idx.findBlockAtY(viewBottomY)
    const collapsedRanges = tab.collapsedRanges
    if (visibleFirst < first && !(collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, visibleFirst))) {
      return true
    }
    if (visibleLast > lastCovered && !(collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, visibleLast))) {
      const gapPx = this.resolveTrailingViewportGapPx(tab)
      if (gapPx === null || gapPx > 1) {
        return true
      }
    }
    return false
  }

  private backfillViewport(): boolean {
    if (this._isBackfillingViewport) return false
    const tab = this._activeTab
    if (!tab) return false
    let minFirst = Infinity
    let maxLast = -1
    for (const blockIndex of this._mountedByIndex.keys()) {
      if (blockIndex < minFirst) minFirst = blockIndex
      if (blockIndex > maxLast) maxLast = blockIndex
    }
    const padTop = this.getContainerPaddingTop()
    const viewBottomY = Math.max(0, tab.scrollTop + this._viewportHeight - padTop)
    this._isBackfillingViewport = true
    this._backfillMinFirst = Number.isFinite(minFirst) ? minFirst : -1
    this._backfillMaxLast = maxLast
    this._backfillTargetLast = this.resolveBackfillTargetLast(tab, maxLast, viewBottomY)
    try {
      return this.renderViewport()
    } finally {
      this._isBackfillingViewport = false
      this._backfillMinFirst = -1
      this._backfillMaxLast = -1
      this._backfillTargetLast = -1
    }
  }

  private refreshVirtualSpacersFromIndex(tab: InternalTabState): void {
    if (this._mountedByIndex.size === 0) return
    const idx = tab.scanner.index
    const total = idx.count
    let first = Infinity
    let last = -1
    for (const blockIndex of this._mountedByIndex.keys()) {
      if (blockIndex < first) first = blockIndex
      if (blockIndex > last) last = blockIndex
    }
    if (!Number.isFinite(first) || last < 0) return
    const topSpacerPx = first > 0 ? idx.getBlockOffsetY(first) : 0
    const endExclusive = this.resolveMountedEndIndex(tab, last) + 1
    const bottomSpacerPx =
      endExclusive < total ? Math.max(0, idx.totalHeight - idx.getBlockOffsetY(endExclusive)) : 0
    this.updateVirtualSpacers(topSpacerPx, bottomSpacerPx)
  }

  private syncMountedBlockHeights(
    tab: InternalTabState,
    anchorIndex = -1
  ): { changed: boolean; deltaAbove: number; anchorIndex: number } {
    if (this._measuringHeights || this._mountedByIndex.size === 0) {
      return { changed: false, deltaAbove: 0, anchorIndex: -1 }
    }
    const idx = tab.scanner.index
    const sorted: Array<{
      blockIndex: number
      endIndex: number
      kind: BlockKind
      rect: { top: number; height: number; width: number; bottom: number }
      skipWrite: boolean
    }> = []
    const collapsedRanges = tab.collapsedRanges
    const hasDiagramRenderer =
      this._container?.getAttribute?.('data-diagram-renderer') === 'active'
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex < 0 || blockIndex >= idx.count) continue
      if (collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, blockIndex)) continue
      const el = (entry.groupEl ?? entry.slot.rootEl) as DomElementLike & {
        getBoundingClientRect?: () => { top: number; height: number; width: number; bottom: number }
      }
      if (typeof el.getBoundingClientRect !== 'function') {
        return { changed: false, deltaAbove: 0, anchorIndex: -1 }
      }
      const blk = idx.getBlock(blockIndex)
      let endIndex = blockIndex
      let fencedSpan: FencedCodeSpan | null = null
      if (entry.groupEl) {
        if (blk.kind === BlockKind.Table) {
          endIndex = this.resolveTableGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
        } else if (blk.kind === BlockKind.ListItem) {
          endIndex = this.resolveListGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
        } else if (blk.kind === BlockKind.MathBlock) {
          endIndex = this.resolveMathGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
        } else if (blk.kind === BlockKind.HtmlBlock) {
          endIndex = this.resolveHtmlGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
        } else if (blk.kind === BlockKind.Callout) {
          endIndex = this.resolveCalloutGroupSpan(tab, blockIndex)?.endIndex ?? blockIndex
        }
      } else if (
        blk.kind === BlockKind.Code &&
        blk.level >= 3 &&
        (blk.flags & BlockFlag.IndentedCode) === 0 &&
        (blk.flags & BlockFlag.ClosedFence) === 0
      ) {
        fencedSpan = this.resolveFencedCodeSpan(tab, blockIndex)
        endIndex = fencedSpan?.spanEnd ?? blockIndex
      }
      const rootEl = entry.slot.rootEl
      const codeLang = hasDiagramRenderer
        ? (rootEl.getAttribute?.('data-code-lang') ?? '').trim().toLowerCase()
        : ''
      const awaitingDiagramDecoration =
        hasDiagramRenderer &&
        BUILTIN_DIAGRAM_LANGS.has(codeLang) &&
        !hasDiagramPreviewChild(rootEl) &&
        Boolean(fencedSpan && fencedSpan.bodyText.trim().length > 0)
      const skipWrite =
        el.getAttribute?.('data-diagram-pending') === 'true' ||
        rootEl.getAttribute?.('data-diagram-pending') === 'true' ||
        awaitingDiagramDecoration
      const rect = el.getBoundingClientRect()
      if (!skipWrite) {
        this._lastMeasuredBoxByEl.set(el, { width: rect.width, height: rect.height })
      }
      sorted.push({ blockIndex, endIndex, kind: blk.kind, rect, skipWrite })
    }
    if (sorted.length === 0) return { changed: false, deltaAbove: 0, anchorIndex: -1 }
    // Skip height writes in non-layout environments (e.g. jsdom where every rect is 0x0)
    // so Fenwick estimates and outline heading lookups stay intact.
    let hasRealLayout = false
    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i]
      if (item.kind !== BlockKind.Blank && (item.rect.height > 0 || item.rect.width > 0)) {
        hasRealLayout = true
        break
      }
    }
    if (!hasRealLayout) return { changed: false, deltaAbove: 0, anchorIndex: -1 }
    sorted.sort((a, b) => a.blockIndex - b.blockIndex)

    const containerEl = this._container as (DomElementLike & {
      getBoundingClientRect?: () => { top: number }
    }) | null
    const viewportTop =
      containerEl && typeof containerEl.getBoundingClientRect === 'function'
        ? containerEl.getBoundingClientRect().top
        : 0
    let computedAnchor = -1
    let bestAnchorDist = Infinity

    this._measuringHeights = true
    let changed = false
    let deltaAbove = 0
    try {
      for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i]
        if (cur.skipWrite) continue
        if (cur.kind !== BlockKind.Blank && cur.rect.bottom > viewportTop && (cur.rect.height > 0 || cur.rect.bottom > cur.rect.top)) {
          const dist = cur.rect.top >= viewportTop ? cur.rect.top - viewportTop : (viewportTop - cur.rect.top) + 10000
          if (dist < bestAnchorDist) {
            bestAnchorDist = dist
            computedAnchor = cur.blockIndex
          }
        }
        let measured = Math.max(0, Math.round(cur.rect.height))
        if (cur.kind === BlockKind.Blank && cur.rect.height <= 0.5) {
          measured = 0
        } else {
          // Use visual stride to the next contiguous visible mounted block so
          // CSS margin collapse across 0px Blank paragraphs is accounted for exactly.
          let expectedNext = cur.endIndex + 1
          for (let j = i + 1; j < sorted.length; j++) {
            const nxt = sorted[j]
            if (nxt.blockIndex !== expectedNext) break
            if (nxt.kind === BlockKind.Blank && nxt.rect.height <= 0.5) {
              expectedNext = nxt.endIndex + 1
              continue
            }
            const stride = Math.round(nxt.rect.top - cur.rect.top)
            if (stride >= 0) {
              measured = stride
            }
            break
          }
        }
        const current = idx.getBlockOffsetY(cur.endIndex + 1) - idx.getBlockOffsetY(cur.blockIndex)
        if (Math.abs(measured - current) <= 1) continue
        if (anchorIndex >= 0 && cur.endIndex < anchorIndex) {
          deltaAbove += measured - current
        }
        idx.setBlockHeight(cur.blockIndex, measured)
        for (let k = cur.blockIndex + 1; k <= cur.endIndex; k++) {
          idx.setBlockHeight(k, 0)
        }
        changed = true
      }
    } finally {
      this._measuringHeights = false
    }
    return { changed, deltaAbove, anchorIndex: computedAnchor }
  }

  private syncMountedTableHeights(tab: InternalTabState): boolean {
    return this.syncMountedBlockHeights(tab).changed
  }

  revealAnchorById(anchorId: string, options?: { viewportOffset?: number }): boolean {
    const tab = this._activeTab
    if (!tab || !anchorId) return false
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    for (let i = 0; i < idx.count; i++) {
      const blk = idx.getBlock(i)
      if (
        blk.kind !== BlockKind.HtmlBlock &&
        blk.kind !== BlockKind.Paragraph &&
        blk.kind !== BlockKind.Heading &&
        blk.kind !== BlockKind.ListItem &&
        blk.kind !== BlockKind.BlockQuote
      ) {
        continue
      }
      const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
      if (text.includes(anchorId)) {
        if (blk.kind === BlockKind.HtmlBlock) {
          const span = this.resolveHtmlGroupSpan(tab, i)
          const blockIds = span ? parsePureEmptyAnchorBlock(span.rawText) : null
          if (blockIds && blockIds.includes(anchorId)) {
            return this.revealBlock(span!.startIndex, options)
          }
          continue
        }
        const lineAnchors = findPureEmptyAnchorsInLine(text)
        if (lineAnchors.some((a) => a.anchorId === anchorId)) {
          return this.revealBlock(i, options)
        }
      }
    }
    return false
  }

  private computeListOutdentLen(
    tab: InternalTabState,
    idx: BlockIndexTree,
    blkIdx: number,
    lineText: string,
    parsed: ParsedListItem,
    requireListContext: boolean
  ): number | null {
    let targetIndent = 0
    let foundListContext = !requireListContext
    for (let j = blkIdx - 1; j >= 0; j--) {
      const prevBlk = idx.getBlock(j)
      if (prevBlk.kind === BlockKind.Blank) continue
      const prevIsIndentedList =
        prevBlk.kind === BlockKind.Code &&
        (prevBlk.flags & BlockFlag.IndentedCode) !== 0
      if (prevBlk.kind !== BlockKind.ListItem && !prevIsIndentedList) break
      const prevParsed = parseListItemLine(
        this.readBlockDisplayText(tab, prevBlk.byteStart, prevBlk.byteEnd)
      )
      if (!prevParsed) break
      foundListContext = true
      if (prevParsed.indentCols < parsed.indentCols) {
        targetIndent = prevParsed.indentCols
        break
      }
    }
    if (!foundListContext) return null
    const neededCols = Math.max(1, parsed.indentCols - targetIndent)
    let removeLen = 0
    let removedCols = 0
    let col = 0
    while (removeLen < parsed.indentEnd && removedCols < neededCols) {
      const code = lineText.charCodeAt(removeLen)
      const width = code === 0x09 ? 4 - (col % 4) : 1
      col += width
      removedCols += width
      removeLen += 1
    }
    return removeLen
  }

  private revealBlock(index: number, options?: { viewportOffset?: number }): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    if (index < 0 || index >= idx.count) return false
    const offset = options?.viewportOffset ?? 0
    const padTop = this.getContainerPaddingTop()
    const computeTargetScrollTop = (): number => {
      const raw = Math.max(0, padTop + idx.getBlockOffsetY(index) - offset)
      if (this._container && 'clientHeight' in this._container && 'scrollHeight' in this._container) {
        const scrollEl = this._container as DomElementLike & {
          clientHeight?: number
          scrollHeight?: number
        }
        const ch = typeof scrollEl.clientHeight === 'number' && scrollEl.clientHeight > 0 ? scrollEl.clientHeight : 0
        if (ch > 0 && typeof scrollEl.scrollHeight === 'number' && scrollEl.scrollHeight > 0) {
          const maxScroll = Math.max(0, scrollEl.scrollHeight - ch)
          return Math.min(raw, maxScroll)
        }
      }
      return raw
    }
    this._isRevealingBlock = true
    try {
      tab.scrollTop = computeTargetScrollTop()
      this.renderViewport()
      for (let pass = 0; pass < 2; pass++) {
        if (!this.syncMountedTableHeights(tab)) break
        tab.scrollTop = computeTargetScrollTop()
        this.renderViewport()
      }
      if (this._container && 'scrollTop' in this._container) {
        const scrollEl = this._container as DomElementLike & { scrollTop?: number }
        if (typeof scrollEl.scrollTop === 'number') {
          if (Math.abs(scrollEl.scrollTop - tab.scrollTop) > 1) {
            scrollEl.scrollTop = tab.scrollTop
          }
          const actual = scrollEl.scrollTop
          if (typeof actual === 'number' && Math.abs(actual - tab.scrollTop) > 1) {
            tab.scrollTop = Math.max(0, actual)
            this.renderViewport()
          }
        }
      }
    } finally {
      this._isRevealingBlock = false
    }
    return true
  }

  private readBlockDisplayText(tab: InternalTabState, byteStart: number, byteEnd: number): string {
    return sharedTextDecoder.decode(tab.tree.readSlice(byteStart, byteEnd)).replace(/\r?\n$/, '')
  }

  private applyBlockAttributes(
    slot: DomBlockSlot,
    kind: BlockKind,
    level: number,
    blockId: number,
    blockIndex: number,
    flags: BlockFlag = BlockFlag.None,
    indent = 0
  ): void {
    slot.boundBlockId = blockId
    slot.rootEl.setAttribute('data-block-id', String(blockId))
    slot.rootEl.setAttribute('data-block-index', String(blockIndex))
    slot.rootEl.setAttribute('data-block-kind', toPoolableKind(kind))
    if (kind === BlockKind.Heading) {
      const headingLevel = Math.min(6, Math.max(1, Math.trunc(level) || 1))
      slot.rootEl.setAttribute('data-heading-level', String(headingLevel))
      slot.rootEl.setAttribute('aria-level', String(headingLevel))
    } else {
      slot.rootEl.removeAttribute('data-heading-level')
      slot.rootEl.removeAttribute('aria-level')
    }
    const styledSlot = slot.rootEl as DomElementLike & { style?: { display?: string; minHeight?: string } }
    if (styledSlot.style) {
      if (kind === BlockKind.Blank) {
        if (this.shouldKeepBlankBlockVisible(this._activeTab, blockIndex)) {
          if (styledSlot.style.display === 'none') styledSlot.style.display = ''
          styledSlot.style.minHeight = '1.6em'
        } else {
          styledSlot.style.display = 'none'
          if (styledSlot.style.minHeight) styledSlot.style.minHeight = ''
        }
      } else {
        if (styledSlot.style.display === 'none') {
          styledSlot.style.display = ''
        }
        if (styledSlot.style.minHeight) {
          styledSlot.style.minHeight = ''
        }
      }
    }
    const isTaskItem = kind === BlockKind.ListItem && (flags & BlockFlag.TaskList) !== 0
    if (isTaskItem) {
      updateClassToken(slot.rootEl, 'mu-task-list-item', true)
      slot.rootEl.setAttribute('data-task-checked', (flags & BlockFlag.TaskChecked) !== 0 ? 'true' : 'false')
      slot.rootEl.setAttribute('data-task-indent', String(indent))
    } else if (slot.rootEl.getAttribute('data-task-checked') !== null) {
      updateClassToken(slot.rootEl, 'mu-task-list-item', false)
      slot.rootEl.removeAttribute('data-task-checked')
      slot.rootEl.removeAttribute('data-task-indent')
      slot.rootEl.removeAttribute('data-content-offset')
    }
    if (slot.rootEl.getAttribute('data-fenced-end') !== null && kind !== BlockKind.Code) {
      clearFencedCodeAttributes(slot.rootEl)
      clearCodeDomChildren(slot.rootEl)
    }
    if (this._extensions.blockExtensionCount > 0) {
      this._extensions.decorateBlockElement(slot.rootEl, blockIndex, kind)
    }
  }

  private getLockedComposingIndex(): number {
    const tab = this._activeTab
    if (!this._imeBridge?.isComposing || !tab?.selection) return -1
    const blockIndex = tab.selection.focus.blockIndex
    if (this._mountedByIndex.has(blockIndex)) return blockIndex
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return blockIndex
    const blk = idx.getBlock(blockIndex)
    let ownerIdx = -1
    if (blk.kind === BlockKind.Table) {
      ownerIdx = this.findOwningTableGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.Code) {
      ownerIdx = this.findOwningFencedCodeOpen(tab, blockIndex)
    } else if (blk.kind === BlockKind.ListItem) {
      ownerIdx = this.findOwningListGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.MathBlock) {
      ownerIdx = this.findOwningMathGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.HtmlBlock || blk.kind === BlockKind.Blank) {
      ownerIdx = this.findOwningHtmlGroupStart(tab, blockIndex)
    } else if (blk.kind === BlockKind.BlockQuote) {
      ownerIdx = this.findOwningCalloutGroupStart(tab, blockIndex)
    }
    return ownerIdx >= 0 ? ownerIdx : blockIndex
  }

  private clearElementChildren(el: DomElementLike): void {
    while (el.firstChild) {
      el.removeChild(el.firstChild)
    }
  }

  private unmountEntryNodeView(entry: MountedSlotEntry): void {
    const nv = entry.nodeView
    const nvContainer = entry.nodeViewContainer
    if (!nv) return
    entry.nodeView = undefined
    entry.nodeViewProviderId = undefined
    entry.nodeViewContainer = undefined
    try {
      nv.unmount()
    } finally {
      if (nvContainer) {
        this.clearElementChildren(nvContainer)
      }
      this.clearElementChildren(entry.slot.rootEl)
      entry.slot.textNodes.length = 0
    }
  }

  private commitBlockTextById(blockId: number, hintIndex: number, nextText: string): void {
    const tab = this._activeTab
    if (!tab) return
    const idx = tab.scanner.index
    if (hintIndex >= 0 && hintIndex < idx.count && idx.getBlockId(hintIndex) === blockId) {
      this.replaceBlockText(hintIndex, nextText)
      return
    }
    for (let i = 0; i < idx.count; i++) {
      if (idx.getBlockId(i) === blockId) {
        this.replaceBlockText(i, nextText)
        return
      }
    }
  }

  private tryMountNodeView(
    factory: DomFactoryLike,
    blockIndex: number,
    blockId: number,
    blockKind: BlockKind,
    rawText: string
  ): { providerId: string; instance: NodeViewInstance; container: DomElementLike } | null {
    const providers = this._extensions.getNodeViewProviders(blockKind)
    if (providers.length === 0) return null
    for (let i = 0; i < providers.length; i++) {
      const provider = providers[i]
      const nvContainer = factory.createElement('div')
      nvContainer.setAttribute('data-node-view-provider', provider.id)
      const instance = provider.mount({
        blockIndex,
        blockId,
        blockKind,
        rawText,
        container: nvContainer,
        factory,
        dispatchCommand: (commandId, args) => this.executeCommand(commandId, args),
        commitBlockText: (nextText) => this.commitBlockTextById(blockId, blockIndex, nextText)
      })
      if (instance) {
        return { providerId: provider.id, instance, container: nvContainer }
      }
    }
    return null
  }

  private populateSlotContent(
    entry: MountedSlotEntry,
    factory: DomFactoryLike,
    blockIndex: number,
    blockId: number,
    blockKind: BlockKind,
    blockFlags: BlockFlag,
    text: string
  ): void {
    const mounted = this.tryMountNodeView(factory, blockIndex, blockId, blockKind, text)
    if (mounted) {
      this.clearElementChildren(entry.slot.rootEl)
      entry.slot.textNodes.length = 0
      entry.slot.rootEl.appendChild(mounted.container)
      entry.nodeView = mounted.instance
      entry.nodeViewProviderId = mounted.providerId
      entry.nodeViewContainer = mounted.container
      return
    }
    const first = entry.slot.rootEl.firstChild
    const prevText =
      first && 'replaceData' in first && entry.slot.rootEl.childNodes?.length === 1
        ? (first as DomTextLike).data
        : (entry.slot.rootEl.textContent ?? '')
    this.renderBlockTextContent(entry.slot, blockKind, blockFlags, prevText, text, factory)
  }

  private renderTaskListItemContent(
    slot: DomBlockSlot,
    marker: ParsedTaskMarker,
    text: string,
    factory: DomFactoryLike
  ): void {
    const root = slot.rootEl
    let checkbox: DomElementLike | null = null
    if (root.firstChild && 'tagName' in root.firstChild && isTaskCheckboxElement(root.firstChild)) {
      checkbox = root.firstChild
    }
    while (root.firstChild) {
      const child = root.firstChild
      root.removeChild(child)
      if ('replaceData' in child) {
        slot.textNodes.push(child)
      }
    }
    if (!checkbox) {
      checkbox = factory.createElement('input')
      checkbox.setAttribute('type', 'checkbox')
      checkbox.setAttribute('data-task-checkbox', 'true')
    }
    checkbox.setAttribute(
      'class',
      marker.checked ? 'mu-task-list-checkbox mu-checkbox-checked' : 'mu-task-list-checkbox'
    )
    if (marker.checked) {
      checkbox.setAttribute('checked', '')
    } else {
      checkbox.removeAttribute('checked')
    }
    ;(checkbox as DomElementLike & { checked?: boolean }).checked = marker.checked
    root.appendChild(checkbox)

    const label = text.slice(marker.labelStart)
    const labelSpan = factory.createElement('span')
    labelSpan.setAttribute('class', 'mu-task-list-text')
    root.setAttribute('data-content-offset', String(marker.labelStart))
    labelSpan.setAttribute('data-content-offset', String(marker.labelStart))
    this.appendInlineOrPlainText(labelSpan, slot, label, factory, true, marker.labelStart)
    root.appendChild(labelSpan)
  }

  private appendPooledTextNode(
    target: DomElementLike,
    slot: DomBlockSlot,
    text: string,
    factory: DomFactoryLike
  ): void {
    const tn = slot.textNodes.pop()
    if (tn) {
      tn.replaceData(0, tn.length, text)
      target.appendChild(tn)
    } else {
      target.appendChild(factory.createTextNode(text))
    }
  }

  private appendHeadingContent(
    target: DomElementLike,
    slot: DomBlockSlot,
    text: string,
    factory: DomFactoryLike
  ): void {
    const match = HEADING_ATX_MARKER_RE.exec(text)
    if (!match) {
      this.appendInlineOrPlainText(target, slot, text, factory)
      return
    }
    const markerText = match[0]
    const rest = text.slice(markerText.length)
    const markerSpan = factory.createElement('span')
    markerSpan.setAttribute('class', 'mu-syntax-marker mu-heading-marker')
    this.appendPooledTextNode(markerSpan, slot, markerText, factory)
    target.appendChild(markerSpan)
    if (rest.length > 0) {
      this.appendInlineOrPlainText(target, slot, rest, factory, true, markerText.length)
    }
  }

  private appendInlineTokensToElement(
    target: DomElementLike,
    slot: DomBlockSlot,
    text: string,
    buf: FlatTokenBuffer,
    factory: DomFactoryLike,
    allowInlineMath = true,
    baseOffset = 0
  ): void {
    for (let i = 0; i < buf.count; i++) {
      const off = i * TOKEN_STRIDE
      const rawMeta = buf.data[off]
      const kind = unpackTokenKind(rawMeta)
      const flags = unpackTokenFlags(rawMeta)
      const slice = text.slice(buf.data[off + 1], buf.data[off + 2])
      if (!slice) continue

      // Wrap inline code backtick delimiters inside <code> so CSS can hide/reveal them cleanly
      if (
        kind === TokenKind.SyntaxMark &&
        (flags & TokenFlag.OpenMark) !== 0 &&
        slice.charCodeAt(0) === 0x60
      ) {
        let codeSlice: string | null = null
        let closeSlice: string | null = null
        let consume = 0
        if (i + 2 < buf.count) {
          const nextMeta = buf.data[(i + 1) * TOKEN_STRIDE]
          const next2Off = (i + 2) * TOKEN_STRIDE
          const next2Meta = buf.data[next2Off]
          const next2Slice = text.slice(buf.data[next2Off + 1], buf.data[next2Off + 2])
          if (
            unpackTokenKind(nextMeta) === TokenKind.Code &&
            unpackTokenKind(next2Meta) === TokenKind.SyntaxMark &&
            (unpackTokenFlags(next2Meta) & TokenFlag.CloseMark) !== 0 &&
            next2Slice === slice
          ) {
            const nextOff = (i + 1) * TOKEN_STRIDE
            codeSlice = text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
            closeSlice = next2Slice
            consume = 2
          }
        }
        if (closeSlice === null && i + 1 < buf.count) {
          const nextOff = (i + 1) * TOKEN_STRIDE
          const nextMeta = buf.data[nextOff]
          const nextSlice = text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
          if (
            unpackTokenKind(nextMeta) === TokenKind.SyntaxMark &&
            (unpackTokenFlags(nextMeta) & TokenFlag.CloseMark) !== 0 &&
            nextSlice === slice
          ) {
            closeSlice = nextSlice
            consume = 1
          }
        }
        if (closeSlice !== null) {
          const codeEl = factory.createElement('code')
          const openSpan = factory.createElement('span')
          openSpan.setAttribute('class', 'mu-syntax-marker mu-inline-code-marker')
          this.appendPooledTextNode(openSpan, slot, slice, factory)
          codeEl.appendChild(openSpan)
          if (codeSlice) {
            this.appendPooledTextNode(codeEl, slot, codeSlice, factory)
          }
          const closeSpan = factory.createElement('span')
          closeSpan.setAttribute('class', 'mu-syntax-marker mu-inline-code-marker')
          this.appendPooledTextNode(closeSpan, slot, closeSlice, factory)
          codeEl.appendChild(closeSpan)
          target.appendChild(codeEl)
          i += consume
          continue
        }
      }

      if (
        kind === TokenKind.SyntaxMark &&
        (flags & TokenFlag.OpenMark) !== 0 &&
        slice === '$' &&
        i + 2 < buf.count
      ) {
        const nextOff = (i + 1) * TOKEN_STRIDE
        const next2Off = (i + 2) * TOKEN_STRIDE
        const nextMeta = buf.data[nextOff]
        const next2Meta = buf.data[next2Off]
        const next2Slice = text.slice(buf.data[next2Off + 1], buf.data[next2Off + 2])
        if (
          unpackTokenKind(nextMeta) === TokenKind.Math &&
          unpackTokenKind(next2Meta) === TokenKind.SyntaxMark &&
          (unpackTokenFlags(next2Meta) & TokenFlag.CloseMark) !== 0 &&
          next2Slice === '$'
        ) {
          const mathSlice = text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
          if (!allowInlineMath) {
            this.appendPooledTextNode(target, slot, slice + mathSlice + next2Slice, factory)
            i += 2
            continue
          }
          const mathEl = factory.createElement('span')
          mathEl.setAttribute('class', 'mu-math')
          mathEl.setAttribute('data-math-tex', mathSlice)
          const openSpan = factory.createElement('span')
          openSpan.setAttribute('class', 'mu-syntax-marker')
          this.appendPooledTextNode(openSpan, slot, slice, factory)
          mathEl.appendChild(openSpan)
          const srcSpan = factory.createElement('span')
          srcSpan.setAttribute('class', 'mu-math-source')
          this.appendPooledTextNode(srcSpan, slot, mathSlice, factory)
          mathEl.appendChild(srcSpan)
          const closeSpan = factory.createElement('span')
          closeSpan.setAttribute('class', 'mu-syntax-marker')
          this.appendPooledTextNode(closeSpan, slot, next2Slice, factory)
          mathEl.appendChild(closeSpan)
          target.appendChild(mathEl)
          i += 2
          continue
        }
      }

      // Keep inline link `[` and `](url)` delimiters tagged with `.mu-link-marker`
      // so active blocks never expand long URLs and reflow typography (BL-136).
      if (
        kind === TokenKind.SyntaxMark &&
        (flags & TokenFlag.OpenMark) !== 0 &&
        slice === '[' &&
        i + 2 < buf.count
      ) {
        const labelOff = (i + 1) * TOKEN_STRIDE
        const closeOff = (i + 2) * TOKEN_STRIDE
        const labelMeta = buf.data[labelOff]
        const closeMeta = buf.data[closeOff]
        const closeSlice = text.slice(buf.data[closeOff + 1], buf.data[closeOff + 2])
        if (
          unpackTokenKind(labelMeta) === TokenKind.Link &&
          unpackTokenKind(closeMeta) === TokenKind.SyntaxMark &&
          (unpackTokenFlags(closeMeta) & TokenFlag.CloseMark) !== 0
        ) {
          const rawHref = extractLinkHrefFromCloseMarker(closeSlice)
          if (rawHref) {
            const safeHref = sanitizeSafeHref(rawHref)
            const customProtocolHref = !safeHref ? isUnsupportedCustomProtocolHref(rawHref) : null
            if (safeHref || customProtocolHref) {
              const labelSlice = text.slice(buf.data[labelOff + 1], buf.data[labelOff + 2])
              const openSpan = factory.createElement('span')
              openSpan.setAttribute('class', 'mu-syntax-marker mu-link-marker')
              this.appendPooledTextNode(openSpan, slot, slice, factory)
              target.appendChild(openSpan)

              const a = factory.createElement('a')
              a.setAttribute('class', 'mu-link')
              if (safeHref) {
                a.setAttribute('href', safeHref)
              } else if (customProtocolHref) {
                a.setAttribute('data-raw-href', customProtocolHref)
              }
              a.setAttribute('data-raw', `[${labelSlice}]${closeSlice.slice(1)}`)
              a.setAttribute('data-logical-start', String(baseOffset + buf.data[labelOff + 1]))
              a.setAttribute('data-logical-end', String(baseOffset + buf.data[labelOff + 2]))
              if (labelSlice.includes('`') || labelSlice.includes('*') || labelSlice.includes('_') || labelSlice.includes('~') || labelSlice.includes('=')) {
                this.appendInlineOrPlainText(a, slot, labelSlice, factory, false, baseOffset + buf.data[labelOff + 1])
              } else {
                this.appendPooledTextNode(a, slot, labelSlice, factory)
              }
              target.appendChild(a)

              const closeSpan = factory.createElement('span')
              closeSpan.setAttribute('class', 'mu-syntax-marker mu-link-marker')
              this.appendPooledTextNode(closeSpan, slot, closeSlice, factory)
              target.appendChild(closeSpan)
              i += 2
              continue
            }
          }
        }
      }

      if (kind === TokenKind.SyntaxMark && (flags & TokenFlag.HiddenSyntax) !== 0) {
        const markerSpan = factory.createElement('span')
        markerSpan.setAttribute('class', 'mu-syntax-marker')
        this.appendPooledTextNode(markerSpan, slot, slice, factory)
        target.appendChild(markerSpan)
        continue
      }

      if (kind === TokenKind.Strong && (flags & TokenFlag.NestedEm) !== 0) {
        const strongEl = factory.createElement('strong')
        const emEl = factory.createElement('em')
        this.appendPooledTextNode(emEl, slot, slice, factory)
        strongEl.appendChild(emEl)
        target.appendChild(strongEl)
        continue
      }

      if (kind === TokenKind.Math) {
        if (!allowInlineMath) {
          this.appendPooledTextNode(target, slot, slice, factory)
          continue
        }
        const mathEl = factory.createElement('span')
        mathEl.setAttribute('class', 'mu-math')
        mathEl.setAttribute('data-math-tex', slice)
        const srcSpan = factory.createElement('span')
        srcSpan.setAttribute('class', 'mu-math-source')
        this.appendPooledTextNode(srcSpan, slot, slice, factory)
        mathEl.appendChild(srcSpan)
        target.appendChild(mathEl)
        continue
      }

      if (kind === TokenKind.Link && i > 0 && i + 1 < buf.count) {
        const prevOff = (i - 1) * TOKEN_STRIDE
        const nextOff = (i + 1) * TOKEN_STRIDE
        const prevMeta = buf.data[prevOff]
        const nextMeta = buf.data[nextOff]
        const prevSlice = text.slice(buf.data[prevOff + 1], buf.data[prevOff + 2])
        const nextSlice = text.slice(buf.data[nextOff + 1], buf.data[nextOff + 2])
        if (
          unpackTokenKind(prevMeta) === TokenKind.SyntaxMark &&
          (unpackTokenFlags(prevMeta) & TokenFlag.OpenMark) !== 0 &&
          prevSlice === '[' &&
          unpackTokenKind(nextMeta) === TokenKind.SyntaxMark &&
          (unpackTokenFlags(nextMeta) & TokenFlag.CloseMark) !== 0
        ) {
          const rawHref = extractLinkHrefFromCloseMarker(nextSlice)
          if (rawHref) {
            const safeHref = sanitizeSafeHref(rawHref)
            const customProtocolHref = !safeHref ? isUnsupportedCustomProtocolHref(rawHref) : null
            if (safeHref || customProtocolHref) {
              const a = factory.createElement('a')
              a.setAttribute('class', 'mu-link')
              if (safeHref) {
                a.setAttribute('href', safeHref)
              } else if (customProtocolHref) {
                a.setAttribute('data-raw-href', customProtocolHref)
              }
              a.setAttribute('data-raw', `[${slice}]${nextSlice.slice(1)}`)
              a.setAttribute('data-logical-start', String(baseOffset + buf.data[off + 1]))
              a.setAttribute('data-logical-end', String(baseOffset + buf.data[off + 2]))
              this.appendPooledTextNode(a, slot, slice, factory)
              target.appendChild(a)
              continue
            }
          }
        }
      }

      // Hide pure empty inline anchors (e.g. `<a id="x"></a>`, `<A NAME="y" />`) without
      // mutating the raw Markdown buffer, preserving safe `data-anchor-id` jump targets.
      if (kind === TokenKind.HtmlInline) {
        const pureAnchor = parsePureEmptyAnchorAt(text, buf.data[off + 1])
        if (pureAnchor) {
          const anchorEl = factory.createElement('span')
          anchorEl.setAttribute('class', 'mu-empty-anchor-inline')
          anchorEl.setAttribute('data-anchor-id', pureAnchor.anchorId)
          anchorEl.setAttribute('data-raw-length', String(pureAnchor.end - pureAnchor.start))
          anchorEl.setAttribute('aria-hidden', 'true')
          target.appendChild(anchorEl)
          while (i + 1 < buf.count && buf.data[(i + 1) * TOKEN_STRIDE + 2] <= pureAnchor.end) {
            i++
          }
          continue
        }
      }

      // Pair allowlisted inline HTML open/close tokens when mixed with other Markdown tokens
      if (
        kind === TokenKind.HtmlInline &&
        slice.length >= 3 &&
        slice.charCodeAt(0) === 0x3c &&
        slice.charCodeAt(slice.length - 1) === 0x3e
      ) {
        const rawTag = slice.slice(1, -1)
        const lowerTag = rawTag.toLowerCase()
        if (SAFE_INLINE_HTML_TAGS.has(lowerTag)) {
          let closeTokIdx = -1
          for (let j = i + 1; j < buf.count; j++) {
            const jOff = j * TOKEN_STRIDE
            if (unpackTokenKind(buf.data[jOff]) !== TokenKind.HtmlInline) continue
            const jSlice = text.slice(buf.data[jOff + 1], buf.data[jOff + 2])
            if (
              jSlice.length === rawTag.length + 3 &&
              jSlice.charCodeAt(0) === 0x3c &&
              jSlice.charCodeAt(1) === 0x2f &&
              jSlice.charCodeAt(jSlice.length - 1) === 0x3e &&
              jSlice.slice(2, -1).toLowerCase() === lowerTag
            ) {
              closeTokIdx = j
              break
            }
          }
          if (closeTokIdx > i) {
            const closeOff = closeTokIdx * TOKEN_STRIDE
            const innerText = text.slice(buf.data[off + 2], buf.data[closeOff + 1])
            const closeSlice = text.slice(buf.data[closeOff + 1], buf.data[closeOff + 2])
            const el = factory.createElement(lowerTag)
            const openMarker = factory.createElement('span')
            openMarker.setAttribute('class', 'mu-syntax-marker')
            this.appendPooledTextNode(openMarker, slot, slice, factory)
            el.appendChild(openMarker)
            if (innerText.length > 0) {
              this.appendPooledTextNode(el, slot, innerText, factory)
            }
            const closeMarker = factory.createElement('span')
            closeMarker.setAttribute('class', 'mu-syntax-marker')
            this.appendPooledTextNode(closeMarker, slot, closeSlice, factory)
            el.appendChild(closeMarker)
            target.appendChild(el)
            i = closeTokIdx
            continue
          }
        }
      }

      const tag = tagForInlineToken(kind)
      if (!tag) {
        const tokBase = baseOffset + buf.data[off + 1]
        if (!tryRenderSafeInlineHtml(target, slot, slice, factory, (el, s, t, f) => this.appendPooledTextNode(el, s, t, f), tokBase) &&
            !appendTextWithSafeLinks(target, slot, slice, factory, tokBase)) {
          this.appendPooledTextNode(target, slot, slice, factory)
        }
      } else {
        const el = factory.createElement(tag)
        this.appendPooledTextNode(el, slot, slice, factory)
        target.appendChild(el)
      }
    }
  }

  private appendInlineOrPlainText(
    target: DomElementLike,
    slot: DomBlockSlot,
    text: string,
    factory: DomFactoryLike,
    allowInlineMath = true,
    baseOffset = 0
  ): void {
    if (!hasInlineFormatTrigger(text)) {
      this.appendPooledTextNode(target, slot, text, factory)
      return
    }
    const buf = this._inlineRenderBuf
    scanInlineTokens(text, buf, this.getInlineScanOptions())
    let hasSemanticTag = false
    for (let i = 0; i < buf.count; i++) {
      const tokenKind = unpackTokenKind(buf.data[i * TOKEN_STRIDE])
      if (tokenKind === TokenKind.Math && !allowInlineMath) continue
      if (tagForInlineToken(tokenKind) !== null) {
        hasSemanticTag = true
        break
      }
    }
    if (!hasSemanticTag) {
      if (tryRenderSafeInlineHtml(target, slot, text, factory, (el, s, t, f) => this.appendPooledTextNode(el, s, t, f), baseOffset)) {
        return
      }
      if (appendTextWithSafeLinks(target, slot, text, factory, baseOffset)) {
        return
      }
      this.appendPooledTextNode(target, slot, text, factory)
      return
    }
    this.appendInlineTokensToElement(target, slot, text, buf, factory, allowInlineMath, baseOffset)
  }

  private renderBlockTextContent(
    slot: DomBlockSlot,
    blockKind: BlockKind,
    blockFlags: BlockFlag,
    prevText: string,
    nextText: string,
    factory: DomFactoryLike
  ): void {
    if (blockKind === BlockKind.ListItem && (blockFlags & BlockFlag.TaskList) !== 0) {
      const marker = parseTaskListMarker(nextText)
      if (marker) {
        this.renderTaskListItemContent(slot, marker, nextText, factory)
        return
      }
    }
    if (blockKind === BlockKind.BlockQuote) {
      const quoted = parseBlockQuoteLine(nextText)
      if (quoted) {
        this.renderBlockQuoteContent(slot, quoted, factory, nextText.length - quoted.content.length)
        return
      }
    }
    if (blockKind === BlockKind.FootnoteDef) {
      const parsedFn = parseFootnoteDefLine(nextText)
      if (parsedFn) {
        this.renderFootnoteDefContent(slot, parsedFn, factory, nextText.length - parsedFn.body.length)
        return
      }
    }
    if (
      slot.rootEl.getAttribute('data-fenced-end') !== null ||
      slot.rootEl.getAttribute('data-code-lang') !== null ||
      slot.rootEl.getAttribute('data-code-highlighted') !== null ||
      slot.rootEl.getAttribute('data-diagram-pending') !== null
    ) {
      clearFencedCodeAttributes(slot.rootEl)
      clearCodeDomChildren(slot.rootEl)
    }
    if (
      slot.rootEl.getAttribute('data-quote-depth') !== null ||
      slot.rootEl.getAttribute('data-footnote-id') !== null ||
      slot.rootEl.getAttribute('data-html-group-end') !== null ||
      slot.rootEl.getAttribute('data-math-group-end') !== null ||
      slot.rootEl.getAttribute('data-callout-group-end') !== null
    ) {
      clearStructuredBlockAttributes(slot.rootEl)
      clearCodeDomChildren(slot.rootEl)
    }
    if (blockKind === BlockKind.Heading) {
      const root = slot.rootEl
      while (root.firstChild) {
        const child = root.firstChild
        root.removeChild(child)
        if ('replaceData' in child) {
          slot.textNodes.push(child)
        }
      }
      this.appendHeadingContent(root, slot, nextText, factory)
      return
    }
    if (blockKind === BlockKind.ThematicBreak) {
      const root = slot.rootEl
      updateClassToken(root, 'mu-thematic-break', true)
      while (root.firstChild) {
        const child = root.firstChild
        root.removeChild(child)
        if ('replaceData' in child) {
          slot.textNodes.push(child)
        }
      }
      const contentSpan = factory.createElement('span')
      contentSpan.setAttribute('class', 'mu-thematic-break-content')
      this.appendPooledTextNode(contentSpan, slot, nextText, factory)
      root.appendChild(contentSpan)
      return
    }
    if (!isProseBlockForInline(blockKind) || !hasInlineFormatTrigger(nextText)) {
      patchPlainTextInPlace(slot, prevText, nextText, factory)
      return
    }
    const buf = this._inlineRenderBuf
    scanInlineTokens(nextText, buf, this.getInlineScanOptions())
    let hasSemanticTag = false
    for (let i = 0; i < buf.count; i++) {
      if (tagForInlineToken(unpackTokenKind(buf.data[i * TOKEN_STRIDE])) !== null) {
        hasSemanticTag = true
        break
      }
    }
    if (!hasSemanticTag) {
      if (nextText.indexOf('](') !== -1 || nextText.indexOf('[^') !== -1 || nextText.indexOf('<') !== -1) {
        const root = slot.rootEl
        while (root.firstChild) {
          const child = root.firstChild
          root.removeChild(child)
          if ('replaceData' in child) slot.textNodes.push(child)
        }
        if (tryRenderSafeInlineHtml(root, slot, nextText, factory, (el, s, t, f) => this.appendPooledTextNode(el, s, t, f))) {
          return
        }
        if (appendTextWithSafeLinks(root, slot, nextText, factory)) {
          return
        }
        this.appendPooledTextNode(root, slot, nextText, factory)
        return
      }
      patchPlainTextInPlace(slot, prevText, nextText, factory)
      return
    }
    const root = slot.rootEl
    while (root.firstChild) {
      const child = root.firstChild
      root.removeChild(child)
      if ('replaceData' in child) {
        slot.textNodes.push(child)
      }
    }
    this.appendInlineTokensToElement(root, slot, nextText, buf, factory)
  }

  private reconcileNodeViewsForKinds(kinds: readonly BlockKind[]): void {
    const tab = this._activeTab
    const factory = this._factory
    if (!tab || !factory || this._mountedByIndex.size === 0) return
    const kindSet = new Set(kinds)
    const locked = this.getLockedComposingIndex()
    const idx = tab.scanner.index

    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex === locked || blockIndex < 0 || blockIndex >= idx.count) continue
      const blk = idx.getBlock(blockIndex)
      if (!kindSet.has(blk.kind)) continue
      const providers = this._extensions.getNodeViewProviders(blk.kind)
      const topProviderId = providers[0]?.id
      if (entry.nodeView && entry.nodeViewProviderId === topProviderId) continue
      const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
      if (entry.nodeView) {
        this.unmountEntryNodeView(entry)
      }
      this.populateSlotContent(entry, factory, blockIndex, blk.id, blk.kind, blk.flags, nextText)
      entry.text = nextText
    }
  }

  private unmountNodeViewsByProvider(providerId: string): void {
    const tab = this._activeTab
    const factory = this._factory
    if (this._mountedByIndex.size === 0) return
    const idx = tab?.scanner.index

    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (entry.nodeViewProviderId !== providerId) continue
      this.unmountEntryNodeView(entry)
      if (tab && factory && idx && blockIndex >= 0 && blockIndex < idx.count) {
        const blk = idx.getBlock(blockIndex)
        const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
        this.populateSlotContent(entry, factory, blockIndex, blk.id, blk.kind, blk.flags, nextText)
        entry.text = nextText
      }
    }
  }

  private redecorateMountedBlocks(): void {
    const tab = this._activeTab
    if (!tab || this._mountedByIndex.size === 0) return
    const idx = tab.scanner.index
    for (const [blockIndex, entry] of this._mountedByIndex) {
      if (blockIndex < 0 || blockIndex >= idx.count) continue
      const blk = idx.getBlock(blockIndex)
      this.applyBlockAttributes(entry.slot, blk.kind, blk.level, blk.id, blockIndex, blk.flags, blk.indent)
    }
  }

  private clearVirtualWindowDetailAttrs(container: DomElementLike): void {
    container.removeAttribute?.('data-virtualization-enabled')
    container.removeAttribute?.('data-virtual-total-blocks')
    container.removeAttribute?.('data-virtual-mounted-blocks')
    container.removeAttribute?.('data-virtual-materialized-blocks')
    container.removeAttribute?.('data-virtual-window-start')
    container.removeAttribute?.('data-virtual-window-end')
  }

  private updateVirtualWindowAttr(windowStart?: number, windowEnd?: number): void {
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container) return
    const total = tab.scanner.index.count
    const mounted = this._mountedByIndex.size
    const next = `mounted=${mounted},total=${total}`
    if (next !== this._lastVirtualWindowAttr) {
      this._lastVirtualWindowAttr = next
      container.setAttribute('data-virtual-window', next)
    }

    if (total > 200) {
      let winStart = windowStart ?? -1
      let winEnd = windowEnd ?? -1
      if ((winStart < 0 || winEnd < 0) && mounted > 0) {
        let minIdx = Infinity
        let maxIdx = -1
        for (const idx of this._mountedByIndex.keys()) {
          if (idx < minIdx) minIdx = idx
          if (idx > maxIdx) maxIdx = idx
        }
        winStart = minIdx
        winEnd = maxIdx
      }
      const detail = `${total}:${mounted}:${winStart}:${winEnd}`
      if (detail !== this._lastVirtualDetailAttr) {
        this._lastVirtualDetailAttr = detail
        container.setAttribute('data-virtualization-enabled', 'true')
        container.setAttribute('data-virtual-total-blocks', String(total))
        container.setAttribute('data-virtual-mounted-blocks', String(mounted))
        container.setAttribute('data-virtual-materialized-blocks', String(mounted))
        container.setAttribute('data-virtual-window-start', String(Math.max(0, winStart)))
        container.setAttribute('data-virtual-window-end', String(Math.max(0, winEnd)))
      }
    } else if (this._lastVirtualDetailAttr !== null) {
      this._lastVirtualDetailAttr = null
      this.clearVirtualWindowDetailAttrs(container)
    }
  }

  private ensureVirtualSpacers(container: DomElementLike, factory: DomFactoryLike): void {
    if (!('style' in container)) return
    const styledContainer = container as DomElementLike & { style?: { overflowAnchor?: string } }
    if (styledContainer.style && styledContainer.style.overflowAnchor !== 'none') {
      styledContainer.style.overflowAnchor = 'none'
    }
    if (!this._topSpacer) {
      const top = factory.createElement('div') as DomElementLike & {
        style?: { height: string; flexShrink?: string }
      }
      if (!top.style) return
      top.setAttribute('data-inkiva-spacer', 'top')
      top.setAttribute('aria-hidden', 'true')
      top.style.height = '0px'
      top.style.flexShrink = '0'
      this._topSpacer = top as DomElementLike & { style: { height: string; flexShrink?: string } }
      this._topSpacerHeight = 0
      container.insertBefore(this._topSpacer, container.firstChild)
    }
    if (!this._bottomSpacer) {
      const bottom = factory.createElement('div') as DomElementLike & {
        style?: { height: string; flexShrink?: string }
      }
      if (!bottom.style) return
      bottom.setAttribute('data-inkiva-spacer', 'bottom')
      bottom.setAttribute('aria-hidden', 'true')
      bottom.style.height = '0px'
      bottom.style.flexShrink = '0'
      this._bottomSpacer = bottom as DomElementLike & { style: { height: string; flexShrink?: string } }
      this._bottomSpacerHeight = 0
      container.appendChild(this._bottomSpacer)
    }
  }

  private updateVirtualSpacers(topPx: number, bottomPx: number): void {
    const nextTop = Math.max(0, Math.round(topPx))
    const nextBottom = Math.max(0, Math.round(bottomPx))
    if (this._topSpacer && nextTop !== this._topSpacerHeight) {
      this._topSpacerHeight = nextTop
      this._topSpacer.style.height = `${nextTop}px`
    }
    if (this._bottomSpacer && nextBottom !== this._bottomSpacerHeight) {
      this._bottomSpacerHeight = nextBottom
      this._bottomSpacer.style.height = `${nextBottom}px`
    }
  }

  private removeVirtualSpacers(): void {
    if (this._container) {
      if (this._topSpacer) {
        this._container.removeChild(this._topSpacer)
      }
      if (this._bottomSpacer) {
        this._container.removeChild(this._bottomSpacer)
      }
    }
    this._topSpacer = null
    this._bottomSpacer = null
    this._topSpacerHeight = -1
    this._bottomSpacerHeight = -1
  }

  private clearMountedSlots(): void {
    if (this._blockResizeObserver) {
      for (const el of this._observedBlockEls.values()) {
        this._blockResizeObserver.unobserve(el)
      }
    }
    this._observedBlockEls.clear()
    this.clearResizeAnchorGuard()
    this.clearActiveBlockClasses()
    for (const entry of this._mountedByIndex.values()) {
      this.unmountEntryNodeView(entry)
      if (this._container) {
        this._container.removeChild(entry.groupEl ?? entry.slot.rootEl)
      }
      entry.groupEl = undefined
    }
    this._mountedByIndex.clear()
    this._pool?.releaseAll()
    this.removeVirtualSpacers()
  }

  private acquireAndPopulateSlot(
    tab: InternalTabState,
    pool: ViewportDomPool,
    factory: DomFactoryLike,
    blockIndex: number
  ): MountedSlotEntry {
    const blk = tab.scanner.index.getBlock(blockIndex)
    const kind = toPoolableKind(blk.kind)
    // pool.acquire already sets data-block-id, data-block-index, and data-block-kind
    const slot = pool.acquire(kind, blk.id, blockIndex)
    const styledSlot = slot.rootEl as DomElementLike & { style?: { display?: string; minHeight?: string } }
    if (styledSlot.style) {
      if (blk.kind === BlockKind.Blank) {
        if (this.shouldKeepBlankBlockVisible(tab, blockIndex)) {
          if (styledSlot.style.display === 'none') styledSlot.style.display = ''
          styledSlot.style.minHeight = '1.6em'
        } else {
          styledSlot.style.display = 'none'
          if (styledSlot.style.minHeight) styledSlot.style.minHeight = ''
        }
      } else {
        if (styledSlot.style.display === 'none') {
          styledSlot.style.display = ''
        }
        if (styledSlot.style.minHeight) {
          styledSlot.style.minHeight = ''
        }
      }
    }
    if (blk.kind === BlockKind.Heading) {
      const headingLevel = Math.min(6, Math.max(1, Math.trunc(blk.level) || 1))
      slot.rootEl.setAttribute('data-heading-level', String(headingLevel))
      slot.rootEl.setAttribute('aria-level', String(headingLevel))
    } else if (slot.rootEl.getAttribute('data-heading-level') !== null) {
      slot.rootEl.removeAttribute('data-heading-level')
      slot.rootEl.removeAttribute('aria-level')
    }
    const isTaskItem = blk.kind === BlockKind.ListItem && (blk.flags & BlockFlag.TaskList) !== 0
    if (isTaskItem) {
      updateClassToken(slot.rootEl, 'mu-task-list-item', true)
      slot.rootEl.setAttribute('data-task-checked', (blk.flags & BlockFlag.TaskChecked) !== 0 ? 'true' : 'false')
      slot.rootEl.setAttribute('data-task-indent', String(blk.indent))
    } else if (slot.rootEl.getAttribute('data-task-checked') !== null) {
      updateClassToken(slot.rootEl, 'mu-task-list-item', false)
      slot.rootEl.removeAttribute('data-task-checked')
      slot.rootEl.removeAttribute('data-task-indent')
      slot.rootEl.removeAttribute('data-content-offset')
    }
    if (slot.rootEl.getAttribute('data-fenced-end') !== null && blk.kind !== BlockKind.Code) {
      clearFencedCodeAttributes(slot.rootEl)
      clearCodeDomChildren(slot.rootEl)
    }
    if (this._extensions.blockExtensionCount > 0) {
      this._extensions.decorateBlockElement(slot.rootEl, blockIndex, blk.kind)
    }
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    const entry: MountedSlotEntry = {
      slot,
      blockId: blk.id,
      version: tab.blockVersions.get(blk.id) ?? 0,
      scanEpoch: tab.scanEpoch,
      text
    }
    if (blk.kind === BlockKind.Code && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const span = this.resolveFencedCodeSpan(tab, blockIndex)
      if (span) {
        this.renderFencedCodeBlock(slot, span, factory)
        return entry
      }
    }
    if (
      blk.kind === BlockKind.ListItem &&
      (blk.flags & BlockFlag.TaskList) === 0 &&
      this._extensions.getNodeViewProviders(blk.kind).length === 0
    ) {
      const span = this.resolveListGroupSpan(tab, blockIndex)
      if (span) {
        entry.groupEl = this.buildListGroupElement(slot, span, factory)
        return entry
      }
    }
    if (blk.kind === BlockKind.Table && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const span = this.resolveTableGroupSpan(tab, blockIndex)
      if (span) {
        entry.groupEl = this.buildTableGroupElement(slot, span, factory)
        return entry
      }
    }
    if (blk.kind === BlockKind.MathBlock && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const span = this.resolveMathGroupSpan(tab, blockIndex)
      if (span) {
        entry.groupEl = this.buildMathGroupElement(slot, span, factory)
        return entry
      }
    }
    if (blk.kind === BlockKind.HtmlBlock && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const span = this.resolveHtmlGroupSpan(tab, blockIndex)
      if (span) {
        entry.groupEl = this.buildHtmlGroupElement(slot, span, factory)
        return entry
      }
    }
    if (blk.kind === BlockKind.Callout && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const span = this.resolveCalloutGroupSpan(tab, blockIndex)
      if (span) {
        entry.groupEl = this.buildCalloutGroupElement(tab, slot, span, factory)
        return entry
      }
    }
    if (blk.kind === BlockKind.Heading && this._extensions.getNodeViewProviders(blk.kind).length === 0) {
      const headingLevel = Math.min(6, Math.max(1, Math.trunc(blk.level) || 1))
      if (headingLevel > 1) {
        entry.groupEl = this.buildHeadingElement(slot, headingLevel, blk.id, blockIndex, text, factory)
        return entry
      }
    }
    this.populateSlotContent(entry, factory, blockIndex, blk.id, blk.kind, blk.flags, text)
    return entry
  }

  /**
   * Sliding-window edge diff:
   * 1. Evict slots outside `[first, last]` back into the pool.
   * 2. Retain unchanged intersecting slots with zero DOM mutations.
   * 3. Mount only newly entered head (`insertBefore`) and tail (`appendChild`) slots.
   */
  private renderViewport(): boolean {
    const tab = this._activeTab
    const container = this._container
    const pool = this._pool
    const factory = this._factory
    if (!tab || !container || !pool || !factory) return false

    const idx = tab.scanner.index
    const total = idx.count
    if (total === 0) {
      this._selectionActive = false
      this.clearMountedSlots()
      if (this._lastVirtualWindowAttr !== 'mounted=0,total=0') {
        this._lastVirtualWindowAttr = 'mounted=0,total=0'
        container.setAttribute('data-virtual-window', 'mounted=0,total=0')
      }
      if (this._lastVirtualDetailAttr !== null) {
        this._lastVirtualDetailAttr = null
        this.clearVirtualWindowDetailAttrs(container)
      }
      return false
    }

    const padTop = this.getContainerPaddingTop()
    const viewTopY = Math.max(0, tab.scrollTop - padTop)
    const viewBottomY = Math.max(0, tab.scrollTop + this._viewportHeight - padTop)
    let first = Math.max(0, idx.findBlockAtY(viewTopY) - this._overscan)
    let last = Math.min(total - 1, idx.findBlockAtY(viewBottomY) + this._overscan)
    if (this._isBackfillingViewport) {
      if (this._backfillMinFirst >= 0) {
        first = Math.min(first, this._backfillMinFirst)
      }
      // During height-shrink backfill, mount only up to the actual visible viewport gap
      // (no extra overscan) so offscreen local images are never eagerly mounted.
      const targetLast =
        this._backfillTargetLast >= 0 ? this._backfillTargetLast : idx.findBlockAtY(viewBottomY)
      last = Math.min(
        total - 1,
        this._backfillMaxLast >= 0 ? Math.max(this._backfillMaxLast, targetLast) : targetLast
      )
    }
    const firstKind = idx.getBlockKind(first)
    if (firstKind === BlockKind.Code) {
      const openIdx = this.findOwningFencedCodeOpen(tab, first)
      if (openIdx >= 0) {
        first = openIdx
      }
    } else if (
      firstKind === BlockKind.ListItem &&
      (idx.getBlockRawFlags(first) & BlockFlag.TaskList) === 0
    ) {
      const listStart = this.findOwningListGroupStart(tab, first)
      if (listStart >= 0) {
        first = listStart
      }
    } else if (firstKind === BlockKind.Table) {
      const tableStart = this.findOwningTableGroupStart(tab, first)
      if (tableStart >= 0) {
        first = tableStart
      }
    } else if (firstKind === BlockKind.MathBlock) {
      const mathStart = this.findOwningMathGroupStart(tab, first)
      if (mathStart >= 0) {
        first = mathStart
      }
    } else if (firstKind === BlockKind.HtmlBlock) {
      const htmlStart = this.findOwningHtmlGroupStart(tab, first)
      if (htmlStart >= 0) {
        first = htmlStart
      }
    } else if (firstKind === BlockKind.BlockQuote) {
      const calloutStart = this.findOwningCalloutGroupStart(tab, first)
      if (calloutStart >= 0) {
        first = calloutStart
      }
    }
    const collapsedRanges = tab.collapsedRanges
    let suppressedCodeLines: Set<number> | null = null
    for (let i = first; i <= last; i++) {
      if (suppressedCodeLines?.has(i)) continue
      if (collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, i)) continue
      const b = idx.getBlock(i)
      if (
        b.kind === BlockKind.Code &&
        b.level >= 3 &&
        (b.flags & BlockFlag.IndentedCode) === 0 &&
        (b.flags & BlockFlag.ClosedFence) === 0
      ) {
        const span = this.resolveFencedCodeSpan(tab, i)
        if (span && span.spanEnd > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.spanEnd; j++) {
            suppressedCodeLines.add(j)
          }
        }
      } else if (
        b.kind === BlockKind.ListItem &&
        (b.flags & BlockFlag.TaskList) === 0 &&
        this._extensions.getNodeViewProviders(b.kind).length === 0
      ) {
        const span = this.resolveListGroupSpan(tab, i)
        if (span && span.endIndex > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.endIndex; j++) {
            suppressedCodeLines.add(j)
          }
        }
      } else if (
        b.kind === BlockKind.Table &&
        this._extensions.getNodeViewProviders(b.kind).length === 0
      ) {
        const span = this.resolveTableGroupSpan(tab, i)
        if (span && span.endIndex > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.endIndex; j++) {
            suppressedCodeLines.add(j)
          }
        }
      } else if (
        b.kind === BlockKind.MathBlock &&
        this._extensions.getNodeViewProviders(b.kind).length === 0
      ) {
        const span = this.resolveMathGroupSpan(tab, i)
        if (span && span.endIndex > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.endIndex; j++) {
            suppressedCodeLines.add(j)
          }
        }
      } else if (
        b.kind === BlockKind.HtmlBlock &&
        this._extensions.getNodeViewProviders(b.kind).length === 0
      ) {
        const span = this.resolveHtmlGroupSpan(tab, i)
        if (span && span.endIndex > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.endIndex; j++) {
            suppressedCodeLines.add(j)
          }
        }
      } else if (
        b.kind === BlockKind.Callout &&
        this._extensions.getNodeViewProviders(b.kind).length === 0
      ) {
        const span = this.resolveCalloutGroupSpan(tab, i)
        if (span && span.endIndex > i) {
          if (!suppressedCodeLines) suppressedCodeLines = new Set<number>()
          for (let j = i + 1; j <= span.endIndex; j++) {
            suppressedCodeLines.add(j)
          }
        }
      }
    }
    const lockedComposingIndex = this.getLockedComposingIndex()
    this.ensureVirtualSpacers(container, factory)
    // Resize virtual spacers BEFORE evicting old slots so scrollHeight never collapses
    // transiently and forces Chromium to clamp scrollTop below the target position.
    const selFocusIdx = tab.selection?.focus.blockIndex ?? -1
    const hadSelectedBlock = selFocusIdx >= 0 && this._mountedByIndex.has(selFocusIdx)
    const topSpacerPx = first > 0 ? idx.getBlockOffsetY(first) : 0
    const bottomSpacerPx = last + 1 < total ? idx.totalHeight - idx.getBlockOffsetY(last + 1) : 0
    this.updateVirtualSpacers(topSpacerPx, bottomSpacerPx)

    // 1. Evict out-of-window slots (NEVER evict the active composing block during IME)
    let domChanged = false
    for (const [mountedIdx, entry] of this._mountedByIndex) {
      if (mountedIdx === lockedComposingIndex) continue
      if (
        mountedIdx < first ||
        mountedIdx > last ||
        suppressedCodeLines?.has(mountedIdx) ||
        (collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, mountedIdx))
      ) {
        this.unmountEntryNodeView(entry)
        const evictedEl = entry.groupEl ?? entry.slot.rootEl
        if (this._activeBlockEls.has(evictedEl)) {
          updateClassToken(evictedEl, 'mu-active', false)
          this._activeBlockEls.delete(evictedEl)
        }
        container.removeChild(evictedEl)
        entry.groupEl = undefined
        pool.release(entry.slot)
        this._mountedByIndex.delete(mountedIdx)
        domChanged = true
      }
    }

    // Track first surviving DOM node so prepended head slots stay in ascending order
    let firstRetainedIndex = Infinity
    for (const mountedIdx of this._mountedByIndex.keys()) {
      if (mountedIdx < firstRetainedIndex) firstRetainedIndex = mountedIdx
    }

    // 2. Retain / in-place patch existing window slots and mount newly entered edge slots
    for (let i = first; i <= last; i++) {
      if (
        suppressedCodeLines?.has(i) ||
        (collapsedRanges.length > 0 && isIndexInCollapsedRanges(collapsedRanges, i))
      ) {
        continue
      }
      const existing = this._mountedByIndex.get(i)
      const blk = idx.getBlock(i)
      const expectedVersion = tab.blockVersions.get(blk.id) ?? 0

      if (existing) {
        const expectedKind = toPoolableKind(blk.kind)
        if (
          existing.scanEpoch === tab.scanEpoch &&
          existing.blockId === blk.id &&
          existing.version === expectedVersion
        ) {
          // Zero DOM ops, zero text decode for untouched intersecting slot
          continue
        }
        if (existing.slot.kind === expectedKind) {
          this.applyBlockAttributes(existing.slot, blk.kind, blk.level, blk.id, i, blk.flags, blk.indent)
          const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          if (existing.nodeView) {
            const sameIdentity = existing.blockId === blk.id
            const kept = sameIdentity
              ? existing.nodeView.update({ blockIndex: i, rawText: nextText })
              : false
            if (!kept) {
              this.unmountEntryNodeView(existing)
              this.populateSlotContent(existing, factory, i, blk.id, blk.kind, blk.flags, nextText)
            }
            existing.text = nextText
          } else if (blk.kind === BlockKind.ListItem) {
            const span = this.resolveListGroupSpan(tab, i)
            if (span) {
              const nextGroup = this.buildListGroupElement(existing.slot, span, factory)
              this.replaceEntryGroupDom(existing, nextGroup, container)
              existing.text = nextText
            } else {
              if (existing.groupEl) {
                this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
              }
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (blk.kind === BlockKind.Table) {
            const span = this.resolveTableGroupSpan(tab, i)
            if (span) {
              const nextGroup = this.buildTableGroupElement(existing.slot, span, factory)
              this.replaceEntryGroupDom(existing, nextGroup, container)
              existing.text = nextText
            } else {
              if (existing.groupEl) {
                this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
              }
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (blk.kind === BlockKind.MathBlock) {
            const span = this.resolveMathGroupSpan(tab, i)
            if (span) {
              const nextGroup = this.buildMathGroupElement(existing.slot, span, factory)
              this.replaceEntryGroupDom(existing, nextGroup, container)
              existing.text = nextText
            } else {
              if (existing.groupEl) {
                this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
              }
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (blk.kind === BlockKind.HtmlBlock) {
            const span = this.resolveHtmlGroupSpan(tab, i)
            if (span) {
              const nextGroup = this.buildHtmlGroupElement(existing.slot, span, factory)
              this.replaceEntryGroupDom(existing, nextGroup, container)
              existing.text = nextText
            } else {
              if (existing.groupEl) {
                this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
              }
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (blk.kind === BlockKind.Callout) {
            const span = this.resolveCalloutGroupSpan(tab, i)
            if (span) {
              const nextGroup = this.buildCalloutGroupElement(tab, existing.slot, span, factory)
              this.replaceEntryGroupDom(existing, nextGroup, container)
              existing.text = nextText
            } else {
              if (existing.groupEl) {
                this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
              }
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (blk.kind === BlockKind.BlockQuote) {
            if (existing.groupEl) {
              this.replaceEntryGroupDom(existing, existing.slot.rootEl, container)
            }
            this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
            existing.text = nextText
          } else if (blk.kind === BlockKind.Code) {
            const span = this.resolveFencedCodeSpan(tab, i)
            if (span) {
              this.renderFencedCodeBlock(existing.slot, span, factory)
              existing.text = nextText
            } else if (
              existing.text !== nextText ||
              existing.slot.rootEl.getAttribute('data-fenced-end') !== null
            ) {
              this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
              existing.text = nextText
            }
          } else if (
            blk.kind === BlockKind.Heading &&
            this._extensions.getNodeViewProviders(blk.kind).length === 0
          ) {
            this.syncHeadingSlotElement(existing, blk.id, blk.level, i, nextText, container, factory)
          } else if (existing.text !== nextText || existing.slot.rootEl.getAttribute('data-quote-depth') !== null) {
            this.renderBlockTextContent(existing.slot, blk.kind, blk.flags, existing.text, nextText, factory)
            existing.text = nextText
          }
          existing.blockId = blk.id
          existing.version = expectedVersion
          existing.scanEpoch = tab.scanEpoch
          domChanged = true
          continue
        }
        // Kind changed at this index (e.g. after undo/redo full rescan): swap slot in place
        this.unmountEntryNodeView(existing)
        const replacement = this.acquireAndPopulateSlot(tab, pool, factory, i)
        const prevDom = existing.groupEl ?? existing.slot.rootEl
        container.insertBefore(replacement.groupEl ?? replacement.slot.rootEl, prevDom)
        container.removeChild(prevDom)
        if (this._activeBlockEls.has(prevDom)) {
          updateClassToken(prevDom, 'mu-active', false)
          this._activeBlockEls.delete(prevDom)
        }
        existing.groupEl = undefined
        pool.release(existing.slot)
        this._mountedByIndex.set(i, replacement)
        domChanged = true
        continue
      }

      const entry = this.acquireAndPopulateSlot(tab, pool, factory, i)
      const entryDom = entry.groupEl ?? entry.slot.rootEl
      const tailRef = this._bottomSpacer
      if (i < firstRetainedIndex) {
        const anchor = this._mountedByIndex.get(firstRetainedIndex)
        if (anchor) {
          container.insertBefore(entryDom, anchor.groupEl ?? anchor.slot.rootEl)
        } else if (tailRef) {
          container.insertBefore(entryDom, tailRef)
        } else {
          container.appendChild(entryDom)
        }
      } else {
        let nextAnchor: MountedSlotEntry | undefined
        for (let k = i + 1; k <= last; k++) {
          const candidate = this._mountedByIndex.get(k)
          if (candidate) {
            nextAnchor = candidate
            break
          }
        }
        if (nextAnchor) {
          container.insertBefore(entryDom, nextAnchor.groupEl ?? nextAnchor.slot.rootEl)
        } else if (tailRef) {
          container.insertBefore(entryDom, tailRef)
        } else {
          container.appendChild(entryDom)
        }
      }
      this._mountedByIndex.set(i, entry)
      domChanged = true
    }

    if (domChanged) {
      if (!this._deferColdOpenGeometry) {
        if (!this._containerResizeObserver && this.hasContainerLayoutGeometry(container)) {
          this.attachResizeObservers(container)
        }
        const liveAnchor = this.captureViewportAnchor(tab, container)
        const anchorIndex = liveAnchor?.blockIndex ?? this._lastViewportAnchorIndex
        const measured = this.syncMountedBlockHeights(tab, anchorIndex)
        if (measured.changed) {
          if (!this._isRevealingBlock && measured.deltaAbove !== 0 && anchorIndex >= 0) {
            const nextScrollTop = Math.max(0, Math.round(tab.scrollTop + measured.deltaAbove))
            tab.scrollTop = nextScrollTop
            const scrollEl = container as DomElementLike & { scrollTop?: number }
            if (typeof scrollEl.scrollTop === 'number') {
              scrollEl.scrollTop = nextScrollTop
            }
          }
          this.refreshVirtualSpacersFromIndex(tab)
          if (!this._isBackfillingViewport && this.needsViewportBackfill(tab)) {
            if (this.backfillViewport()) return true
          }
        }
        if (measured.anchorIndex >= 0) {
          this._lastViewportAnchorIndex = measured.anchorIndex
        }
        this.syncObservedBlockElements()
      }
      this.updateVirtualWindowAttr(first, last)
      this.syncActiveBlockClasses()
      this.syncHighlightLayer()
      if (
        !hadSelectedBlock &&
        selFocusIdx >= 0 &&
        this._mountedByIndex.has(selFocusIdx) &&
        tab.selection &&
        !this._imeBridge?.isComposing
      ) {
        const activeEl = (globalThis as { document?: { activeElement?: unknown } }).document?.activeElement
        if (activeEl === container) {
          this.syncDomSelection(tab, tab.selection)
        }
      }
    }
    return domChanged
  }

  destroy(): void {
    this._tailScheduler.cancel()
    if (this._scrollIdleTimer !== null) {
      clearTimeout(this._scrollIdleTimer)
      this._scrollIdleTimer = null
    }
    this._isScrolling = false
    this._pendingResizeFlush = false
    if (this._imeBridge?.isComposing) {
      this._imeBridge.handleCompositionCancel()
    }
    this._selectionActive = false
    this.clearMountedSlots()
    this._highlightLayer.clearAll()
    this._extensions.clear()
    this.detachContainerBindings()
    this._imeBridge?.destroy()
    this._mountedViewsCache.clear()
    this._activeTab = null
    this._activeSearchHits = []
    this._contentListeners.clear()
    this._selectionListeners.clear()
    this._outlineListeners.clear()
    this._container = null
    this._factory = null
    this._pool = null
    this._imeBridge = null
    this._lastVirtualWindowAttr = null
    this._lastVirtualDetailAttr = null
  }
}
