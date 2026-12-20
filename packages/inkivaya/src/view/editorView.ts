import { PieceBTree } from '../core/buffer/pieceTree'
import { sharedTextDecoder, sharedTextEncoder } from '../core/buffer/utf8'
import { TransactionHistory } from '../core/history/transaction'
import { BlockKind, type BlockIndexTree } from '../core/index/blockTree'
import { DEFAULT_INITIAL_SCAN_BYTES, LazyBlockScanner } from '../core/parser/blockScanner'
import { ContiguousBufferSearch, type SearchHit } from '../core/search/bufferSearch'
import { captureSnapshot } from '../core/snapshot/handoff'
import {
  createViewportDomPool,
  type DomBlockSlot,
  type DomElementLike,
  type DomFactoryLike,
  type PoolableBlockKind,
  type ViewportDomPool
} from './domPool'
import { ImeBridge } from './imeBridge'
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
}

export interface EditorViewOptions {
  readonly viewportHeight?: number
  readonly overscanBlocks?: number
  readonly factory?: DomFactoryLike
  readonly imeMode?: 'edit-context' | 'plaintext-only'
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

interface InternalTabState {
  tabId: string
  tree: PieceBTree
  scanner: LazyBlockScanner
  history: TransactionHistory
  scrollTop: number
  disposed: boolean
  scanEpoch: number
  blockVersions: Map<number, number>
}

interface MountedSlotEntry {
  slot: DomBlockSlot
  blockId: number
  version: number
  scanEpoch: number
  text: string
}

const DEFAULT_VIEWPORT_HEIGHT = 720
const DEFAULT_OVERSCAN = 4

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
    default:
      return 'paragraph'
  }
}

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
}

