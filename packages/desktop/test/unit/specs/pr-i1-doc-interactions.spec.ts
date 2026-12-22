import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachInkivayaDiagramTools, type InkivayaDiagramToolsHandle } from '@/editor/inkivayaDiagramTools'
import { attachInkivayaFloatTools, type InkivayaFloatToolsHandle } from '@/editor/inkivayaFloatTools'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const popupSpy = vi.fn()
const appendedItems: Array<Record<string, unknown>> = []

vi.mock('electron', () => {
  class MockMenuItem {
    options: Record<string, unknown>
    constructor(options: Record<string, unknown>) {
      this.options = options
    }
  }
  class MockMenu {
    append(item: MockMenuItem) {
      appendedItems.push(item.options)
    }

    popup(opts: unknown) {
      popupSpy(opts)
    }
  }
  return { Menu: MockMenu, MenuItem: MockMenuItem }
})

vi.mock('../../../src/main/i18n', () => ({
  t: (key: string) => key
}))

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

const makeFencedCodeBlock = (lang: string, body: string, idx = 0): HTMLElement => {
  const pre = document.createElement('pre')
  pre.className = 'mu-code-block mu-fenced-code'
  pre.setAttribute('data-block-index', String(idx))
  pre.setAttribute('data-code-lang', lang)
  const langSpan = document.createElement('span')
  langSpan.className = 'mu-language-input'
  langSpan.textContent = lang
  const code = document.createElement('code')
  code.className = 'mu-code'
  const bodySpan = document.createElement('span')
  bodySpan.className = 'mu-codeblock-content'
  bodySpan.setAttribute('data-code-body', 'true')
  bodySpan.textContent = body
  code.appendChild(bodySpan)
  pre.append(langSpan, code)
  return pre
}

