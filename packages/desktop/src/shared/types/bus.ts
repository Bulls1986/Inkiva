import type { ExportType } from './files'
import type { BrokenMarkdownLinkFinding } from './documentIntelligence'

import type { ImageExportEstimate } from './imageExport'
import type { DocumentExportFormat } from './documentExport'
import type { RichTextCopyPlatform } from './publishCopy'
import type { TextTransformKind } from './snippets'
import type { ContextualHintId, SandboxStageId } from './onboardingDiscovery'

export type ExportDialogType = 'print' | ExportType

/**
 * A dialog request carries the export kind plus the repeat-export hint: Export
 * Again restores the previous settings and last confirmed target, but still
 * requires a freshly generated preview before anything is written.
 */
export interface ExportDialogRequest {
  type: ExportDialogType
  reuseLastPath?: boolean
  /**
   * P5: the page-number setting of the export that was just saved. Only Export
   * Again carries it; a menu-launched export starts with page numbers off.
   */
  pageNumbers?: boolean
}
export type SidebarCreateType = 'file' | 'directory'
export type SidebarClipboardType = 'copy' | 'cut'
export type LayoutEntry = 'showSideBar' | 'showTabBar' | 'showStatusBar' | 'splitEditor' | 'pinOutlineRight'
export type ViewEntry = 'sourceCode' | 'typewriter' | 'focus'
export type EditorEditAction =
  | 'undo'
  | 'redo'
  | 'copyAsPlainText'
  | 'copyAsRich'
  | 'copyAsHtml'
  | 'copyAsMarkdown'
  | 'pasteAsPlainText'
  | 'selectAll'
  | 'duplicate'
  | 'createParagraph'
  | 'deleteParagraph'
  | 'find'
  | 'findNext'
  | 'findPrev'
  | 'replace'
  | 'findInFolder'
  | 'renumberFootnotes'
  | 'formatCjkMarkdown'

export type ParagraphAction =
  | 'heading 1'
  | 'heading 2'
  | 'heading 3'
  | 'heading 4'
  | 'heading 5'
  | 'heading 6'
  | 'upgrade heading'
  | 'degrade heading'
  | 'table'
  | 'pre'
  | 'blockquote'
  | 'alert-note'
  | 'alert-tip'
  | 'alert-important'
  | 'alert-warning'
  | 'alert-caution'
  | 'callout-tip'
  | 'mathblock'
  | 'html'
  | 'ol-bullet'
  | 'ol-order'
  | 'ul-bullet'
  | 'ul-task'
  | 'loose-list-item'
  | 'paragraph'
  | 'reset-to-paragraph'
  | 'hr'
  | 'page-break'
  | 'front-matter'

export type FormatAction =
  | 'strong'
  | 'em'
  | 'u'
  | 'mark'
  | 'sup'
  | 'sub'
  | 'inline_code'
  | 'inline_math'
  | 'del'
  | 'link'
  | 'image'
  | 'clear'

export interface RendererCommandLike {
  id: string
}

export interface FileChangePayload {
  id?: string | null
  markdown: string
  cursor?: unknown
  muyaIndexCursor?: unknown
  renderCursor?: boolean
  history?: unknown
  scrollTop?: number
  /** Semantic viewport restore marker. Only tab/session activation should set this. */
  viewportAnchorSlug?: string | null
  blocks?: unknown
  contentAlreadyLoaded?: boolean
  externalReload?: boolean
  isReload?: boolean
  isBatchReplace?: boolean
  batchReplaceMode?: 'dirty-draft' | 'sync-saved'
  sourceEdited?: boolean
}

export interface ImageActionPayload {
  id: string
  result: string
  alt?: string
}

export interface ProjectTreeChangedPayload {
  type: string
  change?: unknown
}

export interface SearchOptions {
  selectHighlight?: boolean
  isCaseSensitive?: boolean
  isWholeWord?: boolean
  isRegexp?: boolean
}

export interface SearchValuePayload {
  value: string
  opt?: SearchOptions
}

export interface ReplaceValuePayload {
  value: string
  opt?: SearchOptions & {
    isSingle?: boolean
  }
}

export interface ReplaceMisspellingPayload {
  word: string
  replacement: string
}

export interface EditorCommandReadinessRequest {
  resolve: (ready: boolean) => void
}

export interface SourceModeExitReadinessRequest {
  documentId: string
  resolve: (safe: boolean) => void
}

