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
