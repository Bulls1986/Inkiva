import { t } from '../i18n'
import enLocale from '../../../../static/locales/en.json'

const COMMAND_KEY_MAP: Record<string, string> = {
  // ============================================
  // # Application Level Commands
  // ============================================
  'mt.hide': 'commands.mt.hide',
  'mt.hide-others': 'commands.mt.hideOthers',

  // ============================================
  // # File Operations
  // ============================================
  'file.new-window': 'commands.file.newWindow',
  'file.new-tab': 'commands.file.newTab',
  'file.new-from-template': 'commands.file.newFromTemplate',
  'file.open-file': 'commands.file.openFile',
  'file.open-folder': 'commands.file.openFolder',
  'file.quick-open': 'commands.file.quickOpen',
  'file.import-file': 'commands.file.importFile',
  'file.import-textbundle': 'commands.file.importTextBundle',
  'file.clip-web-page': 'commands.file.clipWebPage',

  // File save and export
  'file.save': 'commands.file.save',
  'file.save-as': 'commands.file.saveAs',
  'file.reload-from-disk': 'commands.file.reloadFromDisk',
  'file.compare-with-file': 'diff.compareWithFileCommand',
  'git.compare-with-head': 'git.diff.compareHeadCommand',
  'file.export-file': 'commands.file.exportFile',
  'file.export-file.pdf': 'commands.file.exportFilePdf',
  'file.export-file-pdf': 'commands.file.exportFilePdf',
  'file.export-file-html': 'commands.file.exportFileHtml',
  'file.export-file-long-png': 'commands.file.exportFileLongPng',
  'file.quick-export-pdf': 'commands.file.quickExportPdf',
  'file.export-file-typst-pdf': 'commands.file.exportFileTypstPdf',
  'file.export-file-docx': 'commands.file.exportFileDocx',
  'file.export-file-odt': 'commands.file.exportFileOdt',
  'file.export-file-portable-zip': 'commands.file.exportFilePortableZip',
  'file.export-file-textbundle': 'commands.file.exportFileTextBundle',
  'file.export-file-textpack': 'commands.file.exportFileTextPack',
  'file.export-file-book': 'commands.file.exportFileBook',
  'file.preflight-check': 'commands.file.preflightCheck',
  'view.style-linter': 'commands.view.styleLinter',
  'file.export-file-again': 'commands.file.exportFileAgain',

  // File management
  'file.move-file': 'commands.file.moveFile',
  'file.rename-file': 'commands.file.renameFile',
  'file.local-history': 'commands.file.localHistory',
  'file.clean-unused-images': 'commands.file.cleanUnusedImages',
  'file.encrypt-document': 'commands.file.encryptDocument',
  'file.lock-document': 'commands.file.lockDocument',
  'file.change-document-password': 'commands.file.changeDocumentPassword',
  'file.remove-document-encryption': 'commands.file.removeDocumentEncryption',
  'file.toggle-auto-save': 'commands.file.toggleAutoSave',

  // File settings
  'file.change-encoding': 'commands.file.changeEncoding',
  'file.line-ending': 'commands.file.changeLineEnding',
  'file.change-line-ending': 'commands.file.changeLineEnding',
  'file.line-ending-crlf': 'commands.file.lineEndingCrlf',
  'file.line-ending-lf': 'commands.file.lineEndingLf',
  'file.trailing-newline': 'commands.file.trailingNewline',
  'file.preferences': 'commands.file.preferences',

  // File operations
  'file.print': 'commands.file.print',
  'file.zoom': 'commands.file.zoom',

  // File close
  'file.close': 'commands.file.closeTab',
  'file.close-tab': 'commands.file.closeTab',
  'file.reopen-closed-tab': 'commands.file.reopenClosedTab',
  'file.close-window': 'commands.file.closeWindow',
  'file.quit': 'commands.file.quit',

  // ============================================
  // # Edit Operations
  // ============================================
  'edit.undo': 'commands.edit.undo',
  'edit.add-frontmatter': 'commands.edit.addFrontmatter',
  'edit.redo': 'commands.edit.redo',
  'edit.cut': 'commands.edit.cut',
  'edit.copy': 'commands.edit.copy',
  'edit.paste': 'commands.edit.paste',
  'edit.copy-as-plain-text': 'commands.edit.copyAsPlainText',
  'edit.copy-as-rich': 'commands.edit.copyAsRich',
  'edit.copy-as-markdown': 'commands.edit.copyAsMarkdown',
  'edit.copy-as-html': 'commands.edit.copyAsHtml',
  'edit.paste-as-plaintext': 'commands.edit.pasteAsPlaintext',
  'edit.select-all': 'commands.edit.selectAll',
  'edit.duplicate': 'commands.edit.duplicate',
  'edit.create-paragraph': 'commands.edit.createParagraph',
  'edit.delete-paragraph': 'commands.edit.deleteParagraph',
  'edit.renumber-footnotes': 'commands.edit.renumberFootnotes',
  'edit.format-cjk-markdown': 'commands.edit.formatCjkMarkdown',
  'edit.transform-text': 'editor.textTransform.title',
  'edit.transform-text-uppercase': 'editor.textTransform.uppercase',
  'edit.transform-text-lowercase': 'editor.textTransform.lowercase',
  'edit.transform-text-title-case': 'editor.textTransform.titleCase',
  'edit.transform-text-sentence-case': 'editor.textTransform.sentenceCase',
  'edit.transform-text-merge-lines': 'editor.textTransform.mergeLines',
  'edit.transform-text-smart-quotes': 'editor.textTransform.smartQuotes',
  'edit.transform-text-cjk-fullwidth': 'editor.textTransform.cjkFullwidth',
  'edit.transform-text-cjk-halfwidth': 'editor.textTransform.cjkHalfwidth',
  'edit.find': 'commands.edit.find',
  'edit.find-next': 'commands.edit.findNext',
  'edit.find-previous': 'commands.edit.findPrevious',
  'edit.replace': 'commands.edit.replace',
  'edit.find-in-folder': 'commands.edit.findInFolder',
  'edit.screenshot': 'commands.edit.screenshot',

  // ============================================
  // # Paragraph Formatting
  // ============================================
  'paragraph.heading-1': 'commands.paragraph.heading1',
  'paragraph.heading-2': 'commands.paragraph.heading2',
  'paragraph.heading-3': 'commands.paragraph.heading3',
  'paragraph.heading-4': 'commands.paragraph.heading4',
  'paragraph.heading-5': 'commands.paragraph.heading5',
  'paragraph.heading-6': 'commands.paragraph.heading6',
  'paragraph.upgrade-heading': 'commands.paragraph.upgradeHeading',
  'paragraph.degrade-heading': 'commands.paragraph.degradeHeading',
  'paragraph.bulk-shift-headings': 'commands.paragraph.bulkShiftHeadings',
  'paragraph.bulk-promote-headings': 'commands.paragraph.bulkPromoteHeadings',
  'paragraph.bulk-demote-headings': 'commands.paragraph.bulkDemoteHeadings',
  'paragraph.table': 'commands.paragraph.table',
  'paragraph.code-fence': 'commands.paragraph.codeFence',
  'paragraph.quote-block': 'commands.paragraph.quoteBlock',
  'paragraph.alert-note': 'commands.paragraph.alertNote',
  'paragraph.alert-tip': 'commands.paragraph.alertTip',
  'paragraph.alert-important': 'commands.paragraph.alertImportant',
  'paragraph.alert-warning': 'commands.paragraph.alertWarning',
  'paragraph.alert-caution': 'commands.paragraph.alertCaution',
  'paragraph.callout-tip': 'commands.paragraph.calloutTip',
  'paragraph.math-block': 'commands.paragraph.mathBlock',
  'paragraph.html-block': 'commands.paragraph.htmlBlock',
  'paragraph.order-list': 'commands.paragraph.orderList',
  'paragraph.bullet-list': 'commands.paragraph.bulletList',
  'paragraph.task-list': 'commands.paragraph.taskList',
  'paragraph.loose-list-item': 'commands.paragraph.looseListItem',
  'paragraph.paragraph': 'commands.paragraph.paragraph',
  'paragraph.reset-paragraph': 'commands.paragraph.resetParagraph',
  'paragraph.horizontal-rule': 'commands.paragraph.horizontalRule',
  'paragraph.horizontal-line': 'commands.paragraph.horizontalLine',
  'paragraph.page-break': 'commands.paragraph.pageBreak',
  'paragraph.math-formula': 'commands.paragraph.mathFormula',
  'paragraph.front-matter': 'commands.paragraph.frontMatter',

  // ============================================
  // # Text Formatting
  // ============================================
  'format.strong': 'commands.format.strong',
  'format.emphasis': 'commands.format.emphasis',
  'format.underline': 'commands.format.underline',
  'format.strike': 'commands.format.strike',
  'format.highlight': 'commands.format.highlight',
  'format.superscript': 'commands.format.superscript',
  'format.subscript': 'commands.format.subscript',
  'format.inline-code': 'commands.format.inlineCode',
  'format.inline-math': 'commands.format.inlineMath',
  'format.hyperlink': 'commands.format.hyperlink',
  'format.image': 'commands.format.image',
  'format.clear-format': 'commands.format.clearFormat',

  // ============================================
  // # Window Management
  // ============================================
  'window.minimize': 'commands.window.minimize',
  'window.close': 'commands.window.close',
  'window.toggle-always-on-top': 'commands.window.toggleAlwaysOnTop',
  'window.toggle-full-screen': 'commands.window.toggleFullScreen',
  'window.zoomIn': 'commands.window.zoomIn',
  'window.zoomOut': 'commands.window.zoomOut',
  'window.change-theme': 'commands.window.changeTheme',
  'window.change-theme-light': 'preferences.theme.options.light',
  'window.change-theme-dark': 'preferences.theme.options.dark',
  'window.change-theme-paper': 'preferences.theme.options.paper',

  // ============================================
  // # View Controls
  // ============================================
  'view.toggle-sidebar': 'commands.view.toggleSidebar',
  'sidebar.toggle-hidden-files': 'commands.sidebar.toggleHiddenFiles',
  'view.toggle-tabbar': 'commands.view.toggleTabbar',
  'view.toggle-statusbar': 'commands.view.toggleStatusbar',
  'view.widen-editor-column': 'commands.view.widenEditorColumn',
  'view.narrow-editor-column': 'commands.view.narrowEditorColumn',
  'view.toggle-full-comfort-width': 'commands.view.toggleFullComfortWidth',
  'view.toggle-split-editor': 'commands.view.splitEditor',
  'view.prompt-runner': 'commands.view.promptRunner',
  'view.toggle-toc': 'commands.view.toggleToc',
  'view.pin-outline-right': 'commands.view.pinOutlineRight',
  'view.outline-corkboard': 'commands.view.outlineCorkboard',
  'view.multi-chapter-read': 'commands.view.multiChapterRead',
  'view.inline-review': 'commands.view.inlineReview',
  'view.toggle-section-fold': 'commands.view.toggleSectionFold',
  'view.fold-all': 'commands.view.foldAll',
  'view.unfold-all': 'commands.view.unfoldAll',
  'view.navigate-back': 'commands.view.navigateBack',
  'view.navigate-forward': 'commands.view.navigateForward',
  'view.workspace-switcher': 'viewMorph.commands.workspaceSwitcher',
  'view.focus-universal-filter': 'viewMorph.commands.focusFilter',
  'view.morph-table': 'viewMorph.commands.morphTable',
  'view.morph-kanban': 'viewMorph.commands.morphKanban',
  'view.morph-gantt': 'viewMorph.commands.morphGantt',
  'view.morph-canvas': 'viewMorph.commands.morphCanvas',
  'view.batch-refactor': 'viewMorph.commands.batchRefactor',
  'view.slideshow-start': 'commands.view.slideshowStart',
  'view.slideshow-from-cursor': 'commands.view.slideshowFromCursor',
  'view.toggle-source-code-mode': 'commands.view.toggleSourceCodeMode',
  'view.source-code-mode': 'commands.view.sourceCodeMode',
  'view.toggle-typewriter-mode': 'commands.view.toggleTypewriterMode',
  'view.typewriter-mode': 'commands.view.typewriterMode',
  'view.toggle-focus-mode': 'commands.view.toggleFocusMode',
  'view.focus-mode': 'commands.view.focusMode',
  'view.toggle-read-only': 'commands.view.toggleReadOnly',
  'view.command-palette': 'commands.view.commandPalette',
  'view.actual-size': 'commands.view.actualSize',
  'view.text-direction': 'commands.view.textDirection',
  'view.text-direction-ltr': 'commands.view.textDirectionLtr',
  'view.text-direction-rtl': 'commands.view.textDirectionRtl',
  'view.dev-reload': 'commands.view.devReload',
  'view.dev-toggle-developer-tools': 'commands.view.devToggleDeveloperTools',
  'view.toggle-dev-tools': 'commands.view.toggleDevTools',
  'view.reload-images': 'commands.view.reloadImages',

  // ============================================
  // # Tab Management
  // ============================================
  'tabs.cycleBackward': 'commands.tabs.cycleBackward',
  'tabs.cycleForward': 'commands.tabs.cycleForward',
  'tabs.switchToLeft': 'commands.tabs.switchToLeft',
  'tabs.switchToRight': 'commands.tabs.switchToRight',
  'tabs.switchToFirst': 'commands.tabs.switchToFirst',
  'tabs.switchToSecond': 'commands.tabs.switchToSecond',
  'tabs.switchToThird': 'commands.tabs.switchToThird',
  'tabs.switchToFourth': 'commands.tabs.switchToFourth',
  'tabs.switchToFifth': 'commands.tabs.switchToFifth',
  'tabs.switchToSixth': 'commands.tabs.switchToSixth',
  'tabs.switchToSeventh': 'commands.tabs.switchToSeventh',
  'tabs.switchToEighth': 'commands.tabs.switchToEighth',
  'tabs.switchToNinth': 'commands.tabs.switchToNinth',
  'tabs.switchToTenth': 'commands.tabs.switchToTenth',

  // ============================================
  // # Documentation & Help
  // ============================================
  'docs.user-guide': 'commands.docs.userGuide',
  'docs.markdown-syntax': 'commands.docs.markdownSyntax',

  // ============================================
  // # Spell Checker
  // ============================================
  'spellchecker.switch-language': 'commands.spellchecker.switchLanguage',

  // ============================================
  // # CLI & Core Misc
  // ============================================
  'cli.install': 'commands.cli.install',
  'cli.uninstall': 'commands.cli.uninstall',
  'editor.word-goal': 'wordGoal.title',
  'publish.open-hub': 'commands.publish.openHub',
  'publish.open-draft-dialog': 'publishCopy.draftConfirmTitle',
  'publish.copy-wechat': 'menu.edit.copyAsWechat',
  'publish.copy-zhihu': 'menu.edit.copyAsZhihu',
  'publish.copy-juejin': 'menu.edit.copyAsJuejin',
  'publish.copy-medium': 'menu.edit.copyAsMedium',
  'publish.copy-substack': 'menu.edit.copyAsSubstack',
  'onboarding.shortcut-cheatsheet': 'menu.help.shortcutCheatsheet'
}