export type BusEvents = {
  aboutDialog: undefined
  'cmd::execute': string
  'cmd::register-command': RendererCommandLike
  'cmd::sort-commands': undefined
  copyAsHtml: 'copyAsHtml'
  copyAsMarkdown: 'copyAsMarkdown'
  copyAsPlainText: 'copyAsPlainText'
  copyAsRich: 'copyAsRich'
  'editor:transform-text': TextTransformKind
  'editor:transform-text-feedback': { label: string } | null
  'editor:shift-headings': { direction: 'promote' | 'demote'; scope?: 'selection-or-document' | 'document' }
  createParagraph: 'createParagraph'
  deleteParagraph: 'deleteParagraph'
  duplicate: 'duplicate'
  'EDITOR_TABS::change-max-width': number
  'editor-blur': undefined
  'editor-focus': undefined
  'editor-command-readiness': EditorCommandReadinessRequest
  'document-intelligence-repair-link': {
    finding: BrokenMarkdownLinkFinding
    resolve: (started: boolean) => void
  }
  'batch-replace-rebaseline-tab': { id: string; markdown: string }
  export: object
  'export-document': DocumentExportFormat
  'export-again': undefined
  'pdf-export-saved': { fileId?: string; options: Record<string, unknown> }
  'quick-export-pdf': undefined
  'locate-export-image-in-editor': {
    index: number
    alt?: string
    displayName?: string
  }
  'file-changed': FileChangePayload
  'file-loaded': FileChangePayload
  find: 'find'
  'find-action': string
  findInFolder: 'findInFolder'
  findNext: 'findNext'
  findPrev: 'findPrev'
  'flush-active-editor': undefined
  'flush-active-editor-for-save': undefined
  'flush-active-editor-for-tab-switch': undefined
  format: FormatAction
  'image-action': ImageActionPayload
  importDialog: boolean
  'image-uploaded': string
  'insert-image': string
  insertParagraph: string
  'invalidate-image-cache': undefined
  'navigate-document-fragment': { pathname: string; documentId: string; fragment: string }
  'navigate-document-line': {
    pathname: string
    documentId: string
    line: number
    column?: number
  }
  'language-changed': string
  'mt::editor-ask-file-save': undefined
  'mt::editor-ask-file-save-as': undefined
  'mt::editor-close-tab': null
  'mt::editor-reopen-closed-tab': undefined
  'mt::editor-edit-action': EditorEditAction
  'mt::editor-move-file': null
  'mt::editor-rename-file': null
  'mt::new-untitled-tab': { selected: boolean; markdown: string }
  'mt::set-file-encoding': string
  'mt::set-final-newline': number
  'mt::set-line-ending': string
  'mt::tabs-cycle-left': undefined
  'mt::tabs-cycle-right': undefined
  'mt::window-zoom': number
  'open-command-spellchecker-switch-language': undefined
  'open-local-history': undefined
  'open-orphan-images': undefined
  'open-batch-export': undefined
  'open-book-export': { dirPath?: string } | undefined
  'open-preflight': undefined
  'open-typst-export': undefined
  'open-publish-copy': { openDraftConfirm?: boolean } | undefined
  'copy-as-platform-rich': RichTextCopyPlatform
  'preflight-apply-markdown': { documentId: string; markdown: string }
  'open-web-clipper': undefined
  paragraph: ParagraphAction
  pasteAsPlainText: 'pasteAsPlainText'
  'print-service-clearup': undefined
  'project-tree-changed': ProjectTreeChangedPayload
  'project-path-renamed': { src: string; dest: string; pathKind: 'file' | 'directory' }
  redo: 'redo'
  renumberFootnotes: 'renumberFootnotes'
  formatCjkMarkdown: 'formatCjkMarkdown'
  rename: undefined
  replace: 'replace'
  'replace-misspelling': ReplaceMisspellingPayload
  replaceValue: ReplaceValuePayload
  'screenshot-captured': string
  'scroll-to-anchor-element': HTMLElement
  'scroll-to-header': string | undefined
  'search-blur': undefined
  searchValue: SearchValuePayload
  selectAll: 'selectAll'
  'show-command-palette': RendererCommandLike | null | undefined
  'source-mode-exit-readiness': SourceModeExitReadinessRequest
  showExportDialog: ExportDialogType | ExportDialogRequest
  'long-png-estimate-request': {
    options: {
      widthPreset: 860 | 430
      paddingPx: 24 | 40
      themeMode: 'light' | 'dark' | 'paper'
      dpr?: number
    }
    callback: (estimate: ImageExportEstimate | null) => void
  }
  'SIDEBAR::copy-cut': SidebarClipboardType
  'SIDEBAR::new': SidebarCreateType
  'SIDEBAR::paste': undefined
  'SIDEBAR::remove': undefined
  'SIDEBAR::rename': undefined
  'SIDEBAR::show-in-folder': undefined
  'SIDEBAR::toggle-favorite': undefined
  'SIDEBAR::toggle-hidden-files': undefined
  'SIDEBAR::compare-with-file': undefined
  'SIDEBAR::book-export': undefined
  'SIDEBAR::show-new-input': undefined
  'SIDEBAR::show-rename-input': undefined
  'switch-spellchecker-language': string | undefined
  'TABS::close-all': undefined
  'TABS::close-others': string
  'TABS::close-right': string
  'TABS::close-saved': undefined
  'TABS::close-this': string
  'TABS::compare-with-file': string
  'TABS::compare-with-head': string
  'TABS::copy-path': string
  'TABS::rename': string
  'TABS::reopen-closed': undefined
  'TABS::drag-state': { draggingId: string | null }
  'TABS::show-in-folder': string
  'TABS::toggle-pin': string
  undo: 'undo'
  'file:reload-from-disk': undefined
  'view:toggle-read-only': undefined
  'view:toggle-layout-entry': LayoutEntry
  // BL-059: edge-drag writing column width commands (command palette / shortcuts).
  'editor-width:step': { direction?: number }
  'editor-width:toggle-full': undefined
  'view:request-source-code-toggle': undefined
  'view:toggle-section-fold': undefined
  'view:fold-all': undefined
  'view:unfold-all': undefined
  'view:navigate-back': undefined
  'view:navigate-forward': undefined
  'view:set-heading-collapsed': { slug: string; collapsed: boolean }
  'toc:reorder-section': {
    sourceBlockIndex: number
    targetBlockIndex: number
    position: 'before' | 'after'
  }
  'view:slideshow-start': { fromCursor?: boolean } | undefined
  'view:slideshow-stop': undefined
  'view:toggle-view-entry': ViewEntry
  'file:new-from-template': undefined
  'encryption:open-modal': { mode: 'encrypt' | 'change' | 'decrypt' | 'unlock'; tabId?: string }
  'encryption:lock-now': string | undefined
  'plugin-write:cancelled': {
    readonly docPath: string
    readonly reason: 'context_switched' | 'user_edit_conflict' | 'timeout_or_aborted'
    readonly detail:
      | 'tab_switched'
      | 'tab_closed'
      | 'host_mismatch'
      | 'consumer_disposed'
      | 'document_locked'
      | 'cas_doc_mismatch'
      | 'cas_anchor_mismatch'
      | 'active_typing_window'
      | 'doc_version_drift'
      | 'idle_gc'
      | 'ipc_timeout'
      | 'user_abort'
      | 'stream_abort'
    readonly requestId?: string
    readonly streamId?: string
    readonly rawReason?: string
    readonly timestamp: number
    readonly retryable: false
  }
  'edit:add-frontmatter': undefined
  'split-wysiwyg-scroll': {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
    topLine?: number
    lineFrac?: number
  }
  'split-sync-scroll-wysiwyg': {
    ratio: number
    topLine?: number
    lineFrac?: number
  }
  'split-sync-to-wysiwyg': { id: string; markdown: string }
  'git:revert-hunk-markdown': { documentId: string; markdown: string }
  'word-goal:open': undefined
  'outline-studio:toggle-corkboard': undefined
  'outline-studio:toggle-intelligence': undefined
  'outline-studio:toggle-multi-read': undefined
  'outline-studio:open-delivery-hub': undefined
  'live-links:toggle-panel': undefined
  'live-links:toggle-prompt-runner': undefined
  'live-links:open-whiteboard': undefined
  'viewMorph:focus-filter': undefined
  'viewMorph:open-switcher': undefined
  'context-bundle:open-with-paths': { paths: string[] }
  'preflight-close-drawer': undefined
  'review-annotations:close-panel': undefined
  'inline-review:toggle': undefined
  'open-style-linter': undefined
  'style-linter-close-drawer': undefined
  'onboarding:start-sandbox': { stageId?: SandboxStageId } | undefined
  'onboarding:open-cheatsheet': undefined
  'onboarding:open-whats-new': undefined
  'onboarding:trigger-hint': ContextualHintId
}
