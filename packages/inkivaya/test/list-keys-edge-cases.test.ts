import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'

describe('P2-7: list keyboard edge cases', () => {
  it('exits bullet, ordered, and task lists when pressing Enter on an empty list item', () => {
    const cases: Array<{ initial: string; cursorOffset: number; expected: string }> = [
      { initial: '- ', cursorOffset: 2, expected: '' },
      { initial: '1. ', cursorOffset: 3, expected: '' },
      { initial: '- [ ] ', cursorOffset: 6, expected: '' },
      { initial: '* [x] ', cursorOffset: 6, expected: '' },
      { initial: '- item\n- ', cursorOffset: 2, expected: '- item\n' }
    ]
    for (const c of cases) {
      const editor = new InkivayaEditor({ headless: true })
      editor.attachTab('t1', c.initial)
      const lines = c.initial.split('\n')
      const blockIndex = lines.length - 1
      editor.setSelection({
        anchor: { blockIndex, utf16Offset: c.cursorOffset },
        focus: { blockIndex, utf16Offset: c.cursorOffset },
        isCollapsed: true,
        affinity: 'trailing'
      })
      expect(editor.handleKeyDown({ key: 'Enter' })).toBe(true)
      const snap = editor.captureSnapshot()
      try {
        expect(snap.toMarkdownString()).toBe(c.expected)
      } finally {
        snap.release()
      }
      editor.destroy()
    }
  })

  it('preserves the original bullet marker (* or +) when continuing a task list item on Enter', () => {
    const starEditor = new InkivayaEditor({ headless: true })
    starEditor.attachTab('star', '* [x] first')
    starEditor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(starEditor.handleKeyDown({ key: 'Enter' })).toBe(true)
    const starSnap = starEditor.captureSnapshot()
    try {
      expect(starSnap.toMarkdownString()).toBe('* [x] first\n* [ ] ')
    } finally {
      starSnap.release()
    }
    starEditor.destroy()

    const plusEditor = new InkivayaEditor({ headless: true })
    plusEditor.attachTab('plus', '+ [ ] alpha')
    plusEditor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 11 },
      focus: { blockIndex: 0, utf16Offset: 11 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(plusEditor.handleKeyDown({ key: 'Enter' })).toBe(true)
    const plusSnap = plusEditor.captureSnapshot()
    try {
      expect(plusSnap.toMarkdownString()).toBe('+ [ ] alpha\n+ [ ] ')
    } finally {
      plusSnap.release()
    }
    plusEditor.destroy()
  })

  it('outdents mixed tab+space list indentation by visual column width on Shift+Tab', () => {
    const editor = new InkivayaEditor({ headless: true })
    editor.attachTab('mixed', '  - parent\n\t  - child')
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 5 },
      focus: { blockIndex: 1, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab', shiftKey: true })).toBe(true)
    const snap = editor.captureSnapshot()
    try {
      // '\t' (4 cols) + '  ' (2 cols) = 6 cols -> targetIndent 2 cols -> delete '\t' (1 char), leaving '  - child'
      expect(snap.toMarkdownString()).toBe('  - parent\n  - child')
    } finally {
      snap.release()
    }
    editor.destroy()
  })
})
