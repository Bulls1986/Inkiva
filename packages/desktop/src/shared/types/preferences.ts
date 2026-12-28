import type { AutoReplacePresetId, AutoReplaceRule, CustomSnippet } from './snippets'

// User preferences shape. The canonical schema lives in
// src/main/preferences/schema.json + src/main/preferences/index.js — this
// interface is the renderer-facing mirror that lets the preferences store
// (Commit 7) and the preferences pane (Commit 8) consume typed values.
//
// Kept intentionally open with `[key: string]: unknown` until the schema
// is mechanically derived from schema.json in a follow-up.

export interface IUserPreferences {
  autoSave?: boolean
  autoSaveDelay?: number
  autoReloadOnExternalChange?: boolean
  openFilesReadOnlyByDefault?: boolean
  hotExitEnabled?: boolean
  hotExitScratchDirectory?: string
  blockRemoteImages?: boolean
  editorBottomOverscroll?: boolean
  editorAutoNumberingHeadings?: boolean
  customSnippets?: CustomSnippet[]
  titleBarStyle?: 'custom' | 'native'
  openFilesInNewWindow?: boolean
  sidebarOpenMode?: 'newTab' | 'replaceCurrent'
  externalOpenMode?: 'currentWindowTab' | 'newWindow'
  newTabPosition?: 'rightOfCurrent' | 'end'
  openFolderInNewWindow?: boolean
  hideScrollbar?: boolean
  sidebarColumn?: number
  fileSortBy?: string
  fileSortOrder?: string
  startUpAction?: string
  defaultDirectoryToOpen?: string
  language?: string
  shortcutStyle?: ShortcutStyle
  editorFontFamily?: string
  fontSize?: number
  lineHeight?: number
  paragraphSpacing?: number
  codeFontSize?: number
  codeFontFamily?: string
  hideQuickInsertHint?: boolean
  hideLinkPopup?: boolean
  autoPairBracket?: boolean
  autoPairMarkdownSyntax?: boolean
  autoPairQuote?: boolean
  autoReplaceEnabled?: boolean
  autoReplaceEnabledPresets?: AutoReplacePresetId[]
  customAutoReplaceRules?: AutoReplaceRule[]
  endOfLine?: 'default' | 'lf' | 'crlf'
  defaultEncoding?: string
  autoGuessEncoding?: boolean
  trimTrailingNewline?: number
  textDirection?: 'ltr' | 'rtl' | 'auto'
  preferLooseListItem?: boolean
  bulletListMarker?: '-' | '*' | '+'
  orderListDelimiter?: '.' | ')'
  preferHeadingStyle?: 'atx' | 'setext'
  tabSize?: number
  listIndentation?: number | string
  frontmatterType?: '-' | ';' | '+' | '{'
  superSubScript?: boolean
  footnote?: boolean
  strictDoubleTildeStrikethrough?: boolean
  katexMacros?: Record<string, string>
  wordCountExcludeFrontmatter?: boolean
  isHtmlEnabled?: boolean
  isGitlabCompatibilityEnabled?: boolean
  theme?: string
  spellcheckerEnabled?: boolean
  spellcheckerNoUnderline?: boolean
  spellcheckerLanguage?: string
  spellcheckerLanguages?: string[]
  pinOutlineRight?: boolean
  imageInsertAction?: 'upload' | 'folder' | 'path'
  imagePreferRelativePath?: boolean
  imageFolderPath?: string
  screenshotFolderPath?: string
  imageNamingPreset?: 'timestamp' | 'filename-timestamp' | 'prompt'
  imageNamingTemplate?: string
  imagePromptRenameOnPaste?: boolean
  imageStorageGuideCompleted?: boolean
  imageWebpCompressionEnabled?: boolean
  imageWebpCompressionQuality?: number
  imageWebpCompressionMaxWidth?: number
  imageBed?: { selected?: string; [key: string]: unknown }
  imageBedAlias?: { [key: string]: unknown }
  watcher?: { usePolling?: boolean; [key: string]: unknown }
  searchExclusions?: string[]
  searchMaxFileSize?: string
  searchIncludeHidden?: boolean
  searchNoIgnore?: boolean
  searchFollowSymlinks?: boolean
  followSystemTheme?: boolean
  lightModeTheme?: string
  darkModeTheme?: string
  lastOpenedFolder?: string
  autoNormalizeLineEndings?: boolean
  watcherUsePolling?: boolean
  treePathExcludePatterns?: string[]
  treeShowHiddenFiles?: boolean
  showImageCaption?: boolean
  fallbackImageCaptionToAlt?: boolean
  bibtexPluginEnabled?: boolean
  bibtexLibraryPath?: string
  bibtexCslPath?: string
  languagetoolPluginEnabled?: boolean
  languagetoolEndpoint?: string
  languagetoolLanguage?: string
  languagetoolIgnoredRules?: string[]
  styleLinterPluginEnabled?: boolean
  styleLinterIgnoredItems?: string[]
  blogPublishPluginEnabled?: boolean
  blogPublishPlatform?: 'ghost' | 'devto' | 'hashnode' | 'github-gist'
  blogPublishEndpoint?: string
  blogPublishHashnodePubId?: string
  codeRunPluginEnabled?: boolean
  codeRunTimeoutSeconds?: number
  codeRunMaxOutputKb?: number
  welcomeScenarioCollapsed?: boolean
  contextualHintsState?: string
  whatsNewLastSeenVersion?: string
  [key: string]: unknown
}

export type ShortcutStyle = 'marktext' | 'typora'

export interface LayoutState {
  rightColumn: 'files' | 'search' | 'toc' | 'document-intelligence'
  showSideBar: boolean
  showTabBar: boolean
  showStatusBar?: boolean
  [key: string]: unknown
}
