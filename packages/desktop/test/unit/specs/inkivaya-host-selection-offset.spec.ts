import { afterEach, describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

describe('InkivayaHostAdapter selection mapping for grouped blocks and content offsets', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('ignores selectionchange inside [data-math-group-end] and [data-html-group-end] so editorView owns line mapping', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const markdown = [
      '# Heading',
      '',
      '<a id="sd-01">',
      '</a>',
      '',
      '$$',
      'a = 1',
      'b = 2',
      '$$',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    const internalEditor = (adapter as unknown as {
      editor: {
        getSelection(): { anchor: { blockIndex: number; utf16Offset: number } } | null
        setSelection: (...args: unknown[]) => void
      }
    }).editor
    const setSelectionSpy = vi.spyOn(internalEditor, 'setSelection')

    // Multi-line HTML block: selectionchange inside [data-html-group-end] must be ignored by adapter
    const htmlCode = container.querySelector('figure.mu-html-block code')!
    const htmlText = htmlCode.firstChild!
    const rHtml = document.createRange()
    rHtml.setStart(htmlText, (htmlText.textContent?.length ?? 1) - 1)
    rHtml.collapse(true)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(rHtml)
    document.dispatchEvent(new Event('selectionchange'))
    expect(setSelectionSpy).not.toHaveBeenCalled()

    // Multi-line Math block: selectionchange inside [data-math-group-end] must be ignored by adapter
    // and editorView's own mapping must land on the closing line (block 8), not group start (block 5).
    const mathSrc = container.querySelector('figure.mu-math-block .mu-math-source')!
    const mathText = mathSrc.firstChild!
    const rMath = document.createRange()
    rMath.setStart(mathText, (mathText.textContent?.length ?? 1) - 1)
    rMath.collapse(true)
    sel.removeAllRanges()
    sel.addRange(rMath)
    document.dispatchEvent(new Event('selectionchange'))
    expect(setSelectionSpy).not.toHaveBeenCalled()
    expect(internalEditor.getSelection()?.anchor.blockIndex).toBe(8)
  })

  it('subtracts data-content-offset and skips contenteditable="false" nodes in findDomPositionInContainer', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const markdown = [
      '- list item',
      '',
      'Before $E=mc^2$ after',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    // List item line "- list item": ch=2 is local offset 0 inside span.mu-paragraph-content ("list item")
    expect(adapter.setCursorByOffset({ anchor: { line: 0, ch: 2 }, focus: { line: 0, ch: 2 } })).toBe(true)
    const listSel = window.getSelection()!
    expect(listSel.anchorNode?.textContent).toBe('list item')
    expect(listSel.anchorOffset).toBe(0)

    // Inject a rendered non-editable KaTeX preview node inside the inline math span
    const mathEl = container.querySelector('.mu-math') as HTMLElement | null
    expect(mathEl).not.toBeNull()
    const preview = document.createElement('span')
    preview.className = 'mu-math-render'
    preview.setAttribute('contenteditable', 'false')
    preview.textContent = 'RENDERED_ONLY'
    mathEl!.appendChild(preview)

    // Line 2: "Before $E=mc^2$ after" -> ch=16 is right inside " after" (offset 1 -> " " before "after")
    // Skipping contenteditable="false" must prevent placing the caret inside "RENDERED_ONLY".
    expect(adapter.setCursorByOffset({ anchor: { line: 2, ch: 16 }, focus: { line: 2, ch: 16 } })).toBe(true)
    const mathSel = window.getSelection()!
    const anchorEl = mathSel.anchorNode?.nodeType === 1
      ? (mathSel.anchorNode as Element)
      : mathSel.anchorNode?.parentElement
    expect(anchorEl?.closest('[contenteditable="false"]')).toBeNull()
    expect(mathSel.anchorNode?.textContent).toBe(' after')
  })

  it('derives math and html menu selection state when caret lands on a non-start line inside [data-math-group-end] / [data-html-group-end]', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const markdown = [
      '# Heading',
      '',
      '$$',
      'a = b',
      '$$',
      '',
      '<div>',
      'hi',
      '</div>',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    // Simulate parity-pg1-menu-state.spec.ts placeCaretIn on figure.mu-math-block
    const mathFigure = container.querySelector('figure.mu-math-block') as HTMLElement
    expect(mathFigure).not.toBeNull()
    const range = document.createRange()
    range.selectNodeContents(mathFigure)
    range.collapse(false)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    mathFigure.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    const mathMenuState = adapter.getMenuSelectionState()
    expect(mathMenuState?.affiliation).toEqual([{ type: 'pre', functionType: 'multiplemath' }])
    expect(mathMenuState?.start.block.functionType).toBe('codeContent')

    // Verify multi-line HTML block non-start line resolves via [data-html-group-end]
    const internalEditor = (adapter as unknown as {
      editor: { setSelection(range: unknown): void }
    }).editor
    internalEditor.setSelection({
      anchor: { blockIndex: 8, utf16Offset: 2 },
      focus: { blockIndex: 8, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    const htmlMenuState = adapter.getMenuSelectionState()
    expect(htmlMenuState?.affiliation).toEqual([{ type: 'pre', functionType: 'html' }])
    expect(htmlMenuState?.start.block.functionType).toBe('codeContent')
  })
})
