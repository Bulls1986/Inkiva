// Curated core static commands exposed in the Command Palette (target: <= 70).
import bus from '../bus'
import { delay, isLinux, isOsx } from '@/util'
import getCommandDescriptionById from './descriptions'
import { getCurrentLanguage, t } from '../i18n'
import { getInkivaDocsUrl } from 'common/docs'
import { executeWhenEditorReady } from '../services/editorCommandReadiness'
import notice from '../services/notification'

export { default as FileEncodingCommand } from './fileEncoding'
export { default as LineEndingCommand } from './lineEnding'
export { default as QuickOpenCommand } from './quickOpen'
export { default as SpellcheckerLanguageCommand } from './spellcheckerLanguage'
export { default as TrailingNewlineCommand } from './trailingNewline'

export interface CommandSubcommand {
  id: string
  description?: string
  value?: unknown
  execute?: () => void | Promise<void>
}

export interface CommandDescriptor {
  id: string
  description?: string
  shortcut?: string[]
  subcommands?: CommandSubcommand[]
  execute?: () => void | Promise<void>
  executeSubcommand?: (commandId: string, value?: unknown) => void | Promise<void>
}

export class RootCommand {
  id: string
  description: string
  subcommands: CommandSubcommand[]
  subcommandSelectedIndex: number

  constructor(subcommands: CommandSubcommand[] = []) {
    this.id = '#'
    this.description = '#'
    this.subcommands = subcommands
    this.subcommandSelectedIndex = -1
  }

  async run(): Promise<void> {}
  async unload(): Promise<void> {}

  async execute(): Promise<void> {
    throw new Error('Root command.')
  }
}

const focusEditorAndExecute = executeWhenEditorReady