describe('PR-I1: document interaction regressions (TDD)', () => {
  let adapter: InkivayaHostAdapter | null = null
  let floatHandle: InkivayaFloatToolsHandle | null = null
  let diagramHandle: InkivayaDiagramToolsHandle | null = null
  let container: HTMLDivElement | null = null

  afterEach(() => {
    floatHandle?.dispose()
    floatHandle = null
    diagramHandle?.dispose()
    diagramHandle = null
    adapter?.destroy()
    adapter = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
    popupSpy.mockReset()
    appendedItems.length = 0
  })

  it('P0-1: shows editor context menu for EditContext (canEditRichly=false) and decouples Copy from canCut', async() => {
    const { showEditorContextMenu } = await import('../../../src/main/contextMenu/editor')
    const win = {} as never

    // EditContext reports isEditable=true, inputFieldType='none', canEditRichly=false
    showEditorContextMenu(
      win,
      {},
      {
        isEditable: true,
        inputFieldType: 'none',
        selectionText: 'selected text',
        editFlags: {
          canCut: false,
          canCopy: true,
          canPaste: true,
          canEditRichly: false
        },
        x: 120,
        y: 240
      },
      false
    )

    expect(popupSpy).toHaveBeenCalledTimes(1)
    expect(popupSpy).toHaveBeenCalledWith({ window: win, x: 120, y: 240 })

    const copyItem = appendedItems.find((item) => item.id === 'copyMenuItem')
    const cutItem = appendedItems.find((item) => item.id === 'cutMenuItem')
    const copyAsItem = appendedItems.find((item) => item.id === 'copyAsMenuItem')
    const transformItem = appendedItems.find((item) => item.id === 'transformTextMenuItem')
    expect(copyItem?.enabled).toBe(true)
    expect(copyAsItem?.enabled).toBe(true)
    expect(cutItem?.enabled).toBe(false)
    expect(transformItem?.enabled).toBe(false)

    // Plain <input>/<textarea> must still be excluded
    popupSpy.mockReset()
    showEditorContextMenu(
      win,
      {},
      {
        isEditable: true,
        inputFieldType: 'plainText',
        selectionText: 'search query',
        editFlags: {
          canCut: true,
          canCopy: true,
          canPaste: true,
          canEditRichly: false
        },
        x: 10,
        y: 20
      },
      false
    )
    expect(popupSpy).not.toHaveBeenCalled()
  })

  it('P1-4: footnote popover Go to reveals offscreen definition and clamps left inside viewport', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const filler = Array.from({ length: 120 }, (_, i) => `Paragraph line ${i} for scroll depth.`).join('\n\n')
    const md = ['Lead ref[^offscreen] near right edge.', '', filler, '', '[^offscreen]: Offscreen definition body text.'].join('\n')

    adapter = new InkivayaHostAdapter()
    adapter.mount(container, md, { readOnly: false })
    const revealSpy = vi.spyOn(adapter.surface, 'revealBlock')

    floatHandle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    const origInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true })
    try {
      const ref = container.querySelector('sup.mu-inline-footnote-identifier') as HTMLElement
      expect(ref).toBeTruthy()
      ref.getBoundingClientRect = () => ({
        left: 860,
        right: 876,
        top: 100,
        bottom: 118,
        width: 16,
        height: 18,
        x: 860,
        y: 100,
        toJSON: () => ({})
      })

      ref.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const wrapper = document.querySelector('.mu-float-wrapper.mu-footnote-tool-container') as HTMLElement | null
      expect(wrapper).not.toBeNull()

      // Footnote card is up to 340px wide; right edge at 900 - 12 = 888 => left <= 548
      const parsedLeft = Number.parseFloat(wrapper?.style.left || '9999')
      expect(parsedLeft).toBeLessThanOrEqual(900 - 340 - 12)

      // Offscreen footnote definition should not be mounted initially
      const mountedDefsBefore = Array.from(container.querySelectorAll('figure.mu-footnote')).filter((el) =>
        el.textContent?.includes('Offscreen definition body text')
      )
      expect(mountedDefsBefore.length).toBe(0)

      const goToBtn = wrapper?.querySelector('a.btn') as HTMLElement | null
      expect(goToBtn?.textContent).toBe('Go to')
      goToBtn?.click()

      expect(revealSpy).toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, configurable: true })
    }
  })

  it('P1-5: slash menu triggers under stale DOM selection via kernel block selection and replaces exact block atomically', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const md = [
      '```js',
      'const a = 1',
      'const b = 2',
      '```',
      '',
      '/',
      '',
      '/'
    ].join('\n')

    adapter = new InkivayaHostAdapter()
    adapter.mount(container, md, { readOnly: false })

    // Place kernel caret on the SECOND '/' block (not the first '/')
    const editor = adapter.getInkivayaEditor()
    expect(editor).not.toBeNull()
    if (!editor) return
    const count = editor.getBlockCount()
    let secondSlashIdx = -1
    let seen = 0
    for (let i = 0; i < count; i++) {
      if (editor.getBlockText(i)?.text === '/') {
        seen += 1
        if (seen === 2) {
          secondSlashIdx = i
          break
        }
      }
    }
    expect(secondSlashIdx).toBeGreaterThan(0)
    editor.setSelection({
      anchor: { blockIndex: secondSlashIdx, utf16Offset: 1 },
      focus: { blockIndex: secondSlashIdx, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    // Simulate EditContext where document.getSelection() is cleared/stale
    window.getSelection()?.removeAllRanges()

    floatHandle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    container.dispatchEvent(new KeyboardEvent('keyup', { key: '/', bubbles: true }))
    const heading2 = document.querySelector('.mu-quick-insert [data-label="atx-heading 2"]') as HTMLElement | null
    expect(heading2).not.toBeNull()

    heading2?.click()

    const updated = readMarkdown(adapter)
    // First '/' MUST remain intact; only second '/' becomes '## '
    expect(updated).toBe([
      '```js',
      'const a = 1',
      'const b = 2',
      '```',
      '',
      '/',
      '',
      '## '
    ].join('\n'))

    adapter.undo()
    expect(readMarkdown(adapter)).toBe(md)
  })

  it('P2-7: double-clicking a rendered Mermaid or PlantUML preview emits diagram-zoom through InkivayaHostAdapter', async() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '```mermaid\ngraph TD\nA --> B\n```', { readOnly: false })

    const zoomEvents: Array<{ src?: string; alt?: string; diagramType?: string }> = []
    adapter.on('diagram-zoom', (payload) => {
      zoomEvents.push(payload as { src?: string; alt?: string; diagramType?: string })
    })

    // Mount a second diagram block inside the same container for clean controlled SVG test
    container.appendChild(makeFencedCodeBlock('mermaid', 'graph LR\nX --> Y', 99))
    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80"/></svg>'
    })

    await vi.waitFor(() => {
      expect(container?.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const preview = container.querySelector('.mu-diagram-preview') as HTMLElement
    preview.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))

    expect(zoomEvents.length).toBe(1)
    expect(zoomEvents[0].src).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
    expect(zoomEvents[0].diagramType).toBe('mermaid')

    // PlantUML double-click zoom
    zoomEvents.length = 0
    const pumlBlock = makeFencedCodeBlock('plantuml', '@startuml\nA -> B\n@enduml', 100)
    container.appendChild(pumlBlock)
    diagramHandle.refresh()

    await vi.waitFor(() => {
      expect(pumlBlock.querySelector('.mu-diagram-preview img')).not.toBeNull()
    })
    const pumlPreview = pumlBlock.querySelector('.mu-diagram-preview') as HTMLElement
    pumlPreview.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))

    expect(zoomEvents.length).toBe(1)
    expect(zoomEvents[0].src).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\//)
    expect(zoomEvents[0].diagramType).toBe('plantuml')
  })
})
