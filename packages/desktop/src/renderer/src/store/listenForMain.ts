import { defineStore } from 'pinia'
import bus from '../bus'
import { useLayoutStore } from './layout'
import type { EditorEditAction, FormatAction, ParagraphAction } from '@shared/types/bus'
import { executeWhenEditorReady } from '../services/editorCommandReadiness'
import { emitOpenExportCenter } from '@/components/exportCenter/exportCenterBus'
import {
  buildNativePrintExportOptions,
  isNativePrintTrigger,
  mapLegacyTriggerToExportCenter
} from '@/components/exportCenter/exportFormatRegistry'
import { loadExportSettings } from '@/components/exportSettings/persistence'

const EDITOR_EDIT_ACTIONS = new Set<EditorEditAction>([
  'undo',
  'redo',
  'copyAsPlainText',
  'copyAsRich',
  'copyAsHtml',
  'copyAsMarkdown',
  'pasteAsPlainText',
  'selectAll',
  'duplicate',
  'createParagraph',
  'deleteParagraph',
  'find',
  'findNext',
  'findPrev',
  'replace',
  'findInFolder',
  'renumberFootnotes',
  'formatCjkMarkdown'
])

const PARAGRAPH_ACTIONS = new Set<ParagraphAction>([
  'heading 1',
  'heading 2',
  'heading 3',
  'heading 4',
  'heading 5',
  'heading 6',
  'upgrade heading',
  'degrade heading',
  'table',
  'pre',
  'blockquote',
  'alert-note',
  'alert-tip',
  'alert-important',
  'alert-warning',
  'alert-caution',
  'callout-tip',
  'mathblock',
  'html',
  'ol-bullet',
  'ol-order',
  'ul-bullet',
  'ul-task',
  'loose-list-item',
  'paragraph',
  'reset-to-paragraph',
  'hr',
  'page-break',
  'front-matter'
])

const FORMAT_ACTIONS = new Set<FormatAction>([
  'strong',
  'em',
  'u',
  'mark',
  'sup',
  'sub',
  'inline_code',
  'inline_math',
  'del',
  'link',
  'image',
  'clear'
])

const isEditorEditAction = (value: string): value is EditorEditAction => EDITOR_EDIT_ACTIONS.has(value as EditorEditAction)
const isParagraphAction = (value: string): value is ParagraphAction => PARAGRAPH_ACTIONS.has(value as ParagraphAction)
const isFormatAction = (value: string): value is FormatAction => FORMAT_ACTIONS.has(value as FormatAction)

const emitEditorEditAction = (type: EditorEditAction): void => {
  switch (type) {
    case 'undo': bus.emit('undo', 'undo'); break
    case 'redo': bus.emit('redo', 'redo'); break
    case 'copyAsPlainText': bus.emit('copyAsPlainText', 'copyAsPlainText'); break
    case 'copyAsRich': bus.emit('copyAsRich', 'copyAsRich'); break
    case 'copyAsHtml': bus.emit('copyAsHtml', 'copyAsHtml'); break
    case 'copyAsMarkdown': bus.emit('copyAsMarkdown', 'copyAsMarkdown'); break
    case 'pasteAsPlainText': bus.emit('pasteAsPlainText', 'pasteAsPlainText'); break
    case 'selectAll': bus.emit('selectAll', 'selectAll'); break
    case 'duplicate': bus.emit('duplicate', 'duplicate'); break
    case 'createParagraph': bus.emit('createParagraph', 'createParagraph'); break
    case 'deleteParagraph': bus.emit('deleteParagraph', 'deleteParagraph'); break
    case 'find': bus.emit('find', 'find'); break
    case 'findNext': bus.emit('findNext', 'findNext'); break
    case 'findPrev': bus.emit('findPrev', 'findPrev'); break
    case 'replace': bus.emit('replace', 'replace'); break
    case 'findInFolder': bus.emit('findInFolder', 'findInFolder'); break
    case 'renumberFootnotes': bus.emit('renumberFootnotes', 'renumberFootnotes'); break
    case 'formatCjkMarkdown': bus.emit('formatCjkMarkdown', 'formatCjkMarkdown'); break
  }
}

