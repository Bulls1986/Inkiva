export {
  PieceBTree,
  type PieceTreeNode,
  type ImmutableDocumentSnapshot
} from './core/buffer/pieceTree'
export { captureSnapshot } from './core/snapshot/handoff'
export {
  BlockIndexTree,
  BlockKind,
  BlockFlag,
  CalloutType,
  packBlockFlags,
  unpackBlockFlags,
  unpackBlockSubtype,
  unpackBlockIndent,
  type BlockEntry,
  type RawBlockRecord,
  type BlockIndexSnapshot
} from './core/index/blockTree'
export {
  LazyBlockScanner,
  DEFAULT_INITIAL_SCAN_BYTES,
  type ScanProgress,
  type LazyBlockScannerOptions,
  type RescanEditPatch,
  type RescanStats
} from './core/parser/blockScanner'
export {
  LinkRefRegistry,
  FootnoteRegistry,
  normalizeLinkLabel,
  type LinkRefEntry,
  type FootnoteDefEntry
} from './core/parser/registries'
export {
  TOKEN_STRIDE,
  AUX_STRIDE,
  TokenKind,
  TokenFlag,
  CodeHighlightCategory,
  createFlatTokenBuffer,
  createBlockAuxTable,
  pushBlockAuxSpan,
  packTokenMeta,
  unpackTokenKind,
  unpackTokenFlags,
  unpackTokenDepth,
  pushFlatToken,
  FlatTokenSlabPool,
  updateActiveRevealFlags,
  type FlatTokenBuffer,
  type BlockAuxTable
} from './core/parser/flatTokens'
export {
  DelimiterStack,
  DELIM_STRIDE,
  DELIM_CAN_OPEN,
  DELIM_CAN_CLOSE,
  DELIM_ACTIVE,
  computeDelimiterFlags,
  isAsciiWhitespace,
  isAsciiPunctuation,
  isUnicodeWhitespaceCode,
  isPunctuationChar,
  type ProcessEmphasisOptions
} from './core/parser/delimiterStack'
export {
  scanInlineTokens,
  scanCodeLineTokens,
  rescanInlineRegion,
  type IncrementalScanRange,
  type InlineScanOptions
} from './core/parser/inlineScanner'
export {
  renderCommonMarkToHtml,
  type ParseOptions
} from './core/parser/cmGfmParser'
export {
  TransactionHistory,
  type TransactionOrigin,
  type BytePatch,
  type AffectedByteRange,
  type TransactionRecordOptions,
  type TransactionResult,
  type TransactionHistoryOptions
} from './core/history/transaction'
export {
  createSelectionMapper,
  isHighSurrogate,
  isLowSurrogate,
  snapToCharBoundary,
  type DocPosition,
  type DocSelectionRange,
  type MountedSegment,
  type SelectionMapperHost,
  type LogicalToDomResult,
  type SelectionMapper
} from './core/selection/selectionMapper'
export {
  createPastePreprocessor,
  type PasteInput,
  type PasteResult,
  type PastePreprocessor
} from './core/paste/pastePreprocessor'
export { FenwickTree, type FenwickHeightSnapshot } from './core/layout/fenwick'
export {
  OutlineIndex,
  slugifyHeading,
  stripHeadingPrefix,
  isSetextUnderlineText,
  isSetextUnderlineCompanion,
  extractHeadingTitle,
  type ActiveOutlineHeading,
  type OutlineHeadingEntry
} from './core/index/outlineIndex'
export {
  ContiguousBufferSearch,
  type BufferSearchOptions,
  type SearchHit
} from './core/search/bufferSearch'
export * from './protocol/aiBridge'
export * from './protocol/sha256'
export * from './protocol/outline'
export * from './protocol/executor'
