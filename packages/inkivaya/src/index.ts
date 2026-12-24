export {
  PieceBTree,
  type PieceTreeNode,
  type ImmutableDocumentSnapshot
} from './core/buffer/pieceTree'
export { captureSnapshot } from './core/snapshot/handoff'
export {
  TransactionHistory,
  type TransactionOrigin,
  type UndoMetadata,
  type BytePatch,
  type AffectedByteRange,
  type TransactionRecordOptions,
  type TransactionResult,
  type TransactionHistoryOptions
} from './core/history/transaction'
export {
  StepMap,
  StepMapping,
  type StepMapRange,
  type StepMapResult,
  type MappedSpan,
  type StepMapPatchLike
} from './core/history/stepMap'
export { FenwickTree, type FenwickHeightSnapshot } from './core/layout/fenwick'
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
  AUTO_REPLACE_PRESETS,
  DEFAULT_AUTO_REPLACE_PRESETS,
  compileAutoReplaceConfig,
  matchAutoReplaceBeforeSpace,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  validateAutoReplaceTrigger,
  type AutoReplaceMatch,
  type AutoReplacePresetDefinition,
  type AutoReplacePresetId,
  type AutoReplaceRule,
  type AutoReplaceTriggerValidationError,
  type CompiledAutoReplaceConfig
} from './core/input/autoReplace'
export {
  renderCommonMarkToHtml,
  type ParseOptions
} from './core/parser/cmGfmParser'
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
  type BoundsRectLike,
  type TextFormatLike,
  type TextUpdateEventLike,
  type TextFormatUpdateEventLike,
  type CharacterBoundsUpdateEventLike,
  type DomEventTargetLike,
  type ImeDomInputEventLike,
  type EditContextLike,
  type ImeBridgeCallbacks,
  type ImeBridgeOptions
} from './view/imeBridge'
export {
  createVirtualHighlightLayer,
  createDefaultHighlightDriver,
  ALL_HIGHLIGHT_NAMES,
  PLUGIN_HIGHLIGHT_PREFIX,
  assertPluginHighlightName,
  type InkivayaHighlightName,
  type StaticRangeInitLike,
  type StaticRangeLike,
  type HighlightLike,
  type HighlightRegistryLike,
  type VirtualHighlightDriver,
  type MountedBlockView,
  type SearchHitBlockSpan,
  type VirtualHighlightLayer
} from './view/highlightLayer'
export {
  ExtensionRegistry,
  normalizeKeyBinding,
  normalizeKeyEvent,
  type ExtensionRegistryEvents,
  type KeyEventLike
} from './plugins/extensionRegistry'
export {
  type ExtensionDisposer,
  type CommandContext,
  type EditorCommandSpec,
  type KeymapBindingSpec,
  type NodeViewMountContext,
  type NodeViewInstance,
  type NodeViewProvider,
  type HighlightDecorationRange,
  type HighlightDecorationProvider,
  type BlockExtensionHook,
  type InkivayaExtensionHost,
  type ExtensionRegistryStats
} from './plugins/types'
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
  type EditorKeyDownEventLike,
  type EditorPasteInput,
  type EditorTextEditOptions,
  type SearchHandle,
  type CapturedSnapshotHandle
} from './view/editorView'
export {
  type TableColumnAlign,
  type TableCellPosition,
  type TableCellRange,
  type TableInfo
} from './view/tableOps'
export * from './protocol/aiBridge'
export * from './protocol/sha256'
export * from './protocol/outline'
export * from './protocol/executor'