// Core Command Palette commands aligned with §2.4 (+ file.local-history from §2.2).
const commands: CommandDescriptor[] = [
  // --------------------------------------------------------------------------
  // 1. File (16) + Export/Print Supplement (4) + Local History (1)
  {
    id: 'file.new-tab',
    execute: async() => {
      bus.emit('mt::new-untitled-tab', { selected: true, markdown: '' })
    }
  },
  {
    id: 'file.new-from-template',
    execute: async() => {
      bus.emit('file:new-from-template')
    }
  },
  {
    id: 'file.new-window',
    execute: async() => {
      window.electron.commands.newEditorWindow()
    }
  },
  {
    id: 'file.open-file',
    execute: async() => {
      window.electron.commands.openFileDialog()
    }
  },
  {
    id: 'file.open-folder',
    execute: async() => {
      window.electron.commands.openFolderDialog()
    }
  },
  {
    id: 'file.save',
    execute: async() => {
      bus.emit('mt::editor-ask-file-save')
    }
  },
  {
    id: 'file.save-as',
    execute: async() => {
      bus.emit('mt::editor-ask-file-save-as')
    }
  },
  {
    id: 'file.reload-from-disk',
    execute: async() => {
      bus.emit('file:reload-from-disk')
    }
  },
  {
    id: 'file.rename-file',
    execute: async() => {
      await delay(50)
      bus.emit('mt::editor-rename-file', null)
    }
  },
  {
    id: 'file.move-file',
    execute: async() => {
      bus.emit('mt::editor-move-file', null)
    }
  },
  {
    id: 'file.close-tab',
    execute: async() => {
      bus.emit('mt::editor-close-tab', null)
    }
  },
  {
    id: 'file.reopen-closed-tab',
    execute: async() => {
      bus.emit('mt::editor-reopen-closed-tab')
    }
  },
  {
    id: 'file.toggle-auto-save',
    execute: async() => {
      window.electron.commands.toggleAutoSave()
    }
  },
  {
    id: 'file.import-file',
    execute: async() => {
      window.electron.commands.importFile()
    }
  },
  {
    id: 'file.export-file',
    subcommands: [
      {
        id: 'file.export-file-html',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'styledHtml')
        }
      },
      {
        id: 'file.export-file-pdf',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'pdf')
        }
      },
      {
        id: 'file.export-file-typst-pdf',
        execute: async() => {
          await delay(50)
          bus.emit('open-typst-export')
        }
      },
      {
        id: 'file.export-file-long-png',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'longPng')
        }
      },
      {
        id: 'file.quick-export-pdf',
        execute: async() => {
          await delay(50)
          bus.emit('quick-export-pdf')
        }
      },
      {
        id: 'file.export-file-docx',
        execute: async() => {
          bus.emit('export-document', 'docx')
        }
      },
      {
        id: 'file.export-file-odt',
        execute: async() => {
          bus.emit('export-document', 'odt')
        }
      },
      {
        id: 'file.export-file-portable-zip',
        execute: async() => {
          bus.emit('export-document', 'portableZip')
        }
      },
      {
        id: 'file.export-file-textbundle',
        execute: async() => {
          bus.emit('export-document', 'textbundle')
        }
      },
      {
        id: 'file.export-file-textpack',
        execute: async() => {
          bus.emit('export-document', 'textpack')
        }
      },
      {
        id: 'file.export-file-book',
        execute: async() => {
          bus.emit('open-book-export')
        }
      },
      {
        id: 'file.preflight-check',
        execute: async() => {
          bus.emit('open-preflight')
        }
      },
      {
        id: 'view.style-linter',
        execute: async() => {
          bus.emit('open-style-linter')
        }
      },
      {
        id: 'file.export-file-again',
        execute: async() => {
          bus.emit('export-again')
        }
      }
    ]
  },
  {
    id: 'file.quick-export-pdf',
    execute: async() => {
      await delay(50)
      bus.emit('quick-export-pdf')
    }
  },
  {
    id: 'file.export-file-html',
    execute: async() => {
      await delay(50)
      bus.emit('showExportDialog', 'styledHtml')
    }
  },
  {
    id: 'file.export-file-long-png',
    execute: async() => {
      await delay(50)
      bus.emit('showExportDialog', 'longPng')
    }
  },
  {
    id: 'file.print',
    execute: async() => {
      await delay(50)
      bus.emit('showExportDialog', 'print')
    }
  },
  {
    id: 'file.clean-unused-images',
    execute: async() => {
      bus.emit('open-orphan-images')
    }
  },
  {
    id: 'file.local-history',
    execute: async() => {
      bus.emit('open-local-history')
    }
  },

  // --------------------------------------------------------------------------
  // 3. Edit & Find (11)
  {
    id: 'edit.undo',
    execute: async() => {
      bus.emit('undo', 'undo')
    }
  },
  {
    id: 'edit.redo',
    execute: async() => {
      bus.emit('redo', 'redo')
    }
  },
  {
    id: 'edit.find',
    execute: async() => {
      await delay(150)
      bus.emit('find', 'find')
    }
  },
  {
    id: 'edit.replace',
    execute: async() => {
      await delay(150)
      bus.emit('replace', 'replace')
    }
  },
  {
    id: 'edit.find-in-folder',
    execute: async() => {
      await delay(150)
      bus.emit('mt::editor-edit-action', 'findInFolder')
    }
  },
  {
    id: 'edit.duplicate',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('duplicate', 'duplicate'))
    }
  },
  {
    id: 'edit.delete-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('deleteParagraph', 'deleteParagraph'))
    }
  },
  {
    id: 'edit.add-frontmatter',
    execute: async() => {
      bus.emit('edit:add-frontmatter')
    }
  },
  {
    id: 'edit.format-cjk-markdown',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('formatCjkMarkdown', 'formatCjkMarkdown'))
    }
  },
  {
    id: 'edit.renumber-footnotes',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('renumberFootnotes', 'renumberFootnotes'))
    }
  },
  {
    id: 'file.line-ending',
    execute: async() => {
      // Replaced at runtime by LineEndingCommand in store/editor.ts
    }
  },

  // --------------------------------------------------------------------------
  // 4. Paragraph & Format (17)
  {
    id: 'paragraph.heading-1',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 1'))
    }
  },
  {
    id: 'paragraph.heading-2',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 2'))
    }
  },
  {
    id: 'paragraph.heading-3',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 3'))
    }
  },
  {
    id: 'paragraph.paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'paragraph'))
    }
  },
  {
    id: 'paragraph.table',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'table'))
    }
  },
  {
    id: 'paragraph.code-fence',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'pre'))
    }
  },
  {
    id: 'paragraph.quote-block',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'blockquote'))
    }
  },
  {
    id: 'paragraph.math-formula',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'mathblock'))
    }
  },
  {
    id: 'paragraph.order-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ol-bullet'))
    }
  },
  {
    id: 'paragraph.bullet-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ul-bullet'))
    }
  },
  {
    id: 'paragraph.task-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ul-task'))
    }
  },
  {
    id: 'paragraph.horizontal-line',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'hr'))
    }
  },
  {
    id: 'paragraph.bulk-shift-headings',
    subcommands: [
      { id: 'paragraph.bulk-promote-headings', value: 'promote' },
      { id: 'paragraph.bulk-demote-headings', value: 'demote' }
    ],
    executeSubcommand: async(_, direction) => {
      if (direction === 'promote' || direction === 'demote') {
        await focusEditorAndExecute(() => bus.emit('editor:shift-headings', { direction }))
      }
    }
  },
  {
    id: 'format.strong',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'strong'))
    }
  },
  {
    id: 'format.emphasis',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'em'))
    }
  },
  {
    id: 'format.hyperlink',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'link'))
    }
  },
  {
    id: 'format.image',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'image'))
    }
  },
  {
    id: 'format.clear-format',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'clear'))
    }
  },

  // --------------------------------------------------------------------------
  // 5. View & Navigation (14)
  {
    id: 'view.source-code-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'sourceCode')
    }
  },
  {
    id: 'view.toggle-split-editor',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'splitEditor')
    }
  },
  {
    id: 'view.focus-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'focus')
    }
  },
  {
    id: 'view.typewriter-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'typewriter')
    }
  },
  {
    id: 'view.toggle-read-only',
    execute: async() => {
      bus.emit('view:toggle-read-only')
    }
  },
  {
    id: 'view.toggle-sidebar',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'showSideBar')
    }
  },
  {
    id: 'view.toggle-tabbar',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'showTabBar')
    }
  },
  {
    id: 'view.toggle-statusbar',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'showStatusBar')
    }
  },
  {
    id: 'view.toggle-section-fold',
    execute: async() => {
      await focusEditorAndExecute(() => {
        bus.emit('view:toggle-section-fold')
      })
    }
  },
  {
    id: 'view.fold-all',
    execute: async() => {
      await focusEditorAndExecute(() => {
        bus.emit('view:fold-all')
      })
    }
  },
  {
    id: 'view.unfold-all',
    execute: async() => {
      await focusEditorAndExecute(() => {
        bus.emit('view:unfold-all')
      })
    }
  },
  {
    id: 'view.navigate-back',
    execute: async() => {
      bus.emit('view:navigate-back')
    }
  },
  {
    id: 'view.navigate-forward',
    execute: async() => {
      bus.emit('view:navigate-forward')
    }
  },
  {
    id: 'editor.word-goal',
    execute: async() => {
      bus.emit('word-goal:open')
    }
  },

  // --------------------------------------------------------------------------
  // 6. Theme, Window & Settings (6)
  {
    id: 'window.change-theme',
    subcommands: [
      { id: 'window.change-theme-light', value: 'light' },
      { id: 'window.change-theme-dark', value: 'dark' },
      { id: 'window.change-theme-paper', value: 'paper' }
    ],
    executeSubcommand: async(_, theme) => {
      window.electron.commands.setPreference({ theme })
    }
  },
  {
    id: 'window.toggle-full-screen',
    execute: async() => {
      window.electron.windowControl.toggleFullScreen()
    }
  },
  {
    id: 'tabs.cycleForward',
    execute: async() => {
      bus.emit('mt::tabs-cycle-right')
    }
  },
  {
    id: 'file.preferences',
    execute: async() => {
      window.electron.commands.openSettings()
    }
  },
  {
    id: 'docs.markdown-syntax',
    execute: async() => {
      window.electron.shell.openExternal(getInkivaDocsUrl('markdown-syntax', getCurrentLanguage()))
    }
  },
  {
    id: 'file.quit',
    execute: async() => {
      window.electron.commands.tryQuit()
    }
  }
]

