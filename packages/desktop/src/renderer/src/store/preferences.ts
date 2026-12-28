import { defineStore } from 'pinia'
import bus from '../bus'
import { setLanguage } from '../i18n'
import {
  DEFAULT_AUTO_REPLACE_PRESETS,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  normalizeCustomSnippets
} from '@shared/snippets/snippetEngine'
import type { BusEvents } from '@shared/types/bus'
import type { AutoReplacePresetId, AutoReplaceRule, CustomSnippet } from '@shared/types/snippets'
import type { PreferenceMutationResult } from '@shared/types/ipc'

let unbindUserPreference: (() => void) | null = null
let unbindShowCommandPalette: (() => void) | null = null
let unbindToggleViewModeEntry: (() => void) | null = null
let toggleViewEntryHandler: ((entryName: BusEvents['view:toggle-view-entry']) => void) | null = null

// Finite-value unions where the runtime currently constrains the field.
// We keep these as plain strings everywhere else to avoid forcing prematurely
// narrow casts on consumers that read raw values from disk.
export type EndOfLine = 'default' | 'lf' | 'crlf'
export type TitleBarStyle = 'custom' | 'native'
export type StartUpAction = 'restoreAll' | 'openLastFolder' | 'folder' | 'blank'
export type TextDirection = 'ltr' | 'rtl'
export type BulletListMarker = '*' | '+' | '-'
export type OrderListDelimiter = '.' | ')'
export type PreferHeadingStyle = 'atx' | 'setext'
export type FrontmatterType = '-' | ';' | '{' | '+'
export type SequenceTheme = 'hand' | 'simple'
export type ImageInsertAction = 'folder' | 'path' | 'upload'
export type ImageRelativeDirectoryBase = 'file' | 'root'
export type ImageNamingPreset = 'timestamp' | 'filename-timestamp' | 'prompt'
export type FileSortBy = 'created' | 'modified' | 'title'
export type FileSortOrder = 'asc' | 'desc'
export type ShortcutStyle = 'marktext' | 'typora'

// NOTE (BL-059): a former `normalizeEditorLineWidth` here rewrote the legacy
// default `'780px'` into `'80%'` on every write/read path. With whole-`px`
// widths now first-class (edge-drag width control), that silent rewrite is a
// persistence trap: any legal `px` value must round-trip verbatim. Do not
// reintroduce value-rewriting normalization for `editorLineWidth`.

export interface PreferencesState {
  // ----- General -----
  autoSave: boolean
  autoSaveDelay: number
  autoReloadOnExternalChange: boolean
  openFilesReadOnlyByDefault: boolean
  hotExitEnabled: boolean
  hotExitScratchDirectory: string
  blockRemoteImages: boolean
  titleBarStyle: TitleBarStyle | string
  openFilesInNewWindow: boolean
  sidebarOpenMode: 'newTab' | 'replaceCurrent'
  externalOpenMode: 'currentWindowTab' | 'newWindow'
  newTabPosition: 'rightOfCurrent' | 'end'
  openFolderInNewWindow: boolean
  zoom: number
  hideScrollbar: boolean
  wordWrapInToc: boolean
  fileSortBy: FileSortBy | string
  fileSortOrder: FileSortOrder | string
  startUpAction: StartUpAction | string
  restoreLayoutState: boolean
  defaultDirectoryToOpen: string
  lastOpenedFolder: string
  treePathExcludePatterns: string[]
  treeShowHiddenFiles: boolean
  preferencesHydrated: boolean
  language: string
  shortcutStyle: ShortcutStyle | string

  // ----- Editor / typography -----
  editorFontFamily: string
  fontSize: number
  lineHeight: number
  paragraphSpacing: number
  codeFontSize: number
  codeFontFamily: string
  codeBlockLineNumbers: boolean
  trimUnnecessaryCodeBlockEmptyLines: boolean
  wrapCodeBlocks: boolean
  editorLineWidth: string
  editorBottomOverscroll: boolean
  editorAutoNumberingHeadings: boolean
  customSnippets: CustomSnippet[]

