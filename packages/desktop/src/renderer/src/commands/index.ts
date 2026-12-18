// List of all static commands that are loaded into command center.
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

// Command shapes here are heterogeneous (some have `execute`, some have
// `subcommands` + `executeSubcommand`, some have `shortcut`, etc.). Mirrors
// the broad `CommandCallback = (...args: any[]) => any` style used in
// src/main/commands/index.ts.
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

  // Execute the command.
  async execute(): Promise<void> {
    throw new Error('Root command.')
  }
}

const focusEditorAndExecute = executeWhenEditorReady

const commands: CommandDescriptor[] = [
  // --------------------------------------------------------------------------
  // File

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
    id: 'edit.add-frontmatter',
    execute: async() => {
      bus.emit('edit:add-frontmatter')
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
    id: 'file.print',
    execute: async() => {
      await delay(50)
      bus.emit('showExportDialog', 'print')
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
    id: 'file.close-window',
    execute: async() => {
      window.electron.commands.closeWindow()
    }
  },

  {
    id: 'file.toggle-auto-save',
    execute: async() => {
      window.electron.commands.toggleAutoSave()
    }
  },
  {
    id: 'file.move-file',
    execute: async() => {
      bus.emit('mt::editor-move-file', null)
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
    id: 'file.import-file',
    execute: async() => {
      window.electron.commands.importFile()
    }
  },
  {
    id: 'file.import-textbundle',
    description: 'Import TextBundle / TextPack...',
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
    id: 'file.clean-unused-images',
    execute: async() => {
      bus.emit('open-orphan-images')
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
    id: 'file.export-file',
    subcommands: [
      {
        id: 'file.export-file-html',
        description: 'Export as HTML',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'styledHtml')
        }
      },
      {
        id: 'file.export-file-pdf',
        description: 'Export as PDF',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'pdf')
        }
      },
      {
        id: 'file.export-file-typst-pdf',
        description: 'Export as PDF (Typst)',
        execute: async() => {
          await delay(50)
          bus.emit('open-typst-export')
        }
      },
      {
        id: 'file.export-file-long-png',
        description: 'Export as Long PNG',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'longPng')
        }
      },
      {
        id: 'file.quick-export-pdf',
        description: 'Quick Export PDF (Last Settings)',
        execute: async() => {
          await delay(50)
          bus.emit('quick-export-pdf')
        }
      },
      {
        id: 'file.export-file-docx',
        description: 'Export as Word (.docx)',
        execute: async() => {
          bus.emit('export-document', 'docx')
        }
      },
      {
        id: 'file.export-file-odt',
        description: 'Export as OpenDocument (.odt)',
        execute: async() => {
          bus.emit('export-document', 'odt')
        }
      },
      {
        id: 'file.export-file-portable-zip',
        description: 'Export as Portable Archive (.zip)',
        execute: async() => {
          bus.emit('export-document', 'portableZip')
        }
      },
      {
        id: 'file.export-file-textbundle',
        description: 'Export as TextBundle (.textbundle)',
        execute: async() => {
          bus.emit('export-document', 'textbundle')
        }
      },
      {
        id: 'file.export-file-textpack',
        description: 'Export as TextPack (.textpack)',
        execute: async() => {
          bus.emit('export-document', 'textpack')
        }
      },
      {
        id: 'file.export-file-book',
        description: 'Merge & Export Book (PDF / EPUB)…',
        execute: async() => {
          bus.emit('open-book-export')
        }
      },
      {
        id: 'file.preflight-check',
        description: 'Run Pre-Publish Preflight Check',
        execute: async() => {
          bus.emit('open-preflight')
        }
      },
      {
        id: 'file.delivery-hub',
        description: 'Open Delivery Hub',
        execute: async() => {
          bus.emit('outline-studio:open-delivery-hub')
        }
      },
      {
        id: 'view.style-linter',
        description: 'Open Release Preflight Gate & Offline Style Linter',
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

  // --------------------------------------------------------------------------
  // Edit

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
    id: 'edit.duplicate',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('duplicate', 'duplicate'))
    }
  },
  {
    id: 'edit.create-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('createParagraph', 'createParagraph'))
    }
  },
  {
    id: 'edit.delete-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('deleteParagraph', 'deleteParagraph'))
    }
  },
  {
    id: 'edit.renumber-footnotes',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('renumberFootnotes', 'renumberFootnotes'))
    }
  },
  {
    id: 'edit.format-cjk-markdown',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('formatCjkMarkdown', 'formatCjkMarkdown'))
    }
  },
  {
    id: 'edit.transform-text',
    subcommands: [
      {
        id: 'edit.transform-text-uppercase',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'uppercase'))
        }
      },
      {
        id: 'edit.transform-text-lowercase',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'lowercase'))
        }
      },
      {
        id: 'edit.transform-text-title-case',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'title-case'))
        }
      },
      {
        id: 'edit.transform-text-sentence-case',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'sentence-case'))
        }
      },
      {
        id: 'edit.transform-text-merge-lines',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'merge-lines'))
        }
      },
      {
        id: 'edit.transform-text-smart-quotes',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'smart-quotes'))
        }
      },
      {
        id: 'edit.transform-text-cjk-fullwidth',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'cjk-fullwidth'))
        }
      },
      {
        id: 'edit.transform-text-cjk-halfwidth',
        execute: async() => {
          focusEditorAndExecute(() => bus.emit('editor:transform-text', 'cjk-halfwidth'))
        }
      }
    ]
  },
  {
    id: 'edit.find',
    execute: async() => {
      await delay(150)
      bus.emit('find', 'find')
    }
  },
  // TODO: Find next/previous doesn't work.
  // {
  //   id: 'edit.find-next',
  //   description: 'Edit: Find Next',
  //   execute: async () => {
  //     await delay(150)
  //     bus.emit('findNext', 'findNext')
  //   }
  // }, {
  //   id: 'edit.find-previous',
  //   description: 'Edit: Find Previous',
  //   execute: async () => {
  //     await delay(150)
  //     bus.emit('findPrev', 'findPrev')
  //   }
  // },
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

  // --------------------------------------------------------------------------
  // Paragraph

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
    id: 'paragraph.heading-4',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 4'))
    }
  },
  {
    id: 'paragraph.heading-5',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 5'))
    }
  },
  {
    id: 'paragraph.heading-6',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 6'))
    }
  },
  {
    id: 'paragraph.upgrade-heading',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'upgrade heading'))
    }
  },
  {
    id: 'paragraph.degrade-heading',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'degrade heading'))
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
    id: 'paragraph.alert-note',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'alert-note'))
    }
  },
  {
    id: 'paragraph.alert-tip',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'alert-tip'))
    }
  },
  {
    id: 'paragraph.alert-important',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'alert-important'))
    }
  },
  {
    id: 'paragraph.alert-warning',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'alert-warning'))
    }
  },
  {
    id: 'paragraph.alert-caution',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'alert-caution'))
    }
  },
  {
    id: 'paragraph.callout-tip',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'callout-tip'))
    }
  },
  {
    id: 'paragraph.math-formula',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'mathblock'))
    }
  },
  {
    id: 'paragraph.html-block',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'html'))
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
    id: 'paragraph.loose-list-item',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'loose-list-item'))
    }
  },
  {
    id: 'paragraph.paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'paragraph'))
    }
  },
  {
    id: 'paragraph.reset-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'reset-to-paragraph'))
    }
  },
  {
    id: 'paragraph.horizontal-line',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'hr'))
    }
  },
  {
    id: 'paragraph.page-break',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'page-break'))
    }
  },
  {
    id: 'paragraph.front-matter',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'front-matter'))
    }
  },

  // --------------------------------------------------------------------------
  // Format

  // NOTE: Focus editor to restore selection and try to apply the commmand.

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
    id: 'format.underline',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'u'))
    }
  },
  {
    id: 'format.highlight',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'mark'))
    }
  },
  {
    id: 'format.superscript',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'sup'))
    }
  },
  {
    id: 'format.subscript',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'sub'))
    }
  },
  {
    id: 'format.inline-code',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'inline_code'))
    }
  },
  {
    id: 'format.inline-math',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'inline_math'))
    }
  },
  {
    id: 'format.strike',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'del'))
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
  // Window

  {
    id: 'window.minimize',
    execute: async() => {
      window.electron.windowControl.minimize()
    }
  },
  {
    id: 'window.toggle-always-on-top',
    execute: async() => {
      window.electron.commands.toggleAlwaysOnTop()
    }
  },
  {
    id: 'window.toggle-full-screen',
    execute: async() => {
      window.electron.windowControl.toggleFullScreen()
    }
  },

  {
    id: 'file.zoom',
    shortcut: [isOsx ? 'Cmd' : 'Ctrl', 'Scroll'],
    subcommands: [
      {
        id: 'file.zoom-0',
        description: '62.5%',
        value: 0.625
      },
      {
        id: 'file.zoom-1',
        description: '75%',
        value: 0.75
      },
      {
        id: 'file.zoom-2',
        description: '87.5%',
        value: 0.875
      },
      {
        id: 'file.zoom-3',
        description: '100%',
        value: 1.0
      },
      {
        id: 'file.zoom-4',
        description: '112.5%',
        value: 1.125
      },
      {
        id: 'file.zoom-5',
        description: '125%',
        value: 1.25
      },
      {
        id: 'file.zoom-6',
        description: '137.5%',
        value: 1.375
      },
      {
        id: 'file.zoom-7',
        description: '150%',
        value: 1.5
      },
      {
        id: 'file.zoom-8',
        description: '162.5%',
        value: 1.625
      },
      {
        id: 'file.zoom-9',
        description: '175%',
        value: 1.75
      },
      {
        id: 'file.zoom-10',
        description: '187.5%',
        value: 1.875
      },
      {
        id: 'file.zoom-11',
        description: '200%',
        value: 2.0
      }
    ],
    executeSubcommand: async(_, value) => {
      if (typeof value === 'number') bus.emit('mt::window-zoom', value)
    }
  },

  // --------------------------------------------------------------------------
  // Window

  {
    id: 'window.change-theme',
    subcommands: [
      {
        id: 'window.change-theme-light',
        description: 'Inkiva Light',
        value: 'light'
      },
      {
        id: 'window.change-theme-dark',
        description: 'Inkiva Dark',
        value: 'dark'
      },
      {
        id: 'window.change-theme-paper',
        description: 'Inkiva Paper',
        value: 'paper'
      }
    ],
    executeSubcommand: async(_, theme) => {
      window.electron.commands.setPreference({ theme })
    }
  },

  // --------------------------------------------------------------------------
  // View

  {
    id: 'view.source-code-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'sourceCode')
    }
  },
  {
    id: 'view.typewriter-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'typewriter')
    }
  },
  {
    id: 'view.focus-mode',
    execute: async() => {
      bus.emit('view:toggle-view-entry', 'focus')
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
  // BL-059: writing column width nudging & full/comfort toggle. Deliberately
  // unassigned by default — users bind their own shortcuts if desired.
  {
    id: 'view.widen-editor-column',
    execute: async() => {
      bus.emit('editor-width:step', { direction: 1 })
    }
  },
  {
    id: 'view.narrow-editor-column',
    execute: async() => {
      bus.emit('editor-width:step', { direction: -1 })
    }
  },
  {
    id: 'view.toggle-full-comfort-width',
    execute: async() => {
      bus.emit('editor-width:toggle-full')
    }
  },
  {
    id: 'view.toggle-split-editor',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'splitEditor')
    }
  },
  {
    id: 'view.live-links',
    execute: async() => {
      bus.emit('live-links:toggle-panel')
    }
  },
  {
    id: 'view.prompt-runner',
    execute: async() => {
      bus.emit('live-links:toggle-prompt-runner')
    }
  },
  {
    id: 'view.whiteboard-draw',
    execute: async() => {
      bus.emit('live-links:open-whiteboard')
    }
  },
  {
    id: 'view.pin-outline-right',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'pinOutlineRight')
    }
  },
  {
    id: 'view.outline-corkboard',
    execute: async() => {
      bus.emit('outline-studio:toggle-corkboard')
    }
  },
  {
    id: 'view.outline-intelligence',
    execute: async() => {
      bus.emit('outline-studio:toggle-intelligence')
    }
  },
  {
    id: 'view.multi-chapter-read',
    execute: async() => {
      bus.emit('outline-studio:toggle-multi-read')
    }
  },
  {
    id: 'view.inline-review',
    execute: async() => {
      bus.emit('inline-review:toggle')
    }
  },
  {
    id: 'view.slideshow-start',
    execute: async() => {
      bus.emit('view:slideshow-start', { fromCursor: false })
    }
  },
  {
    id: 'view.slideshow-from-cursor',
    execute: async() => {
      bus.emit('view:slideshow-start', { fromCursor: true })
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
    id: 'view.workspace-switcher',
    execute: async() => {
      bus.emit('viewMorph:open-switcher')
    }
  },
  {
    id: 'view.focus-universal-filter',
    execute: async() => {
      bus.emit('viewMorph:focus-filter')
    }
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
    id: 'view.export-portable-bundle',
    execute: async() => {
      const { useViewMorphStore } = await import('@/store/viewMorph')
      useViewMorphStore().portableBundleOpen = true
    }
  },

  {
    id: 'view.text-direction',
    subcommands: [
      {
        id: 'view.text-direction-ltr',
        description: 'Left to Right',
        value: 'ltr'
      },
      {
        id: 'view.text-direction-rtl',
        description: 'Right to Left',
        value: 'rtl'
      }
    ],
    executeSubcommand: async(_, value) => {
      window.electron.commands.setPreference({ textDirection: value })
    }
  },

  // --------------------------------------------------------------------------
  // MarkText

  {
    id: 'file.preferences',
    execute: async() => {
      window.electron.commands.openSettings()
    }
  },
  {
    id: 'file.quit',
    execute: async() => {
      window.electron.commands.tryQuit()
    }
  },
  {
    id: 'docs.user-guide',
    execute: async() => {
      window.electron.shell.openExternal(getInkivaDocsUrl('basics', getCurrentLanguage()))
    }
  },
  {
    id: 'docs.markdown-syntax',
    execute: async() => {
      window.electron.shell.openExternal(getInkivaDocsUrl('markdown-syntax', getCurrentLanguage()))
    }
  },

  // --------------------------------------------------------------------------
  // Misc

  {
    id: 'tabs.cycleForward',
    execute: async() => {
      bus.emit('mt::tabs-cycle-right')
    }
  },
  {
    id: 'tabs.cycleBackward',
    execute: async() => {
      bus.emit('mt::tabs-cycle-left')
    }
  },
  {
    id: 'sidebar.toggle-hidden-files',
    execute: async() => {
      bus.emit('SIDEBAR::toggle-hidden-files')
    }
  },
  {
    id: 'editor.word-goal',
    execute: async() => {
      bus.emit('word-goal:open')
    }
  },
  {
    id: 'onboarding.start-sandbox',
    execute: async() => {
      bus.emit('onboarding:start-sandbox')
    }
  },
  {
    id: 'onboarding.shortcut-cheatsheet',
    execute: async() => {
      bus.emit('onboarding:open-cheatsheet')
    }
  },
  {
    id: 'onboarding.whats-new',
    execute: async() => {
      bus.emit('onboarding:open-whats-new')
    }
  }
]

// --------------------------------------------------------------------------
// etc

if (isOsx) {
  commands.push({
    id: 'edit.screenshot',
    execute: async() => {
      window.electron.commands.makeScreenshot()
    }
  })
}

if (!isLinux) {
  commands.push(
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

// Function to get commands with updated descriptions
export const getCommandsWithDescriptions = async(): Promise<CommandDescriptor[]> => {
  // Update descriptions for all commands
  const updateDescriptions = (commandList: Array<CommandDescriptor | CommandSubcommand>): void => {
    for (const item of commandList) {
      const { id } = item
      const subcommands = (item as CommandDescriptor).subcommands
      // Always update description for commands with ID, regardless of existing description
      if (id) {
        item.description = getCommandDescriptionById(id)
      }

      // Also update other subcommands descriptions
      if (subcommands && Array.isArray(subcommands)) {
        updateDescriptions(subcommands)
      }
    }
  }

  updateDescriptions(commands)
  return commands
}

// Complete all command descriptions for initial load.
for (const item of commands) {
  const { id, description } = item
  if (id && !description) {
    item.description = getCommandDescriptionById(id)
  }
}

export default commands
