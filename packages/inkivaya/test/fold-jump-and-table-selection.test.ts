import { afterEach, describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'
import { InkivayaEditor } from '../src/view/editorView'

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

type MountArg = Parameters<InkivayaEditor['mount']>[0]
type FactoryArg = NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory']

describe('Inkivaya fold jump, caret escape, and non-EditContext table selection', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('P1-5: search().jumpTo() expands a collapsed heading range and positions caret on the hit block', () => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const tail = Array.from({ length: 40 }, (_, i) => `body ${i}`).join('\n\n')
    const md = `# Section 1\n\nhidden needle word\n\n# Section 2\n\n${tail}\n`
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 300
    })

    editor.setCollapsedRanges([{ start: 1, end: 4 }])
    editor.scrollTo(1200)
    expect(container.textContent).not.toContain('hidden needle word')

    const handle = editor.search('needle')
    expect(handle.total).toBe(1)
    expect(handle.jumpTo(0)).toBe(true)

    expect(container.textContent).toContain('hidden needle word')
    expect(editor.getSelection()?.focus.blockIndex).toBe(2)
  })

  it('P1-5: search().jumpTo() expands a collapsed Callout before revealing the matching line', () => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const md = '> [!NOTE]- Collapsed\n> secret callout needle\n\nTail\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 400
    })

    const calloutBefore = container.querySelector('blockquote.mu-callout') as HTMLElement
    expect(calloutBefore.classList.contains('mu-callout-collapsed')).toBe(true)

    const handle = editor.search('secret callout needle')
    expect(handle.total).toBe(1)
    expect(handle.jumpTo(0)).toBe(true)

    const calloutAfter = container.querySelector('blockquote.mu-callout') as HTMLElement
    expect(calloutAfter.classList.contains('mu-callout-collapsed')).toBe(false)
    expect((container.querySelector('p[data-block-index="1"]') as HTMLElement).style.display).toBe('')
  })

  it('P1-5: jumpToFootnoteReference() expands a collapsed heading containing the footnote reference', () => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const md = '# Sec\n\nRef here [^fn1].\n\n# Footnotes\n\n[^fn1]: note body\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 400
    })

    editor.setCollapsedRanges([{ start: 1, end: 4 }])
    expect(container.textContent).not.toContain('Ref here')

    ;(editor as unknown as { jumpToFootnoteReference(id: string): void }).jumpToFootnoteReference('fn1')

    expect(container.textContent).toContain('Ref here')
    expect(editor.getSelection()?.focus.blockIndex).toBe(2)
  })

  it('P1-6: setCollapsedRanges() moves a trapped caret out to the heading block', () => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const md = '# H1\n\nBody inside\n\n# H2\n\nOutside\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 400
    })

    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 4 },
      focus: { blockIndex: 2, utf16Offset: 4 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.setCollapsedRanges([{ start: 1, end: 4 }])

    expect(editor.getSelection()?.focus.blockIndex).toBe(0)
    expect(container.querySelector('h1[data-block-index="0"]')?.classList.contains('mu-active')).toBe(true)
  })

  it('P1-6: toggleCalloutFold() moves a trapped caret to the Callout header and refreshes layout heights', () => {
    const { container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const md = '> [!NOTE]+ Title\n> body line\n\nAfter\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 400
    })

    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 3 },
      focus: { blockIndex: 1, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const toggleBtn = container.querySelector('.mu-callout-toggle') as HTMLElement
    let syncHeightsCalls = 0
    const internal = editor as unknown as {
      toggleCalloutFold(idx: number, btn: HTMLElement): void
      syncMountedBlockHeights: (...args: unknown[]) => { changed: boolean; deltaAbove: number; anchorIndex: number }
    }
    const origSync = internal.syncMountedBlockHeights.bind(internal)
    internal.syncMountedBlockHeights = (...args: unknown[]) => {
      syncHeightsCalls += 1
      return origSync(...args)
    }

    internal.toggleCalloutFold(0, toggleBtn)

    expect(editor.getSelection()?.focus.blockIndex).toBe(0)
    expect((container.querySelector('p[data-block-index="1"]') as HTMLElement).style.display).toBe('none')
    expect(syncHeightsCalls).toBeGreaterThanOrEqual(1)
  })

  it('P1-7: syncDomSelection() moves DOM caret into the target table cell in plaintext-only mode', () => {
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    const md = 'Above\n\n| A | B |\n| --- | --- |\n| left | right |\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 400,
      imeMode: 'plaintext-only'
    })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 2 },
      focus: { blockIndex: 0, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(win.getSelection()?.anchorNode?.textContent).toBe('Above')

    // Row 1 (data row "| left | right |"), col 1 ("right"), end of cell
    expect(editor.focusTableCell(2, 1, 1, true)).toBe(true)
    const sel = win.getSelection()
    expect(sel?.anchorNode?.textContent).toBe('right')
    expect(sel?.anchorOffset).toBe(5)
  })

  it('P1-5: search().jumpTo() preserves focus and selection inside an external search input', () => {
    const { win, container, cleanup } = setupDom()
    const editor = new InkivayaEditor()
    const input = win.document.createElement('input')
    input.value = 'apple'
    win.document.body.appendChild(input)
    cleanups.push(() => {
      editor.destroy()
      input.remove()
      cleanup()
    })

    const md = '# Section 1\n\nhidden apple word\n\n# Section 2\n\nTail\n'
    editor.mount(container as unknown as MountArg, md, {
      factory: container.ownerDocument as unknown as FactoryArg,
      viewportHeight: 300
    })

    editor.setCollapsedRanges([{ start: 1, end: 4 }])
    input.focus()
    input.setSelectionRange(0, 5)
    expect(win.document.activeElement).toBe(input)

    const handle = editor.search('apple')
    expect(handle.total).toBe(1)
    expect(handle.jumpTo(0)).toBe(true)

    // Collapsed section still expands and editor model tracks the hit,
    // while DOM focus/selection stays inside the Find input.
    expect(container.textContent).toContain('hidden apple word')
    expect(editor.getSelection()?.focus.blockIndex).toBe(2)
    expect(win.document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(5)
    expect(win.getSelection()?.anchorNode?.textContent ?? '').not.toBe('hidden apple word')
  })
})
