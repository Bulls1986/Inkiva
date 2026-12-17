import type { ContextBundleFileInput, OutlineSection } from '@inkiva/doc-core'

export type Disposer = () => void

// 1. DocumentReadPort (read-only & navigation facade)
export interface LineRange {
  startLine: number
  endLine: number
  startColumn?: number
  endColumn?: number
}

export interface DocumentReadPort {
  getActiveDocumentId(): string | null
  getFilePath(): string | null
  getRelativePath(): string | null
  getMode(): 'wysiwyg' | 'source'
  isReadOnly(): boolean
  getMarkdown(): string
  getSelectionText(): string
  getSelectionLineRange(): LineRange | null
  getOutline(): OutlineSection[]
  revealLine(line: number, column?: number): void
}

// 2. DocumentEventBus (always returns Disposer; debounced changed >= 300ms)
export interface DocumentEventMap {
  'doc:opened': { documentId: string; pathname: string | null }
  'doc:changed-debounced': { documentId: string; pathname: string | null; revision: number }
  'doc:external-reloaded': { documentId: string; pathname: string; markdown: string }
  'doc:saved': { documentId: string; pathname: string }
  'doc:readonly-changed': { documentId: string; readOnly: boolean }
  'doc:closed': { documentId: string; pathname: string | null }
}

export interface DocumentEventBus {
  on<K extends keyof DocumentEventMap>(
    event: K,
    handler: (payload: DocumentEventMap[K]) => void
  ): Disposer
  emit<K extends keyof DocumentEventMap>(event: K, payload: DocumentEventMap[K]): void
  scheduleChanged(payload: DocumentEventMap['doc:changed-debounced'], debounceMs?: number): void
  dispose(): void
}

// 3. SidecarMetadataStoreContract (zero .md / repo pollution)
export interface SidecarMetadataStoreContract<TPayload> {
  readonly namespace: string
  load(pathname: string): Promise<TPayload | null>
  save(pathname: string, payload: TPayload): Promise<void>
  clear(pathname: string): Promise<void>
  rekey(previousIdentity: string, nextIdentity: string): Promise<void>
}

// 4. ContentPipelineRegistry (explicit on-demand pipelines, never hot-path invasive)
export interface PastePreprocessorContext {
  rawText: string
  html?: string
  mode: 'wysiwyg' | 'source'
}

export interface PastePreprocessorResult {
  transformed: string
  changed: boolean
  appliedRules: string[]
}

export interface PastePreprocessor {
  id: string
  priority?: number
  process(ctx: PastePreprocessorContext): PastePreprocessorResult
}

export interface ContextFormatter {
  id: string
  format: 'xml' | 'markdown' | string
  render(inputs: readonly ContextBundleFileInput[]): string
}

export interface DiagramProviderDescriptor {
  id: string
  languages: readonly string[]
  lazyLoad: () => Promise<unknown>
}

export interface ContentPipelineRegistry {
  registerPastePreprocessor(plugin: PastePreprocessor): Disposer
  registerContextFormatter(formatter: ContextFormatter): Disposer
  registerDiagramProvider(provider: DiagramProviderDescriptor): Disposer
  runPastePreprocessors(ctx: PastePreprocessorContext): PastePreprocessorResult
  getContextFormatter(id: string): ContextFormatter | undefined
  listDiagramProviders(): readonly DiagramProviderDescriptor[]
}

// 5. ContributionRegistry (declarative commands & status-bar slots)
export interface CommandContribution {
  id: string
  title: string
  when?: () => boolean
  run: () => void | Promise<void>
}

export interface StatusBarSlotContribution {
  id: string
  alignment: 'left' | 'right'
  priority: number
  getLabel: () => string
  getTooltip?: () => string
  isVisible?: () => boolean
  onClick?: () => void
}

export interface ContributionRegistry {
  registerCommand(command: CommandContribution): Disposer
  registerStatusBarSlot(slot: StatusBarSlotContribution): Disposer
  listCommands(): readonly CommandContribution[]
  listStatusBarSlots(alignment?: 'left' | 'right'): readonly StatusBarSlotContribution[]
  onChange(listener: () => void): Disposer
}

// 6. CapabilityBridge (read-only workspace whitelist & controlled main-process facade)
// Responsibility boundary: renderer wrapper enforces lexical path & returned UTF-8 byte-cap fallback;
// main-process adapter MUST verify fs.realpath root containment (no symlink escape) and stat.size cap before reading.
export interface WorkspaceMarkdownFileEntry {
  relativePath: string
  sizeBytes: number
  mtimeMs: number
}

export interface CapabilityBridge {
  getWorkspaceRoot(): Promise<string | null>
  listWorkspaceMarkdownFiles(): Promise<WorkspaceMarkdownFileEntry[]>
  readWorkspaceFile(relativePath: string): Promise<{ relativePath: string; content: string }>
}

// 7. ReadOnlyDecorationPort (viewport overlay decorations without mutating Muya DOM)
// Lane geometry from text left edge (0px):
//   - inner lane 'git' (BL-060): left -11px (2px resting, 3px hover; 12px hit target)
//   - outer lane 'authorship' (Wave 3 BL-062): left -22px (3px bar, 4px gap, never overlaps -28px fold toggle)
export type DecorationGutterLane = 'git' | 'authorship'

export type DecorationGutterChangeType = 'add' | 'mod' | 'del' | 'human' | 'ai' | 'agent'

export interface GutterDecoration {
  id: string
  kind: 'gutter'
  lane: DecorationGutterLane
  changeType: DecorationGutterChangeType
  startLine: number
  endLine: number
  anchorLine?: number
  label?: string
}

export interface InlineRangeDecoration {
  id: string
  kind: 'inline-range'
  startLine: number
  endLine: number
  startColumn?: number
  endColumn?: number
  severity?: 'info' | 'warning' | 'error'
  message?: string
  source?: string
}

export type ReadOnlyDecoration = GutterDecoration | InlineRangeDecoration

export interface ReadOnlyDecorationProvider {
  id: string
  lane?: DecorationGutterLane
}

export interface ReadOnlyDecorationPort {
  registerProvider(provider: ReadOnlyDecorationProvider): Disposer
  setDecorations(
    providerId: string,
    documentId: string,
    decorations: readonly ReadOnlyDecoration[]
  ): void
  clearDecorations(providerId: string, documentId?: string): void
  getDecorations(documentId: string): readonly ReadOnlyDecoration[]
  hasActiveProviders(): boolean
  onChange(listener: (documentId?: string) => void): Disposer
}

// 8. CodeExecutionOutputsRegistry (Engine 2 live code execution read-only memory registry)
export interface CodeExecutionOutputEntry {
  stdout: string
  stderr: string
  exitCode: number | null
  updatedAt: number
}

export interface CodeExecutionOutputsRegistry {
  getOutput(tabId: string, blockId: string): CodeExecutionOutputEntry | null
}