function stripHeadingPrefix(raw: string): string {
  let i = 0
  while (i < raw.length && raw[i] === ' ') i++
  while (i < raw.length && raw[i] === '#') i++
  while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++
  return raw.slice(i).replace(/\r?\n$/, '')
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
export class InkivayaEditor {
  readonly kernel = 'inkivaya' as const
  readonly surface: IDocumentSurface

  private _container: DomElementLike | null = null
  private _factory: DomFactoryLike | null = null
  private _pool: ViewportDomPool | null = null
  private _imeBridge: ImeBridge | null = null
  private _searchEngine = new ContiguousBufferSearch()
  private readonly _tailScheduler: IdleTailScheduler

  private _viewportHeight = DEFAULT_VIEWPORT_HEIGHT
  private _overscan = DEFAULT_OVERSCAN
  private _activeTab: InternalTabState | null = null
  private _coldRegistry = new WeakMap<ColdTabHandle, InternalTabState>()
  private _mountedByIndex = new Map<number, MountedSlotEntry>()
  private _activeSearchHits: SearchHit[] = []
  private _lastVirtualWindowAttr: string | null = null
  private _contentListeners = new Set<(payload: ContentChangeEvent) => void>()
  private _selectionListeners = new Set<(payload: SelectionChangeEvent) => void>()

  constructor(options?: InkivayaEditorOptions) {
    this._tailScheduler = new IdleTailScheduler(options?.tailScheduler)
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

  get isTailScanComplete(): boolean {
    return this._activeTab?.scanner.progress.complete ?? true
  }

  get imeBridge(): ImeBridge | null {
    return this._imeBridge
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
    if (!tab) return null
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
    const byteOffset = tab.tree.utf16ToByte(blk.utf16Start + clampedUtf16)
    tab.history.apply(tab.tree, {
      byteOffset,
      deleteLength: 0,
      insertBytes
    })
    idx.applyEditDelta(blockIndex, insertBytes.byteLength, text.length)
    tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)

    if (!this.patchMountedBlock(blockIndex)) {
      this.renderViewport()
    }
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

  setViewportHeight(height: number): void {
    if (!Number.isFinite(height) || height <= 0) return
    if (height === this._viewportHeight) return
    this._viewportHeight = height
    this.renderViewport()
  }

  mount(container: DomElementLike, initialMarkdown: string, options?: EditorViewOptions): void {
    this._container = container
    this._factory = options?.factory ?? null
    this._lastVirtualWindowAttr = null
    this._viewportHeight = options?.viewportHeight ?? DEFAULT_VIEWPORT_HEIGHT
    this._overscan = options?.overscanBlocks ?? DEFAULT_OVERSCAN

    container.setAttribute('data-inkiva-editor-root', 'true')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')

    if (this._factory) {
      this._pool = createViewportDomPool(this._factory)
    }

    this._imeBridge = new ImeBridge(
      {
        getCaretUtf16: () => 0,
        onCommit: (ev) => {
          const tab = this._activeTab
          if (!tab) return
          const byteOffset = tab.tree.utf16ToByte(ev.anchorUtf16)
          const delByteEnd = tab.tree.utf16ToByte(ev.anchorUtf16 + ev.deleteLength)
          const insertBytes = sharedTextEncoder.encode(ev.text)
          tab.history.apply(tab.tree, {
            byteOffset,
            deleteLength: delByteEnd - byteOffset,
            insertBytes
          })
          this.emitContentChange(tab.tree.version, [byteOffset, byteOffset + insertBytes.byteLength])
        }
      },
      { mode: options?.imeMode, rootEl: container }
    )

    this.attachTab('default', initialMarkdown)
  }

  private createTabState(tabId: string, markdown: string): InternalTabState {
    const tree = PieceBTree.fromText(markdown)
    const scanner = new LazyBlockScanner()
    // Sync phase strictly scans only the initial 48 KB for fast G2a first-screen / Editable.
    scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)
    return {
      tabId,
      tree,
      scanner,
      history: new TransactionHistory(),
      scrollTop: 0,
      disposed: false,
      scanEpoch: 0,
      blockVersions: new Map()
    }
  }

  private startTailScanIfNeeded(state: InternalTabState): void {
    this._tailScheduler.cancel()
    if (state.scanner.progress.complete) return

    this._tailScheduler.schedule((budgetMs, maxBytes) => {
      if (this._activeTab !== state || state.disposed) return false
      state.scanner.scanTailSlice(state.tree, budgetMs, maxBytes)
      this.updateVirtualWindowAttr()
      return !state.scanner.progress.complete
    })
  }

  attachTab(tabId: string, source: string | ColdTabHandle): void {
    this._tailScheduler.cancel()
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
    this.renderViewport()
    this.startTailScanIfNeeded(nextState)
  }

  detachTab(tabId: string): ColdTabHandle {
    this._tailScheduler.cancel()
    const state = this._activeTab
    this.clearMountedSlots()
    this._activeTab = null

    if (!state) {
      const empty = this.createTabState(tabId, '')
      const handle = createColdHandle(empty)
      this._coldRegistry.set(handle, empty)
      return handle
    }
    state.tabId = tabId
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
    if (!tab) return
    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return
    const blk = idx.getBlock(blockIndex)
    const rawSlice = sharedTextDecoder.decode(tab.tree.readSlice(blk.byteStart, blk.byteEnd))
    const trailingNl = rawSlice.endsWith('\r\n') ? '\r\n' : rawSlice.endsWith('\n') ? '\n' : ''
    const nextBytes = sharedTextEncoder.encode(newText + trailingNl)
    const oldByteLen = blk.byteEnd - blk.byteStart
    const oldUtf16Len = blk.utf16End - blk.utf16Start

    tab.history.apply(tab.tree, {
      byteOffset: blk.byteStart,
      deleteLength: oldByteLen,
      insertBytes: nextBytes
    })
    idx.applyEditDelta(blockIndex, nextBytes.byteLength - oldByteLen, (newText + trailingNl).length - oldUtf16Len)
    tab.blockVersions.set(blk.id, (tab.blockVersions.get(blk.id) ?? 0) + 1)

    if (!this.patchMountedBlock(blockIndex)) {
      this.renderViewport()
    }
    this.emitContentChange(tab.tree.version, [blk.byteStart, blk.byteStart + nextBytes.byteLength])
  }

  /**
   * Single-block in-place edit fast path. Never tears down or rebuilds the viewport.
   */
  patchMountedBlock(blockIndex: number): boolean {
    const tab = this._activeTab
    const factory = this._factory
    if (!tab || !factory) return false
    const entry = this._mountedByIndex.get(blockIndex)
    if (!entry) return false

    const idx = tab.scanner.index
    if (blockIndex < 0 || blockIndex >= idx.count) return false
    const blk = idx.getBlock(blockIndex)
    if (entry.blockId !== blk.id) return false

    this.applyBlockAttributes(entry.slot, blk.kind, blk.level, blk.id, blockIndex)
    const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    patchPlainTextInPlace(entry.slot, entry.text, nextText, factory)
    entry.text = nextText
    entry.version = tab.blockVersions.get(blk.id) ?? 0
    entry.scanEpoch = tab.scanEpoch
    return true
  }

  undo(): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const res = tab.history.undo(tab.tree)
    if (!res) return false
    this.rescanAfterHistoryChange(tab)
    this.renderViewport()
    this.emitContentChange(tab.tree.version)
    return true
  }

  redo(): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const res = tab.history.redo(tab.tree)
    if (!res) return false
    this.rescanAfterHistoryChange(tab)
    this.renderViewport()
    this.emitContentChange(tab.tree.version)
    return true
  }

  search(query: string, opts?: { caseSensitive?: boolean; wholeWord?: boolean }): SearchHandle {
    const tab = this._activeTab
    if (!tab || query.length === 0) {
      this._activeSearchHits = []
      return { total: 0, jumpTo: () => false, clear: () => {} }
    }
    const snap = captureSnapshot(tab.tree)
    const hits = this._searchEngine.searchImmediate(snap, {
      query,
      caseSensitive: opts?.caseSensitive,
      wholeWord: opts?.wholeWord
    })
    snap.release()
    this._activeSearchHits = hits

    return {
      total: hits.length,
      jumpTo: (index: number) => {
        if (index < 0 || index >= this._activeSearchHits.length) return false
        const hit = this._activeSearchHits[index]
        this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
        const blkIdx = tab.scanner.index.findBlockAtByte(hit.byteStart)
        return this.revealBlock(blkIdx, { viewportOffset: 24 })
      },
      clear: () => {
        this._activeSearchHits = []
      }
    }
  }

  getTOC(): TocEntry[] {
    const tab = this._activeTab
    if (!tab) return []
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    const entries: TocEntry[] = []
    for (let i = 0; i < idx.count; i++) {
      const blk = idx.getBlock(i)
      if (blk.kind === BlockKind.Heading) {
        const raw = sharedTextDecoder.decode(tab.tree.readSlice(blk.byteStart, blk.byteEnd))
        const content = stripHeadingPrefix(raw)
        entries.push({
          content,
          lvl: blk.level,
          slug: slugifyHeading(content),
          blockIndex: i
        })
      }
    }
    return entries
  }

  scrollTo(scrollTop: number): void {
    const tab = this._activeTab
    if (!tab) return
    tab.scrollTop = Math.max(0, scrollTop)
    this.renderViewport()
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

  private rescanAfterHistoryChange(tab: InternalTabState): void {
    this._tailScheduler.cancel()
    const nextScanner = new LazyBlockScanner()
    nextScanner.scanInitialSync(tab.tree, tab.tree.byteLength || DEFAULT_INITIAL_SCAN_BYTES)
    tab.scanner = nextScanner
    tab.scanEpoch += 1
    tab.blockVersions.clear()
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

  private getBlockOffset(index: number): number | null {
    const tab = this._activeTab
    if (!tab) return null
    const idx = tab.scanner.index
    if (index < 0 || index >= idx.count) return null
    return idx.getBlockOffsetY(index)
  }

  private revealBlock(index: number, options?: { viewportOffset?: number }): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const idx = this.ensureFullIndexForNavigation(tab.scanner, tab.tree)
    if (index < 0 || index >= idx.count) return false
    const offset = options?.viewportOffset ?? 0
    tab.scrollTop = Math.max(0, idx.getBlockOffsetY(index) - offset)
    this.renderViewport()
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
    blockIndex: number
  ): void {
    slot.boundBlockId = blockId
    slot.rootEl.setAttribute('data-block-id', String(blockId))
    slot.rootEl.setAttribute('data-block-index', String(blockIndex))
    slot.rootEl.setAttribute('data-block-kind', toPoolableKind(kind))
    if (kind === BlockKind.Heading) {
      slot.rootEl.setAttribute('data-heading-level', String(level))
    } else {
      slot.rootEl.removeAttribute('data-heading-level')
    }
  }

  private updateVirtualWindowAttr(): void {
    const tab = this._activeTab
    const container = this._container
    if (!tab || !container) return
    const next = `mounted=${this._mountedByIndex.size},total=${tab.scanner.index.count}`
    if (next === this._lastVirtualWindowAttr) return
    this._lastVirtualWindowAttr = next
    container.setAttribute('data-virtual-window', next)
  }

  private clearMountedSlots(): void {
    if (this._container) {
      for (const entry of this._mountedByIndex.values()) {
        this._container.removeChild(entry.slot.rootEl)
      }
    }
    this._mountedByIndex.clear()
    this._pool?.releaseAll()
  }

  private acquireAndPopulateSlot(
    tab: InternalTabState,
    pool: ViewportDomPool,
    factory: DomFactoryLike,
    blockIndex: number
  ): MountedSlotEntry {
    const blk = tab.scanner.index.getBlock(blockIndex)
    const kind = toPoolableKind(blk.kind)
    const slot = pool.acquire(kind, blk.id, blockIndex)
    this.applyBlockAttributes(slot, blk.kind, blk.level, blk.id, blockIndex)
    const text = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
    patchPlainTextInPlace(slot, slot.rootEl.textContent ?? '', text, factory)
    return {
      slot,
      blockId: blk.id,
      version: tab.blockVersions.get(blk.id) ?? 0,
      scanEpoch: tab.scanEpoch,
      text
    }
  }

  /**
   * Sliding-window edge diff:
   * 1. Evict slots outside `[first, last]` back into the pool.
   * 2. Retain unchanged intersecting slots with zero DOM mutations.
   * 3. Mount only newly entered head (`insertBefore`) and tail (`appendChild`) slots.
   */
  private renderViewport(): void {
    const tab = this._activeTab
    const container = this._container
    const pool = this._pool
    const factory = this._factory
    if (!tab || !container || !pool || !factory) return

    const idx = tab.scanner.index
    const total = idx.count
    if (total === 0) {
      this.clearMountedSlots()
      if (this._lastVirtualWindowAttr !== 'mounted=0,total=0') {
        this._lastVirtualWindowAttr = 'mounted=0,total=0'
        container.setAttribute('data-virtual-window', 'mounted=0,total=0')
      }
      return
    }

    const first = Math.max(0, idx.findBlockAtY(tab.scrollTop) - this._overscan)
    const last = Math.min(total - 1, idx.findBlockAtY(tab.scrollTop + this._viewportHeight) + this._overscan)

    // 1. Evict out-of-window slots
    for (const [mountedIdx, entry] of this._mountedByIndex) {
      if (mountedIdx < first || mountedIdx > last) {
        container.removeChild(entry.slot.rootEl)
        pool.release(entry.slot)
        this._mountedByIndex.delete(mountedIdx)
      }
    }

    // Track first surviving DOM node so prepended head slots stay in ascending order
    let firstRetainedIndex = Infinity
    for (const mountedIdx of this._mountedByIndex.keys()) {
      if (mountedIdx < firstRetainedIndex) firstRetainedIndex = mountedIdx
    }

    // 2. Retain / in-place patch existing window slots and mount newly entered edge slots
    for (let i = first; i <= last; i++) {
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
          this.applyBlockAttributes(existing.slot, blk.kind, blk.level, blk.id, i)
          const nextText = this.readBlockDisplayText(tab, blk.byteStart, blk.byteEnd)
          if (existing.text !== nextText) {
            patchPlainTextInPlace(existing.slot, existing.text, nextText, factory)
            existing.text = nextText
          }
          existing.blockId = blk.id
          existing.version = expectedVersion
          existing.scanEpoch = tab.scanEpoch
          continue
        }
        // Kind changed at this index (e.g. after undo/redo full rescan): swap slot in place
        const replacement = this.acquireAndPopulateSlot(tab, pool, factory, i)
        container.insertBefore(replacement.slot.rootEl, existing.slot.rootEl)
        container.removeChild(existing.slot.rootEl)
        pool.release(existing.slot)
        this._mountedByIndex.set(i, replacement)
        continue
      }

      const entry = this.acquireAndPopulateSlot(tab, pool, factory, i)
      if (i < firstRetainedIndex) {
        const anchor = this._mountedByIndex.get(firstRetainedIndex)
        if (anchor) {
          container.insertBefore(entry.slot.rootEl, anchor.slot.rootEl)
        } else {
          container.appendChild(entry.slot.rootEl)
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
          container.insertBefore(entry.slot.rootEl, nextAnchor.slot.rootEl)
        } else {
          container.appendChild(entry.slot.rootEl)
        }
      }
      this._mountedByIndex.set(i, entry)
    }

    this.updateVirtualWindowAttr()
  }

  destroy(): void {
    this._tailScheduler.cancel()
    this.clearMountedSlots()
    this._activeTab = null
    this._activeSearchHits = []
    this._contentListeners.clear()
    this._selectionListeners.clear()
    this._container = null
    this._factory = null
    this._pool = null
    this._imeBridge = null
    this._lastVirtualWindowAttr = null
  }
}
