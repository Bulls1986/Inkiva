import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { JSDOM } from 'jsdom'

function setupDom(): {
  win: JSDOM['window']
  container: HTMLDivElement
  cleanup: () => void
} {
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const prevWindow = (globalThis as { window?: unknown }).window
  const prevDocument = (globalThis as { document?: unknown }).document
  const prevGetSelection = (globalThis as { getSelection?: unknown }).getSelection

  ;(globalThis as { window?: unknown }).window = dom.window
  ;(globalThis as { document?: unknown }).document = dom.window.document
  ;(globalThis as { getSelection?: unknown }).getSelection = () => dom.window.getSelection()

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)

  return {
    win: dom.window,
    container,
    cleanup: () => {
      container.remove()
      ;(globalThis as { window?: unknown }).window = prevWindow
      ;(globalThis as { document?: unknown }).document = prevDocument
      ;(globalThis as { getSelection?: unknown }).getSelection = prevGetSelection
      dom.window.close()
    }
  }
}

describe('Inkivaya grouped IME lock and undo/redo selection sync', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it.each([
    {
      name: 'fenced code block',
      groupMd: '```ts\nline1\nline2\nline3\n```',
      line2Block: 2,
      selector: 'pre.mu-fenced-code'
    },
    {
      name: 'table group',
      groupMd: '| A | B |\n| --- | --- |\n| r1c1 | r1c2 |',
      line2Block: 2,
      selector: 'table.mu-table'
    },
    {
      name: 'list group',
      groupMd: '- item 1\n- item 2\n- item 3',
      line2Block: 1,
      selector: 'ul.mu-bullet-list'
    },
    {
      name: 'math block',
      groupMd: '$$\na = 1\nb = 2\n$$',
      line2Block: 2,
      selector: 'figure.mu-math-block'
    },
    {
      name: 'html block',
      groupMd: '<div>\n<span>hi</span>\n</div>',
      line2Block: 1,
      selector: 'figure.mu-html-block'
    },
    {
      name: 'callout group',
      groupMd: '> [!NOTE]+ Title\n> body line 1\n> body line 2',
      line2Block: 1,
      selector: 'blockquote.mu-callout'
    }
  ])('keeps $name mounted when scrolling during active IME composition on line 2+', ({ groupMd, line2Block, selector }) => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const tail = Array.from({ length: 120 }, (_, i) => `para ${i}`).join('\n\n')
    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], `${groupMd}\n\n${tail}\n`, {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      viewportHeight: 300
    })

    expect(container.querySelector(selector)).not.toBeNull()
    editor.setSelection({
      anchor: { blockIndex: line2Block, utf16Offset: 1 },
      focus: { blockIndex: line2Block, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    ;(editor as unknown as { _imeBridge: { handleCompositionStart(): void; handleCompositionCancel(): void } })._imeBridge.handleCompositionStart()

    editor.scrollTo(4000)

    expect(container.querySelector(selector)).not.toBeNull()
    ;(editor as unknown as { _imeBridge: { handleCompositionCancel(): void } })._imeBridge.handleCompositionCancel()
  })

  it('syncs .mu-active and DOM selection on single-block undo and redo after caret moves elsewhere', () => {
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], 'hello world\n\nsecond line\n', {
      factory: container.ownerDocument as unknown as Parameters<InkivayaEditor['mount']>[2] extends { factory?: infer F } ? F : never,
      viewportHeight: 400
    })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 5 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection('X')

    // Move caret to another mounted block before undoing
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 6 },
      focus: { blockIndex: 2, utf16Offset: 6 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const p0 = container.querySelector('p[data-block-index="0"]')!
    const p2 = container.querySelector('p[data-block-index="2"]')!
    expect(p2.classList.contains('mu-active')).toBe(true)

    expect(editor.undo()).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 5 })
    expect(p0.classList.contains('mu-active')).toBe(true)
    expect(p2.classList.contains('mu-active')).toBe(false)
    expect(win.getSelection()?.anchorNode?.textContent).toBe('hello world')
    expect(win.getSelection()?.anchorOffset).toBe(5)

    // Move caret away again before redoing
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 3 },
      focus: { blockIndex: 2, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.redo()).toBe(true)
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 6 })
    expect(p0.classList.contains('mu-active')).toBe(true)
    expect(p2.classList.contains('mu-active')).toBe(false)
    expect(win.getSelection()?.anchorNode?.textContent).toBe('helloX world')
    expect(win.getSelection()?.anchorOffset).toBe(6)
  })
})
