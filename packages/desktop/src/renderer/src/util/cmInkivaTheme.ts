import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/**
 * Shared CodeMirror 6 theme bound to Inkiva semantic CSS tokens across Light, Dark, and Paper.
 * Eliminates default light-mode gutter/panel leakage inside both single-pane and split-pane views.
 */
const cmInkivaBaseTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--surface-editor)',
    color: 'var(--text-primary)'
  },
  '&.cm-focused': {
    outline: 'none'
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.65'
  },
  '.cm-content': {
    caretColor: 'var(--text-primary)',
    cursor: 'text'
  },
  '.cm-line': {
    cursor: 'text'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeft: '1.5px solid var(--text-primary)'
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--markdown-selection)'
  },
  '.cm-gutters': {
    backgroundColor: 'var(--surface-gutter, var(--surface-chrome))',
    color: 'var(--source-syntax-marker)',
    borderRight: '1px solid var(--border-subtle)'
  },
  '.cm-lineNumbers .cm-gutterElement': {
    color: 'var(--source-syntax-marker)',
    fontVariantNumeric: 'tabular-nums'
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--surface-hover)'
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--surface-hover)'
  },
  '.cm-panels': {
    backgroundColor: 'var(--surface-elevated)',
    color: 'var(--text-primary)',
    borderColor: 'var(--border-subtle)'
  },
  '.cm-panels.cm-panels-top': {
    borderBottom: '1px solid var(--border-subtle)'
  },
  '.cm-panels.cm-panels-bottom': {
    borderTop: '1px solid var(--border-subtle)'
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--color-accent-soft)',
    outline: '1px solid var(--color-accent)'
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--color-accent-selected)'
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--surface-elevated)',
    color: 'var(--text-primary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)'
  }
})

const cmInkivaHighlightStyle = HighlightStyle.define([
  { tag: t.heading, color: 'var(--source-syntax-heading)', fontWeight: '600' },
  { tag: t.strong, color: 'var(--source-syntax-strong)', fontWeight: '600' },
  { tag: t.emphasis, color: 'var(--source-syntax-em)', fontStyle: 'italic' },
  { tag: t.link, color: 'var(--source-syntax-link)', textDecoration: 'none' },
  { tag: [t.url, t.string], color: 'var(--source-syntax-url)' },
  { tag: [t.monospace, t.atom], color: 'var(--source-syntax-code)' },
  { tag: t.quote, color: 'var(--source-syntax-quote)' },
  { tag: [t.punctuation, t.processingInstruction], color: 'var(--source-syntax-marker)' },
  { tag: t.comment, color: 'var(--source-syntax-comment)' },
  { tag: [t.meta, t.keyword], color: 'var(--source-syntax-meta)' }
])

export const cmInkivaTheme: Extension = [
  cmInkivaBaseTheme,
  syntaxHighlighting(cmInkivaHighlightStyle)
]
