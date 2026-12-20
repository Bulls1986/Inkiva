import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('M4-Wave 3B: InkivayaHostAdapter selection mapping for links and table cells', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('maps selection inside <a class="mu-link"> onto its logical markdown label range', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, '[seed](https://example.com)', { readOnly: false })
      const link = container.querySelector('a.mu-link') as HTMLAnchorElement
      expect(link).toBeTruthy()
      const textNode = link.firstChild as Text
      const range = document.createRange()
      range.setStart(textNode, 0)
      range.setEnd(textNode, textNode.data.length)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))

      const editor = adapter.getInkivayaEditor()!
      const mapped = editor.getSelection()
      expect(mapped?.anchor.utf16Offset).toBe(1)
      expect(mapped?.focus.utf16Offset).toBe(5)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('does not let document selectionchange on a table cell clobber editor selection back to block 0', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, '| head |\n| --- |\n| seed |\n', { readOnly: false })
      const editor = adapter.getInkivayaEditor()!
      expect(editor.focusTableCell(0, 1, 0, true)).toBe(true)
      const before = editor.getSelection()
      expect(before?.focus.blockIndex).toBe(2)

      const cell = container.querySelectorAll('.mu-table-cell-content')[1] as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(cell)
      range.collapse(false)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))

      const after = editor.getSelection()
      expect(after?.focus.blockIndex).toBe(2)
      expect(readMarkdown(adapter)).toContain('| head |')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})
