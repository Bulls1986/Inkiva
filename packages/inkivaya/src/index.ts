export {
  PieceBTree,
  type PieceTreeNode,
  type ImmutableDocumentSnapshot
} from './core/buffer/pieceTree'
export { captureSnapshot } from './core/snapshot/handoff'
export {
  TransactionHistory,
  type BytePatch,
  type TransactionResult,
  type TransactionHistoryOptions
} from './core/history/transaction'
export { FenwickTree, type FenwickHeightSnapshot } from './core/layout/fenwick'
export {
  BlockIndexTree,
  BlockKind,
  type BlockEntry,
  type BlockIndexSnapshot
} from './core/index/blockTree'
export {
  LazyBlockScanner,
  DEFAULT_INITIAL_SCAN_BYTES,
  type ScanProgress
} from './core/parser/blockScanner'
export {
  TOKEN_STRIDE,
  TokenKind,
  TokenFlag,
  createFlatTokenBuffer,
  packTokenMeta,
  unpackTokenKind,
  unpackTokenFlags,
  unpackTokenDepth,
  pushFlatToken,
  type FlatTokenBuffer
} from './core/parser/flatTokens'
export {
  scanInlineTokens,
  rescanInlineRegion,
  type IncrementalScanRange
} from './core/parser/inlineScanner'
export {
  ContiguousBufferSearch,
  type BufferSearchOptions,
  type BufferSearchEngine,
  type BufferSearchScanner,
  type SearchHit
} from './core/search/bufferSearch'
export {
  createViewportDomPool,
  type PoolableBlockKind,
  type DomTextLike,
  type DomElementLike,
  type DomFactoryLike,
  type DomBlockSlot,
  type ViewportDomPool
} from './view/domPool'
export {
  patchPlainTextInPlace,
  patchBlockTokens,
  type PatchMetrics
} from './view/patchRenderer'
export { OffsetMap, type DomPosition } from './view/offsetMap'
export {
  ImeBridge,
  type ImeMode,
  type ImeCommitEvent,
  type ImeBridgeCallbacks,
  type ImeBridgeOptions
} from './view/imeBridge'
export {
  InkivayaEditor,
  IdleTailScheduler,
  DEFAULT_TAIL_SLICE_BUDGET_MS,
  DEFAULT_TAIL_SLICE_MAX_BYTES,
  type IDocumentSurface,
  type TocEntry,
  type ColdTabHandle,
  type ContentChangeEvent,
  type SelectionChangeEvent,
  type TailSchedulerDriver,
  type InkivayaEditorOptions,
  type EditorViewOptions,
  type SearchHandle,
  type CapturedSnapshotHandle
} from './view/editorView'
