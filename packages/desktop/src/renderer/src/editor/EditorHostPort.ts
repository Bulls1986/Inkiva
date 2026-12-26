import type { IndexCursor } from '../util/cursor'

export type InkivaKernelKind = 'muya' | 'inkivaya'

export interface IHeadingCollapseState {
  key: string
  level: number
  collapsed: boolean
  collapsible: boolean
}

export interface IImageDecodedEvidence {
  sourceUrl: string
  rawSrc: string
  naturalWidth: number
  naturalHeight: number
  alt?: string
  width?: string
  height?: string
}

export interface ITableOverwriteRequest {
  startRow: number
  startColumn: number
  endRow: number
  endColumn: number
  nonEmptyCount: number
}

export interface ITableResizeRequest {
  fromRows: number
  fromColumns: number
  toRows: number
  toColumns: number
  rowsRemoved: number
  columnsRemoved: number
  nonEmptyCount: number
}

export const EDITOR_ROOT_ATTR = 'data-inkiva-editor-root'
export const EDITOR_KERNEL_ATTR = 'data-inkiva-kernel'
export const EDITOR_COMPOSING_ATTR = 'data-composing'

export interface IDocumentSurface {
  revealBlock: (index: number, options?: { viewportOffset?: number }) => boolean
  getBlockOffset: (index: number) => number | null
  isWindowed: () => boolean
  prepareForNavigation: () => void
}

export interface EditorHostEvents {
  'content-change': { docVersion: number; dirtyByteRange?: [number, number] }
  'selection-change': { utf16Start: number; utf16End: number; line: number; column: number }
  'readonly-blocked': void
  'preview-image': { data: string }
  'heading-copy-link': { key: string }
  'diagram-zoom': { src?: string; alt?: string }
  milestones: {
    openStartAt: number
    firstScreenAt: number
    editableAt: number
    operationId?: string
  }
}

export interface ViewportDomPoolStats {
  active: number
  pooled: number
  createdTotal: number
  reusedTotal: number
}

/**
 * Optional hook exposed by Inkivaya's viewport DOM pool so cold tab switches
 * can recycle mounted block nodes instead of destroying and recreating DOM.
 */
export interface ViewportDomPoolHook {
  releaseAll(): void
  stats(): ViewportDomPoolStats
}

export interface EditorHostOptions {
  readOnly?: boolean
  spellcheckEnabled?: boolean
  autoPairBracket?: boolean
  autoPairMarkdownSyntax?: boolean
  autoPairQuote?: boolean
  strictDoubleTildeStrikethrough?: boolean
  autoReplaceEnabled?: boolean
  autoReplaceEnabledPresets?: readonly ('dash' | 'arrow' | 'notEqual' | 'ellipsis' | 'smartQuotes')[]
  customAutoReplaceRules?: readonly { id: string; trigger: string; replacement: string; enabled?: boolean }[]
  showImageCaption?: boolean
  fallbackImageCaptionToAlt?: boolean
  fontSize?: number
  lineHeight?: number
  paragraphSpacing?: number
  tabSize?: number
  editorFontFamily?: string
  codeFontFamily?: string
  codeFontSize?: number
  wrapCodeBlocks?: boolean
  codeBlockLineNumbers?: boolean
  autoCheck?: boolean
  domPool?: ViewportDomPoolHook
  [key: string]: unknown
}

export interface ColdTabHandle {
  readonly tabId: string
  readonly kernel: InkivaKernelKind
  readonly estimatedBytes: number
  dispose(): void
}

export interface EditorSnapshotHandle {
  docVersion: number
  toUtf8Chunks: () => IterableIterator<Uint8Array>
  toMarkdownString: () => string
  release: () => void
}

export interface EditorSearchOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
  regexp?: boolean
}

export interface EditorSearchHandle {
  total: number
  jumpTo: (index: number) => boolean
  clear: () => void
}

export interface EditorTocItem {
  content: string
  lvl: number
  slug: string
  blockIndex: number
}

export interface KernelDiagnostics {
  activeKernel: InkivaKernelKind
  requestedKernel: string | null
  source: 'override' | 'window-env' | 'process-env' | 'default'
  fallbackUsed: boolean
  supportedKernels: readonly InkivaKernelKind[]
}

/**
 * Engine-agnostic host boundary aligned with Inkivaya M0-ARCH-CONTRACT §2.1.
 * Desktop orchestration talks to this port so Muya and Inkivaya remain
 * interchangeable behind `INKIVA_KERNEL=muya|inkivaya`.
 */
export interface EditorHostPort {
  readonly kernel: InkivaKernelKind
  readonly surface: IDocumentSurface

  // 1. Lifecycle and cold/hot tab switching (G2a / G2b)
  mount(container: HTMLElement, initialMarkdown: string, options: EditorHostOptions): void
  attachTab(tabId: string, source: string | ColdTabHandle, options?: { operationId?: string }): void
  detachTab(tabId: string): ColdTabHandle
  destroy(): void

  // 2. Snapshots and content (G3)
  captureSnapshot(): EditorSnapshotHandle
  setContent(markdown: string, options?: { operationId?: string; allowReadOnly?: boolean }): void
  replaceContent(markdown: string, options?: { allowReadOnly?: boolean }): void

  // 3. Editing, history, search (G1 / G7)
  undo(): void
  redo(): void
  focus(): void
  blur(): void
  hasFocus(): boolean
  selectAll(): void
  search(query: string, opts?: EditorSearchOptions): EditorSearchHandle
  getTOC(): EditorTocItem[]
  setOptions(partial: Partial<EditorHostOptions>): void

  // 4. Event subscription (returns disposer, aligned with @inkiva/kernel EffectScope)
  on<K extends keyof EditorHostEvents>(
    event: K,
    listener: (payload: EditorHostEvents[K]) => void
  ): () => void

  // 5. Optional controlled AI Bridge & host parity helpers (implemented on InkivayaHostAdapter)
  isImeBusy?(): boolean
  getSelectionBlockRange?(): readonly [startBlock: number, endBlock: number] | null
  getLastUserInputAt?(): number
  selectRange?(utf16Start: number, utf16End: number): boolean
  setCursorByOffset?(cursor: IndexCursor): boolean
  revealAnchorById?(anchorId: string, options?: { viewportOffset?: number }): boolean
  getSelectedText?(): string
  formatInline?(type: string): boolean
  updateParagraph?(type: string): boolean
  createTable?(spec: { rows: number; columns: number }): boolean
  duplicateParagraph?(): boolean
  createParagraph?(): boolean
  deleteParagraph?(): boolean
  syncSearchMatchBlocks?(matches: ReadonlyArray<{ start: number; end: number }>): void
  unlinkAtText?(label: string, href: string, range?: { start: number; end: number }): boolean
  renumberNumericFootnotes?(): boolean
}
