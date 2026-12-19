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

interface InternalTabState {
  tabId: string
  tree: PieceBTree
  scanner: LazyBlockScanner
  history: TransactionHistory
  scrollTop: number
  disposed: boolean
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

  private _viewportHeight = DEFAULT_VIEWPORT_HEIGHT
  private _overscan = DEFAULT_OVERSCAN
  private _activeTab: InternalTabState | null = null
  private _coldRegistry = new WeakMap<ColdTabHandle, InternalTabState>()
  private _mountedSlots: Array<{ index: number; slot: DomBlockSlot; text: string }> = []
  private _activeSearchHits: SearchHit[] = []

  constructor() {
    this.surface = {
      revealBlock: (index, options) => this.revealBlock(index, options),
      getBlockOffset: (index) => this.getBlockOffset(index),
      isWindowed: () => this.isWindowed(),
      prepareForNavigation: () => this.prepareForNavigation()
    }
  }

  get scrollTop(): number {
    return this._activeTab?.scrollTop ?? 0
  }

  get mountedBlockCount(): number {
    return this._mountedSlots.length
  }

  get totalBlockCount(): number {
    return this._activeTab?.scanner.index.count ?? 0
  }

  get imeBridge(): ImeBridge | null {
    return this._imeBridge
  }

  mount(container: DomElementLike, initialMarkdown: string, options?: EditorViewOptions): void {
    this._container = container
    this._factory = options?.factory ?? null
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
          tab.history.apply(tab.tree, {
            byteOffset,
            deleteLength: delByteEnd - byteOffset,
            insertBytes: sharedTextEncoder.encode(ev.text)
          })
        }
      },
      { mode: options?.imeMode, rootEl: container }
    )

    this.attachTab('default', initialMarkdown)
  }

  private createTabState(tabId: string, markdown: string): InternalTabState {
    const tree = PieceBTree.fromText(markdown)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)
    // Finish small/medium docs within a tiny bounded budget so navigation/TOC stay accurate
    let guard = 0
    while (!scanner.progress.complete && guard < 128) {
      scanner.scanTailSlice(tree, 4, 128 * 1024)
      guard++
    }
    return {
      tabId,
      tree,
      scanner,
      history: new TransactionHistory(),
      scrollTop: 0,
      disposed: false
    }
  }

  attachTab(tabId: string, source: string | ColdTabHandle): void {
    this.clearMountedSlots()

    if (typeof source === 'string') {
      this._activeTab = this.createTabState(tabId, source)
    } else {
      const restored = this._coldRegistry.get(source)
      if (!restored || restored.disposed) {
        throw new Error(`Invalid or disposed ColdTabHandle for tab "${tabId}"`)
      }
      this._activeTab = restored
    }

    this.renderViewport()
  }

  detachTab(tabId: string): ColdTabHandle {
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
    this.renderViewport()
  }

  undo(): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const res = tab.history.undo(tab.tree)
    if (!res) return false
    // Rescan lightweight block offsets after undo
    const nextScanner = new LazyBlockScanner()
    nextScanner.scanInitialSync(tab.tree, tab.tree.byteLength || DEFAULT_INITIAL_SCAN_BYTES)
    tab.scanner = nextScanner
    this.renderViewport()
    return true
  }

  redo(): boolean {
    const tab = this._activeTab
    if (!tab) return false
    const res = tab.history.redo(tab.tree)
    if (!res) return false
    const nextScanner = new LazyBlockScanner()
    nextScanner.scanInitialSync(tab.tree, tab.tree.byteLength || DEFAULT_INITIAL_SCAN_BYTES)
    tab.scanner = nextScanner
    this.renderViewport()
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
    const idx = tab.scanner.index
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

  private ensureFullIndexForNavigation(scanner: LazyBlockScanner, tree: PieceBTree): BlockIndexTree {
    while (!scanner.progress.complete) {
      scanner.scanTailSlice(tree, 50, 512 * 1024)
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
    return tab.scanner.index.count > this._mountedSlots.length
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

  private clearMountedSlots(): void {
    if (this._container) {
      for (const item of this._mountedSlots) {
        this._container.removeChild(item.slot.rootEl)
      }
    }
    this._mountedSlots.length = 0
    this._pool?.releaseAll()
  }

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
      container.setAttribute('data-virtual-window', 'mounted=0,total=0')
      return
    }

    const first = Math.max(0, idx.findBlockAtY(tab.scrollTop) - this._overscan)
    const last = Math.min(total - 1, idx.findBlockAtY(tab.scrollTop + this._viewportHeight) + this._overscan)

    this.clearMountedSlots()

    for (let i = first; i <= last; i++) {
      const blk = idx.getBlock(i)
      const slot = pool.acquire(toPoolableKind(blk.kind), blk.id, i)
      if (blk.kind === BlockKind.Heading) {
        slot.rootEl.setAttribute('data-heading-level', String(blk.level))
      } else {
        slot.rootEl.removeAttribute('data-heading-level')
      }
      const text = sharedTextDecoder.decode(tab.tree.readSlice(blk.byteStart, blk.byteEnd)).replace(/\r?\n$/, '')
      patchPlainTextInPlace(slot, slot.rootEl.textContent ?? '', text, factory)
      container.appendChild(slot.rootEl)
      this._mountedSlots.push({ index: i, slot, text })
    }

    container.setAttribute('data-virtual-window', `mounted=${this._mountedSlots.length},total=${total}`)
  }

  destroy(): void {
    this.clearMountedSlots()
    this._activeTab = null
    this._activeSearchHits = []
    this._container = null
    this._factory = null
    this._pool = null
    this._imeBridge = null
  }
}
