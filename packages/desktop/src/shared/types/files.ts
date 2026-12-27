import type { RecoveredCopy } from '../recoveredCopy'

// Core file/tab/document shapes shared between main and renderer.
//
// Concrete fields are populated as call-sites convert to TS in subsequent
// commits. Until then, these are intentionally open structures — better an
// imperfect surface than a placeholder that's wrong.

export type LineEnding = 'lf' | 'crlf'

/**
 * BL-058: structured save-failure codes passed through to the renderer so UI
 * layers can react to specific write failures (read-only targets, full disks,
 * locked files) without parsing raw error messages.
 */
export type SaveFailureCode =
  | 'EACCES'
  | 'EPERM'
  | 'EROFS'
  | 'EBUSY'
  | 'ENOSPC'
  | 'CONFLICT_OTHER_WINDOW'
  | 'CONFLICT_EXTERNAL'
  | 'RECOVERED_COPY_TARGET'
  | 'UNKNOWN'

export interface SaveFailureDetail {
  code: SaveFailureCode
  /** Sanitized, path-free summary; never raw error text or stack details. */
  summary: string
}

export interface SerializedStat {
  size: number
  mtimeMs: number
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink?: boolean
}

export interface MarkdownDocument {
  markdown: string
  filename: string
  pathname: string | null
  encoding?: string
  lineEnding?: LineEnding
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  isMixedLineEndings?: boolean
  /** BL-058: OS-level read-only state probed at load time (optional for legacy payloads). */
  isFileReadOnly?: boolean
  readOnlySource?: 'none' | 'os-readonly'
  readOnlyReason?: 'fs-readonly' | 'dir-readonly'
  /** BL-075: Single-document local encryption state. */
  isEncrypted?: boolean
  isLocked?: boolean
  /** Main-process SHA-256 hex digest of raw disk bytes observed at load time. */
  diskDigest?: string
}

export interface FileHistory {
  stack: HistoryStackEntry[]
  index: number
  // Tracked by Muya to know which history frame represents the last edit
  // and the initial document. -1 when undefined.
  lastEditIndex?: number
  lastInitIndex?: number
}

// Individual frames pushed by Muya's history. Shape is opaque to the
// renderer store; we only key off the id for the saved-snapshot check.
export interface HistoryStackEntry {
  id: number | string
  [key: string]: unknown
}

export interface FileEncoding {
  encoding: string
  isBom: boolean
}

export interface FileWordCount {
  paragraph: number
  word: number
  character: number
  all: number
}

export interface FileSearchMatches {
  index: number
  matches: unknown[]
  value: string
}

/**
 * Per-tab editor state — the canonical document state shape shared between
 * the renderer Pinia store, the buffered-state persistence layer, and
 * cross-process IPC payloads. Mirrors `defaultFileState` in
 * `src/renderer/src/store/help.ts`.
 */
export interface IFileState {
  id: string
  filename: string
  // Falsy (`''`) for untitled buffers; pre-migration this was sometimes
  // missing entirely. Always a string at runtime now.
  pathname: string
  markdown: string
  isSaved: boolean
  encoding: FileEncoding
  lineEnding: LineEnding | string
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
  history: FileHistory
  cursor: unknown
  wordCount: FileWordCount
  searchMatches: FileSearchMatches
  scrollTop: number
  muyaIndexCursor: unknown
  // US05: document-specific presentation state. `sourceCodeMode` is optional
  // for legacy recovery payloads; missing means use the configured new-tab default.
  sourceCodeMode?: boolean
  isReadOnly?: boolean
  readOnlySource?: 'none' | 'user' | 'os-readonly'
  readOnlyReason?: 'fs-readonly' | 'dir-readonly'
  viewportAnchorSlug?: string | null
  scrollRatio?: number
  tocCollapsedKeys?: string[]
  notifications: FileNotification[]
  lastSavedHistoryId?: number
  // Muya block tree; only populated for the actively edited tab.
  blocks?: unknown
  isMixedLineEndings?: boolean
  recoverySourcePath?: string
  recoveredCopy?: RecoveredCopy
  /** BL-075: Single-document local encryption state (never stored with plaintext). */
  isEncrypted?: boolean
  isLocked?: boolean
}

/**
 * Per-tab notification banner. Pushed via the editor store's
 * `pushTabNotification` action; consumed by `notifications.vue`.
 */
export interface FileNotificationAction {
  id: string
  label: string
  primary?: boolean
  style?: 'primary' | 'default' | 'danger'
  onClick: () => void | Promise<void>
}

export interface FileNotification {
  msg: string
  showConfirm: boolean
  style: string
  exclusiveType: string
  action: (status?: unknown) => void
  actions?: FileNotificationAction[]
}

export type ITab = IFileState

export interface FileChangeDetail {
  pathname: string
  type?: string
  [key: string]: unknown
}

export interface TabOptions {
  selected?: boolean
  /** Transient navigation intent; not document content or persisted tab state. */
  line?: number
  column?: number
  navigationFragment?: string
  navigationSourceId?: string
  navigationSourceRevision?: number
  navigationSourceInteractionRevision?: number
  [key: string]: unknown
}

export interface SaveOptions {
  // Encoding is the `FileEncoding` object at runtime (`{ encoding, isBom }`).
  // String form is accepted for legacy callers that haven't been updated.
  encoding?: FileEncoding | string
  lineEnding?: LineEnding | string
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  recoveredCopy?: RecoveredCopy
}

export interface WriteScopeMeta {
  windowGeneration?: number
  tabInstanceId?: string
  requestId?: string
  opSeq?: number
  basePathOpSeq?: number
  /** Monotonic main-process file commit version observed when this tab loaded/reloaded/saved. */
  baseFileVersion?: number
}

/**
 * Per-tab payload sent with `mt::close-window-confirm` / `mt::save-tabs` /
 * `mt::save-and-close-tabs` when the renderer asks main to surface a
 * "save unsaved changes?" dialog. Mirrors the runtime shape consumed by
 * `showUnsavedFilesMessage` in `src/main/menu/actions/file.ts`.
 */
export interface UnsavedFile {
  id: string
  filename: string
  pathname?: string
  markdown: string
  options: SaveOptions
  defaultPath?: string
  /** Dirty revision used to suppress a stale duplicate save. */
  revision?: number
  /** Main-issued generation + tab instance + request binding. */
  writeMeta?: WriteScopeMeta
}

export interface BootstrapEditorConfig {
  isNewWindow?: boolean
  addBlankTab?: boolean
  /**
   * Raw markdown contents used to seed new untitled tabs. Main fills this
   * from `_markdownToOpen` (e.g. stdin-piped launches and
   * `mt::new-tab-with-content`); empty when no seed content was supplied.
   */
  markdownList: string[]
  lineEnding: LineEnding
  restoreLayoutState: boolean
  sideBarVisibility: boolean
  pinOutlineRight?: boolean
  tabBarVisibility: boolean
  statusBarVisibility?: boolean
  sourceCodeModeEnabled: boolean
  hotExitEnabled?: boolean
  preferences?: unknown
  userKeybindings?: unknown
  recentlyUsedFiles?: string[]
  windowId?: number
  /** Authoritative write-scope generation issued by the main process on window create/reload. */
  writeGeneration?: number
  /** Opaque per-generation prefix used by this window to mint unique tab instance IDs. */
  writeWindowInstanceId?: string
  [key: string]: unknown
}

export interface PageOptions {
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  printBackground?: boolean
  [key: string]: unknown
}

export type ExportType = 'pdf' | 'html' | 'styledHtml' | 'png' | 'jpeg' | 'longPng'