  // ----- Markdown editing -----
  autoPairBracket: boolean
  autoPairMarkdownSyntax: boolean
  autoPairQuote: boolean
  autoReplaceEnabled: boolean
  autoReplaceEnabledPresets: AutoReplacePresetId[]
  customAutoReplaceRules: AutoReplaceRule[]
  endOfLine: EndOfLine | string
  defaultEncoding: string
  autoGuessEncoding: boolean
  autoNormalizeLineEndings: boolean

  trimTrailingNewline: number
  textDirection: TextDirection | string
  hideQuickInsertHint: boolean
  imageInsertAction: ImageInsertAction | string
  imagePreferRelativeDirectory: boolean
  imageRelativeDirectoryBase: ImageRelativeDirectoryBase | string
  imageRelativeDirectoryName: string
  imageNamingPreset: ImageNamingPreset | string
  imageNamingTemplate: string
  imagePromptRenameOnPaste: boolean
  imageStorageGuideCompleted: boolean
  imageWebpCompressionEnabled: boolean
  imageWebpCompressionQuality: number
  imageWebpCompressionMaxWidth: number
  hideLinkPopup: boolean
  autoCheck: boolean

  preferLooseListItem: boolean
  bulletListMarker: BulletListMarker | string
  orderListDelimiter: OrderListDelimiter | string
  preferHeadingStyle: PreferHeadingStyle | string
  tabSize: number
  listIndentation: number
  frontmatterType: FrontmatterType | string
  superSubScript: boolean
  footnote: boolean
  strictDoubleTildeStrikethrough: boolean
  katexMacros: Record<string, string>
  wordCountExcludeFrontmatter: boolean
  isHtmlEnabled: boolean
  isGitlabCompatibilityEnabled: boolean
  sequenceTheme: SequenceTheme | string
  plantumlServer: string

  // ----- Theme -----
  theme: string
  followSystemTheme: boolean
  lightModeTheme: string
  darkModeTheme: string
  customCss: string

  // ----- Spellchecker -----
  spellcheckerEnabled: boolean
  spellcheckerNoUnderline: boolean
  spellcheckerLanguage: string
  spellcheckerLanguages: string[]

  // ----- Plugins -----
  languagetoolPluginEnabled: boolean
  languagetoolEndpoint: string
  languagetoolLanguage: string
  languagetoolIgnoredRules: string[]
  styleLinterPluginEnabled: boolean
  styleLinterIgnoredItems: string[]
  blogPublishPluginEnabled: boolean
  blogPublishPlatform: 'ghost' | 'devto' | 'hashnode' | 'github-gist'
  blogPublishEndpoint: string
  blogPublishHashnodePubId: string
  codeRunPluginEnabled: boolean
  codeRunTimeoutSeconds: number
  codeRunMaxOutputKb: number

  // ----- Onboarding & Progressive Discovery (BL-132) -----
  welcomeScenarioCollapsed: boolean
  contextualHintsState: string
  whatsNewLastSeenVersion: string

  // ----- Side bar / tab bar / status bar visibility (persisted) -----
  sideBarVisibility: boolean
  pinOutlineRight: boolean
  tabBarVisibility: boolean
  statusBarVisibility: boolean
  sourceCodeModeEnabled: boolean
  openedFilesInSidebar: boolean
  showImageCaption: boolean
  fallbackImageCaptionToAlt: boolean
  bibtexPluginEnabled: boolean
  bibtexLibraryPath: string
  bibtexCslPath: string

  // ----- Search -----
  searchExclusions: string[]
  searchMaxFileSize: string
  searchIncludeHidden: boolean
  searchNoIgnore: boolean
  searchFollowSymlinks: boolean

  watcherUsePolling: boolean

  // ----- Edit modes (per-window, not persisted) -----
  typewriter: boolean
  focus: boolean
  sourceCode: boolean

  // ----- User config -----
  imageFolderPath: string
  webImages: unknown[]
  cloudImages: unknown[]
  currentUploader: string
  cliScript: string
  cliCommand: string
  cliArgs: string[]
  picgoAppPath: string
  piclistMode: 'http' | 'cli'
  piclistPort: number
  piclistAppPath: string
}