export const useListenForMainStore = defineStore('listenForMain', () => {
  function EDITOR_EDIT_ACTION(type: string): void {
    const layoutStore = useLayoutStore()
    if (type === 'findInFolder') {
      layoutStore.SET_LAYOUT({
        rightColumn: 'search',
        showSideBar: true
      })
    }
    if (isEditorEditAction(type)) emitEditorEditAction(type)
  }

  function LISTEN_FOR_EDIT(): void {
    // Pass `type` through as-is (no String() coercion) — matches develop's JS
    // behavior, including when callers send unexpected non-string values.
    window.electron.ipcRenderer.on('mt::editor-edit-action', (_e, type) => {
      EDITOR_EDIT_ACTION(type as string)
    })
    bus.on('mt::editor-edit-action', (type) => {
      EDITOR_EDIT_ACTION(type)
    })
  }

  function LISTEN_FOR_SHOW_DIALOG(): void {
    window.electron.ipcRenderer.on('mt::about-dialog', () => {
      bus.emit('aboutDialog')
    })
    window.electron.ipcRenderer.on('mt::show-export-dialog', (_e, type) => {
      if (isNativePrintTrigger('show-export-dialog', type)) {
        bus.emit('export', buildNativePrintExportOptions(loadExportSettings()))
        return
      }
      emitOpenExportCenter(mapLegacyTriggerToExportCenter('show-export-dialog', type))
    })
    window.electron.ipcRenderer.on('mt::export-document', (_e, format) => {
      emitOpenExportCenter(mapLegacyTriggerToExportCenter('export-document', format))
    })
    window.electron.ipcRenderer.on('mt::export-again', () => {
      bus.emit('export-again')
    })
    window.electron.ipcRenderer.on('mt::quick-export-pdf', () => {
      bus.emit('quick-export-pdf')
    })
    window.electron.ipcRenderer.on('mt::show-import-dialog', () => {
      bus.emit('importDialog', true)
    })
    window.electron.ipcRenderer.on('mt::import-html', async(_e, payload) => {
      try {
        const [{ HtmlToMarkdown }, { sanitize, EXPORT_DOMPURIFY_CONFIG }] = await Promise.all([
          import('@muyajs/core').then(mod => ({ HtmlToMarkdown: mod.HtmlToMarkdown })),
          import('@/util/dompurify')
        ])
        const safeHtml = sanitize(payload?.html ?? '', EXPORT_DOMPURIFY_CONFIG)
        const markdown = new HtmlToMarkdown().generate(safeHtml)
        bus.emit('mt::new-untitled-tab', { selected: true, markdown })
      } catch (error) {
        console.error('Failed to import HTML file:', error)
      }
    })
    window.electron.ipcRenderer.on('mt::open-local-history', () => {
      bus.emit('open-local-history')
    })
    window.electron.ipcRenderer.on('mt::open-orphan-images', () => {
      bus.emit('open-orphan-images')
    })
    window.electron.ipcRenderer.on('mt::open-batch-export', () => {
      emitOpenExportCenter(mapLegacyTriggerToExportCenter('open-batch-export'))
    })
    window.electron.ipcRenderer.on('mt::open-book-export', () => {
      emitOpenExportCenter(mapLegacyTriggerToExportCenter('open-book-export'))
    })
    window.electron.ipcRenderer.on('mt::open-preflight', () => {
      bus.emit('open-preflight')
    })
    window.electron.ipcRenderer.on('mt::open-typst-export', () => {
      emitOpenExportCenter(mapLegacyTriggerToExportCenter('open-typst-export'))
    })
    window.electron.ipcRenderer.on('mt::open-publish-copy', () => {
      bus.emit('open-publish-copy')
    })
    window.electron.ipcRenderer.on('mt::copy-as-platform-rich', (_e, platform) => {
      bus.emit('copy-as-platform-rich', platform)
    })
    window.electron.ipcRenderer.on('mt::open-web-clipper', () => {
      bus.emit('open-web-clipper')
    })
  }

  function LISTEN_FOR_PARAGRAPH_INLINE_STYLE(): void {
    // Pre-migration JS destructured `{ type }` and re-emitted it without a
    // guard. Restore the same shape; bus listeners that expect a payload get
    // the same `type` value (string at runtime per main process emitters).
    window.electron.ipcRenderer.on('mt::editor-paragraph-action', (_e, { type }) => {
      if (isParagraphAction(type)) executeWhenEditorReady(() => bus.emit('paragraph', type))
    })
    window.electron.ipcRenderer.on('mt::editor-format-action', (_e, { type }) => {
      if (isFormatAction(type)) executeWhenEditorReady(() => bus.emit('format', type))
    })
  }

  return {
    EDITOR_EDIT_ACTION,
    LISTEN_FOR_EDIT,
    LISTEN_FOR_SHOW_DIALOG,
    LISTEN_FOR_PARAGRAPH_INLINE_STYLE
  }
})
