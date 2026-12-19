export {
  PieceBTree,
  type PieceTreeNode,
  type ImmutableDocumentSnapshot
} from './core/buffer/pieceTree'
export { captureSnapshot } from './core/snapshot/handoff'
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
  type FlatTokenBuffer
} from './core/parser/flatTokens'
export { scanInlineTokens } from './core/parser/inlineScanner'
export { FenwickTree, type FenwickHeightSnapshot } from './core/layout/fenwick'
export {
  ContiguousBufferSearch,
  type BufferSearchOptions,
  type SearchHit
} from './core/search/bufferSearch'