interface SingleSetPreferencePayload {
  type: keyof PreferencesState | string
  value: unknown
}

interface SetUserDataPayload {
  type: string
  value: unknown
}

interface ModeTogglePayload {
  type: keyof PreferencesState | 'typewriter' | 'focus' | 'sourceCode'
  checked: boolean
}

export const usePreferencesStore = defineStore('preferences', {
  state: (): PreferencesState => ({
    autoSave: true,
    autoSaveDelay: 5000,
    autoReloadOnExternalChange: true,
    openFilesReadOnlyByDefault: false,
    hotExitEnabled: false,
    hotExitScratchDirectory: '',
    blockRemoteImages: false,
    titleBarStyle: 'custom',
    openFilesInNewWindow: false,
    sidebarOpenMode: 'newTab',
    externalOpenMode: 'currentWindowTab',
    newTabPosition: 'end',
    openFolderInNewWindow: false,
    zoom: 1.0,
    hideScrollbar: false,
    wordWrapInToc: false,
    fileSortBy: 'created',
    fileSortOrder: 'asc',
    startUpAction: 'restoreAll',
    restoreLayoutState: true,
    defaultDirectoryToOpen: '',
    lastOpenedFolder: '',
    treePathExcludePatterns: [],
    treeShowHiddenFiles: false,
    preferencesHydrated: false,
    language: 'zh-CN',
    shortcutStyle: 'typora',

    editorFontFamily: 'Georgia',
    fontSize: 18,
    lineHeight: 1.7,
    paragraphSpacing: 0.75,
    codeFontSize: 14,
    codeFontFamily: 'DejaVu Sans Mono',
    codeBlockLineNumbers: false,
    trimUnnecessaryCodeBlockEmptyLines: false,
    wrapCodeBlocks: false,
    editorLineWidth: '80%',
    editorBottomOverscroll: false,
    editorAutoNumberingHeadings: false,
    customSnippets: [],

    autoPairBracket: true,
    autoPairMarkdownSyntax: true,
    autoPairQuote: true,
    autoReplaceEnabled: false,
    autoReplaceEnabledPresets: [...DEFAULT_AUTO_REPLACE_PRESETS],
    customAutoReplaceRules: [],
    endOfLine: 'default',
    defaultEncoding: 'utf8',
    autoGuessEncoding: true,
    autoNormalizeLineEndings: false,

    trimTrailingNewline: 2,
    textDirection: 'ltr',
    hideQuickInsertHint: false,
    imageInsertAction: 'folder',
    imagePreferRelativeDirectory: false,
    imageRelativeDirectoryBase: 'file',
    imageRelativeDirectoryName: 'assets',
    imageNamingPreset: 'timestamp',
    imageNamingTemplate: 'image-$' + '{timestamp}',
    imagePromptRenameOnPaste: false,
    imageStorageGuideCompleted: false,
    imageWebpCompressionEnabled: false,
    imageWebpCompressionQuality: 82,
    imageWebpCompressionMaxWidth: 1920,
    hideLinkPopup: false,
    autoCheck: false,

    preferLooseListItem: true,
    bulletListMarker: '-',
    orderListDelimiter: '.',
    preferHeadingStyle: 'atx',
    tabSize: 4,
    listIndentation: 1,
    frontmatterType: '-',
    superSubScript: false,
    footnote: true,
    strictDoubleTildeStrikethrough: false,
    katexMacros: {},
    wordCountExcludeFrontmatter: true,
    isHtmlEnabled: true,
    isGitlabCompatibilityEnabled: false,
    sequenceTheme: 'hand',
    plantumlServer: 'https://www.plantuml.com/plantuml',

    theme: 'light',
    followSystemTheme: false,
    lightModeTheme: 'light',
    darkModeTheme: 'dark',
    customCss: '',

    spellcheckerEnabled: false,
    spellcheckerNoUnderline: false,
    spellcheckerLanguage: 'en-US',
    spellcheckerLanguages: ['en-US'],

    languagetoolPluginEnabled: false,
    languagetoolEndpoint: 'http://127.0.0.1:8081/v2/check',
    languagetoolLanguage: 'auto',
    languagetoolIgnoredRules: [],
    styleLinterPluginEnabled: false,
    styleLinterIgnoredItems: [],
    blogPublishPluginEnabled: false,
    blogPublishPlatform: 'devto',
    blogPublishEndpoint: 'https://dev.to/api/articles',
    blogPublishHashnodePubId: '',
    codeRunPluginEnabled: false,
    codeRunTimeoutSeconds: 15,
    codeRunMaxOutputKb: 64,

    welcomeScenarioCollapsed: false,
    contextualHintsState: '',
    whatsNewLastSeenVersion: '',

    // Default values that are overwritten with the entries below.
    sideBarVisibility: true,
    pinOutlineRight: false,
    tabBarVisibility: true,
    statusBarVisibility: true,
    sourceCodeModeEnabled: false,
    openedFilesInSidebar: true,
    showImageCaption: true,
    fallbackImageCaptionToAlt: false,
    bibtexPluginEnabled: false,
    bibtexLibraryPath: '',
    bibtexCslPath: '',

    searchExclusions: [],
    searchMaxFileSize: '',
    searchIncludeHidden: false,
    searchNoIgnore: false,
    searchFollowSymlinks: true,

    watcherUsePolling: false,

    // --------------------------------------------------------------------------

    // Edit modes of the current window (not part of persistent settings)
    typewriter: false, // typewriter mode
    focus: false,
    sourceCode: false, // source code mode

    // user configration
    imageFolderPath: '',
    webImages: [],
    cloudImages: [],
    currentUploader: 'picgoApp',
    cliScript: '',
    cliCommand: '',
    cliArgs: [],
    picgoAppPath: '',
    piclistMode: 'http',
    piclistPort: 36677,
    piclistAppPath: ''
  }),

  getters: {
    getAll: (state): PreferencesState => state
  },

  actions: {
    SET_USER_PREFERENCE(preference: Partial<PreferencesState> | Record<string, unknown>): void {
      const oldLanguage = this.language

      Object.keys(preference).forEach((key) => {
        const incoming = (preference as Record<string, unknown>)[key]
        if (
          typeof incoming !== 'undefined' &&
          typeof (this as unknown as Record<string, unknown>)[key] !== 'undefined'
        ) {
          ;(this as unknown as Record<string, unknown>)[key] = incoming
        }
      })

      if (
        !Array.isArray((preference as { spellcheckerLanguages?: unknown }).spellcheckerLanguages) &&
        typeof (preference as { spellcheckerLanguage?: unknown }).spellcheckerLanguage === 'string' &&
        (preference as { spellcheckerLanguage: string }).spellcheckerLanguage.trim().length > 0
      ) {
        this.spellcheckerLanguages = [(preference as { spellcheckerLanguage: string }).spellcheckerLanguage]
      }

      // Update i18n language if language preference changed
      const lang = (preference as { language?: string }).language
      if (lang && lang !== oldLanguage) {
        setLanguage(lang)
      }
      // Only mark preferences hydrated when a payload carrying treeShowHiddenFiles arrives,
      // because mt::user-preference is also used by userData responses/broadcasts that omit it.
      if (typeof (preference as { treeShowHiddenFiles?: unknown }).treeShowHiddenFiles === 'boolean') {
        this.preferencesHydrated = true
      }
    },

    SET_MODE({ type, checked }: ModeTogglePayload): void {
      ;(this as unknown as Record<string, unknown>)[type as string] = checked
    },

    TOGGLE_VIEW_MODE(entryName: keyof PreferencesState | string): void {
      const target = this as unknown as Record<string, unknown>
      target[entryName as string] = !target[entryName as string]
    },

    ASK_FOR_USER_PREFERENCE(): void {
      window.electron.ipcRenderer.send('mt::ask-for-user-preference')
      window.electron.ipcRenderer.send('mt::ask-for-user-data')

      unbindUserPreference?.()
      unbindUserPreference =
        window.electron.ipcRenderer.on('mt::user-preference', (_e, preferences) => {
          this.SET_USER_PREFERENCE(preferences as Partial<PreferencesState>)
        }) ?? null
    },

    async SET_SINGLE_PREFERENCE({
      type,
      value
    }: SingleSetPreferencePayload): Promise<PreferenceMutationResult> {
      const target = this as unknown as Record<string, unknown>
      const previousValue = target[type as string]
      const previousLanguage = this.language

      const nextValue =
        type === 'customSnippets'
          ? normalizeCustomSnippets(value)
          : type === 'autoReplaceEnabledPresets'
            ? normalizeAutoReplacePresets(value)
            : type === 'customAutoReplaceRules'
              ? normalizeAutoReplaceRules(value)
              : value
      target[type as string] = nextValue
      if (type === 'language' && typeof nextValue === 'string') {
        setLanguage(nextValue)
      }

      try {
        const result = await window.electron.ipcRenderer.invoke('mt::preferences::set', {
          [type as string]: nextValue
        })
        if (!result.ok) {
          target[type as string] = previousValue
          if (type === 'language') {
            setLanguage(previousLanguage)
          }
        } else {
          this.SET_USER_PREFERENCE(result.applied as Partial<PreferencesState>)
        }
        return result
      } catch (error) {
        target[type as string] = previousValue
        if (type === 'language') {
          setLanguage(previousLanguage)
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Preference could not be saved'
        }
      }
    },

    SET_USER_DATA({ type, value }: SetUserDataPayload): void {
      const target = this as unknown as Record<string, unknown>
      if (typeof target[type] !== 'undefined') {
        target[type] = value
      }
      window.electron.ipcRenderer.send('mt::set-user-data', { [type]: value })
    },

    SET_IMAGE_FOLDER_PATH(value?: string): void {
      window.electron.ipcRenderer.send('mt::ask-for-modify-image-folder-path', value)
    },

    SELECT_DEFAULT_DIRECTORY_TO_OPEN(): void {
      window.electron.ipcRenderer.send('mt::select-default-directory-to-open')
    },

    LISTEN_FOR_VIEW(): void {
      unbindShowCommandPalette?.()
      unbindShowCommandPalette =
        window.electron.ipcRenderer.on('mt::show-command-palette', () => {
          bus.emit('show-command-palette')
        }) ?? null
      unbindToggleViewModeEntry?.()
      unbindToggleViewModeEntry =
        window.electron.ipcRenderer.on('mt::toggle-view-mode-entry', (_event, entryName) => {
          if (entryName === 'sourceCode') {
            bus.emit('view:request-source-code-toggle')
            return
          }
          this.TOGGLE_VIEW_MODE(entryName)
          const target = this as unknown as Record<string, unknown>
          this.DISPATCH_EDITOR_VIEW_STATE({ [entryName]: target[entryName] })
        }) ?? null
    },

    // Toggle a view option and notify main process to toggle menu item.
    LISTEN_TOGGLE_VIEW(): void {
      if (toggleViewEntryHandler) {
        bus.off('view:toggle-view-entry', toggleViewEntryHandler)
      }
      toggleViewEntryHandler = (entryName) => {
        const name = entryName as string
        if (name === 'sourceCode') {
          bus.emit('view:request-source-code-toggle')
          return
        }
        this.TOGGLE_VIEW_MODE(name)
        const target = this as unknown as Record<string, unknown>
        this.DISPATCH_EDITOR_VIEW_STATE({ [name]: target[name] })
      }
      bus.on('view:toggle-view-entry', toggleViewEntryHandler)
    },

    DISPATCH_EDITOR_VIEW_STATE(viewState: Record<string, unknown>): void {
      const { windowId } = window.inkiva?.env ?? { windowId: -1 }
      window.electron.ipcRenderer.send('mt::view-layout-changed', windowId, viewState)
    }
  }
})