// Non-palette commands kept executable for menus, shortcuts, and IPC triggers.
export const nonPaletteCommands: CommandDescriptor[] = [
  {
    id: 'file.close-window',
    execute: async() => {
      window.electron.commands.closeWindow()
    }
  },
  {
    id: 'file.import-textbundle',
    execute: async() => {
      await window.textBundle?.pickAndImport?.()
    }
  },
  {
    id: 'file.clip-web-page',
    execute: async() => {
      bus.emit('open-web-clipper')
    }
  },
  {
    id: 'file.encrypt-document',
    execute: async() => {
      bus.emit('encryption:open-modal', { mode: 'encrypt' })
    }
  },
  {
    id: 'file.lock-document',
    execute: async() => {
      bus.emit('encryption:lock-now')
    }
  },
  {
    id: 'file.change-document-password',
    execute: async() => {
      bus.emit('encryption:open-modal', { mode: 'change' })
    }
  },
  {
    id: 'file.remove-document-encryption',
    execute: async() => {
      bus.emit('encryption:open-modal', { mode: 'decrypt' })
    }
  },
  {
    id: 'edit.create-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('createParagraph', 'createParagraph'))
    }
  },
  {
    id: 'edit.transform-text',
    subcommands: [
      { id: 'edit.transform-text-uppercase', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'uppercase')) },
      { id: 'edit.transform-text-lowercase', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'lowercase')) },
      { id: 'edit.transform-text-title-case', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'title-case')) },
      { id: 'edit.transform-text-sentence-case', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'sentence-case')) },
      { id: 'edit.transform-text-merge-lines', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'merge-lines')) },
      { id: 'edit.transform-text-smart-quotes', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'smart-quotes')) },
      { id: 'edit.transform-text-cjk-fullwidth', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'cjk-fullwidth')) },
      { id: 'edit.transform-text-cjk-halfwidth', execute: async() => focusEditorAndExecute(() => bus.emit('editor:transform-text', 'cjk-halfwidth')) }
    ]
  },
  {
    id: 'paragraph.heading-4',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'heading 4'))
  },
  {
    id: 'paragraph.heading-5',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'heading 5'))
  },
  {
    id: 'paragraph.heading-6',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'heading 6'))
  },
  {
    id: 'paragraph.upgrade-heading',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'upgrade heading'))
  },
  {
    id: 'paragraph.degrade-heading',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'degrade heading'))
  },
  {
    id: 'paragraph.bulk-promote-headings',
    execute: async() =>
      focusEditorAndExecute(() => bus.emit('editor:shift-headings', { direction: 'promote' }))
  },
  {
    id: 'paragraph.bulk-demote-headings',
    execute: async() =>
      focusEditorAndExecute(() => bus.emit('editor:shift-headings', { direction: 'demote' }))
  },
  {
    id: 'paragraph.alert-note',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'alert-note'))
  },
  {
    id: 'paragraph.alert-tip',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'alert-tip'))
  },
  {
    id: 'paragraph.alert-important',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'alert-important'))
  },
  {
    id: 'paragraph.alert-warning',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'alert-warning'))
  },
  {
    id: 'paragraph.alert-caution',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'alert-caution'))
  },
  {
    id: 'paragraph.callout-tip',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'callout-tip'))
  },
  {
    id: 'paragraph.html-block',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'html'))
  },
  {
    id: 'paragraph.loose-list-item',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'loose-list-item'))
  },
  {
    id: 'paragraph.reset-paragraph',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'reset-to-paragraph'))
  },
  {
    id: 'paragraph.page-break',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'page-break'))
  },
  {
    id: 'paragraph.front-matter',
    execute: async() => focusEditorAndExecute(() => bus.emit('paragraph', 'front-matter'))
  },
  {
    id: 'format.underline',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'u'))
  },
  {
    id: 'format.highlight',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'mark'))
  },
  {
    id: 'format.superscript',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'sup'))
  },
  {
    id: 'format.subscript',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'sub'))
  },
  {
    id: 'format.inline-code',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'inline_code'))
  },
  {
    id: 'format.inline-math',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'inline_math'))
  },
  {
    id: 'format.strike',
    execute: async() => focusEditorAndExecute(() => bus.emit('format', 'del'))
  },
  {
    id: 'window.minimize',
    execute: async() => window.electron.windowControl.minimize()
  },
  {
    id: 'window.toggle-always-on-top',
    execute: async() => window.electron.commands.toggleAlwaysOnTop()
  },
  {
    id: 'file.zoom',
    shortcut: [isOsx ? 'Cmd' : 'Ctrl', 'Scroll'],
    subcommands: [
      { id: 'file.zoom-0', description: '62.5%', value: 0.625 },
      { id: 'file.zoom-1', description: '75%', value: 0.75 },
      { id: 'file.zoom-2', description: '87.5%', value: 0.875 },
      { id: 'file.zoom-3', description: '100%', value: 1.0 },
      { id: 'file.zoom-4', description: '112.5%', value: 1.125 },
      { id: 'file.zoom-5', description: '125%', value: 1.25 },
      { id: 'file.zoom-6', description: '137.5%', value: 1.375 },
      { id: 'file.zoom-7', description: '150%', value: 1.5 },
      { id: 'file.zoom-8', description: '162.5%', value: 1.625 },
      { id: 'file.zoom-9', description: '175%', value: 1.75 },
      { id: 'file.zoom-10', description: '187.5%', value: 1.875 },
      { id: 'file.zoom-11', description: '200%', value: 2.0 }
    ],
    executeSubcommand: async(_, value) => {
      if (typeof value === 'number') bus.emit('mt::window-zoom', value)
    }
  },
  {
    id: 'view.widen-editor-column',
    execute: async() => bus.emit('editor-width:step', { direction: 1 })
  },
  {
    id: 'view.narrow-editor-column',
    execute: async() => bus.emit('editor-width:step', { direction: -1 })
  },
  {
    id: 'view.toggle-full-comfort-width',
    execute: async() => bus.emit('editor-width:toggle-full')
  },
  {
    id: 'view.prompt-runner',
    execute: async() => bus.emit('live-links:toggle-prompt-runner')
  },
  {
    id: 'view.pin-outline-right',
    execute: async() => bus.emit('view:toggle-layout-entry', 'pinOutlineRight')
  },
  {
    id: 'view.outline-corkboard',
    execute: async() => bus.emit('outline-studio:toggle-corkboard')
  },
  {
    id: 'view.multi-chapter-read',
    execute: async() => bus.emit('outline-studio:toggle-multi-read')
  },
  {
    id: 'view.inline-review',
    execute: async() => bus.emit('inline-review:toggle')
  },
  {
    id: 'view.slideshow-start',
    execute: async() => bus.emit('view:slideshow-start', { fromCursor: false })
  },
  {
    id: 'view.slideshow-from-cursor',
    execute: async() => bus.emit('view:slideshow-start', { fromCursor: true })
  },
  {
    id: 'view.workspace-switcher',
    execute: async() => bus.emit('viewMorph:open-switcher')
  },
  {
    id: 'view.focus-universal-filter',
    execute: async() => bus.emit('viewMorph:focus-filter')
  },
  {
    id: 'view.morph-table',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().setViewMode('table')
    }
  },
  {
    id: 'view.morph-kanban',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().setViewMode('kanban')
    }
  },
  {
    id: 'view.morph-gantt',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().setViewMode('gantt')
    }
  },
  {
    id: 'view.morph-canvas',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().setViewMode('canvas')
    }
  },
  {
    id: 'view.batch-refactor',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().batchRefactorOpen = true
    }
  },
  {
    id: 'view.text-direction',
    subcommands: [
      { id: 'view.text-direction-ltr', value: 'ltr' },
      { id: 'view.text-direction-rtl', value: 'rtl' }
    ],
    executeSubcommand: async(_, value) => {
      window.electron.commands.setPreference({ textDirection: value })
    }
  },
  {
    id: 'docs.user-guide',
    execute: async() => window.electron.shell.openExternal(getInkivaDocsUrl('basics', getCurrentLanguage()))
  },
  {
    id: 'tabs.cycleBackward',
    execute: async() => bus.emit('mt::tabs-cycle-left')
  },
  {
    id: 'sidebar.toggle-hidden-files',
    execute: async() => bus.emit('SIDEBAR::toggle-hidden-files')
  },
  {
    id: 'onboarding.shortcut-cheatsheet',
    execute: async() => {
      window.electron.commands.openSettings('keybindings')
    }
  }
]