const resolveLocaleValue = (root: Record<string, unknown>, keyPath: string): string => {
  let current: unknown = root
  for (const segment of keyPath.split('.')) {
    if (!current || typeof current !== 'object') return ''
    current = (current as Record<string, unknown>)[segment]
  }
  return typeof current === 'string' ? current : ''
}

export const getCommandTranslationKeyById = (id: string): string | undefined => COMMAND_KEY_MAP[id]

export const getEnglishCommandDescriptionById = (id: string): string => {
  if (!(id in COMMAND_KEY_MAP)) return id
  return resolveLocaleValue(enLocale as Record<string, unknown>, COMMAND_KEY_MAP[id]) || id
}

export type CommandCategoryId =
  | 'file'
  | 'export'
  | 'edit'
  | 'paragraph'
  | 'format'
  | 'view'
  | 'settings'

const EXPORT_COMMAND_IDS = new Set([
  'file.export-file',
  'file.export-file-html',
  'file.export-file-long-png',
  'file.quick-export-pdf',
  'file.print'
])

const EDIT_COMMAND_IDS = new Set([
  'file.line-ending',
  'file.change-line-ending'
])

const SETTINGS_COMMAND_IDS = new Set([
  'window.change-theme',
  'window.toggle-full-screen',
  'tabs.cycleForward',
  'file.preferences',
  'docs.markdown-syntax',
  'file.quit'
])

export const getCommandCategoryId = (id: string): CommandCategoryId => {
  if (SETTINGS_COMMAND_IDS.has(id)) return 'settings'
  if (EXPORT_COMMAND_IDS.has(id)) return 'export'
  if (EDIT_COMMAND_IDS.has(id) || id.startsWith('edit.')) return 'edit'
  if (id.startsWith('paragraph.')) return 'paragraph'
  if (id.startsWith('format.')) return 'format'
  if (id.startsWith('view.') || id === 'editor.word-goal') return 'view'
  return 'file'
}

/**
 * Gets the internationalized description text for the given command ID
 * @param id - Command ID, in formats such as 'file.save', 'edit.copy', etc.
 * @returns Returns the internationalized command description, or the original ID if no description is found
 */
export default (id: string): string => {
  return id in COMMAND_KEY_MAP ? t(COMMAND_KEY_MAP[id]) : id
}