if (isOsx) {
  nonPaletteCommands.push({
    id: 'edit.screenshot',
    execute: async() => {
      window.electron.commands.makeScreenshot()
    }
  })
}

if (!isLinux) {
  nonPaletteCommands.push(
    {
      id: 'cli.install',
      execute: async() => {
        const result = await window.cli.install({
          targetScope: 'user',
          confirmShellProfileUpdate: true
        })
        notice.notify({
          title: t('commands.cli.install'),
          message: result.manualCommand ? `${result.message}\n${result.manualCommand}` : result.message,
          type: result.ok ? 'info' : 'warning'
        })
      }
    },
    {
      id: 'cli.uninstall',
      execute: async() => {
        const result = await window.cli.uninstall({ targetScope: 'user' })
        notice.notify({
          title: t('commands.cli.uninstall'),
          message: result.message,
          type: result.ok ? 'info' : 'warning'
        })
      }
    }
  )
}

export const CORE_PALETTE_COMMAND_IDS: ReadonlySet<string> = new Set(
  commands.map((command) => command.id)
)

const updateCommandDescriptions = (commandList: Array<CommandDescriptor | CommandSubcommand>): void => {
  for (const item of commandList) {
    const { id } = item
    const subcommands = (item as CommandDescriptor).subcommands
    if (id) {
      const translated = getCommandDescriptionById(id)
      if (translated !== id || !item.description) {
        item.description = translated
      }
    }
    if (subcommands) {
      updateCommandDescriptions(subcommands)
    }
  }
}

export const getAllExecutableCommandsWithDescriptions = async(): Promise<CommandDescriptor[]> => {
  updateCommandDescriptions(commands)
  updateCommandDescriptions(nonPaletteCommands)
  return [...commands, ...nonPaletteCommands]
}

// Function to get palette commands with updated descriptions
export const getCommandsWithDescriptions = async(): Promise<CommandDescriptor[]> => {
  updateCommandDescriptions(commands)
  updateCommandDescriptions(nonPaletteCommands)
  return commands
}

export default commands
