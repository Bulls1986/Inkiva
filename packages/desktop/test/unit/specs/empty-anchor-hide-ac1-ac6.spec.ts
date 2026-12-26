import fs from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import { useEditorStore } from '@/store/editor'
import bus from '@/bus'

const STYLES_DIR = path.resolve(__dirname, '../../../src/renderer/src/assets/styles')
const BLOCK_SYNTAX_CSS = fs.readFileSync(path.join(STYLES_DIR, 'blockSyntax.css'), 'utf8')
const INKIVAYA_SURFACE_CSS = fs.readFileSync(path.join(STYLES_DIR, 'inkivayaSurface.css'), 'utf8')

function mountEditorStyles(): HTMLStyleElement {
  const style = document.createElement('style')
  style.setAttribute('data-test-editor-styles', 'true')
  style.textContent = `${INKIVAYA_SURFACE_CSS}\n${BLOCK_SYNTAX_CSS}`
  document.head.appendChild(style)
  return style
}

function readMarkdown(adapter: InkivayaHostAdapter): string {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('Problem 2B: pure empty <a id/name> anchors hidden (AC-1 to AC-6)', () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.()
    document.body.innerHTML = ''
  })

  it.each([
    ['<a id="sd-01"></a>', 'sd-01'],
    ['<A NAME="sec-2">   </A>', 'sec-2'],
    ['<a id="self-anchor" />', 'self-anchor'],
    ['<a name=\'single-quote\'></a>', 'single-quote']
  ])('AC-1 & AC-3: hides block-level pure anchor %s with zero space and safe data-anchor-id', async(tag, expectedId) => {
    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    const markdown = `# Top\n\n${tag}\n\nFollowing paragraph\n`
    await adapter.mount(container, markdown, {})

    const figure = container.querySelector('figure.mu-html-block') as HTMLElement | null
    expect(figure).not.toBeNull()
    expect(figure!.classList.contains('mu-empty-anchor-block')).toBe(true)
    expect(figure!.getAttribute('data-anchor-id')).toBe(expectedId)
    expect(figure!.getAttribute('aria-hidden')).toBe('true')
    // Must NOT inject raw <a> DOM nodes
    expect(figure!.querySelector('a')).toBeNull()
    // Zero visual box / preview hidden
    const cs = window.getComputedStyle(figure!)
    expect(cs.height).toBe('0px')
    expect(cs.visibility).toBe('hidden')
    const preview = figure!.querySelector('.mu-html-preview') as HTMLElement | null
    if (preview) {
      expect(window.getComputedStyle(preview).display).toBe('none')
    }
    // AC-4: source markdown preserved byte-for-byte
    expect(readMarkdown(adapter)).toBe(markdown)
  })

  it('AC-1: hides inline pure anchors and preserves surrounding text and anchor id', async() => {
    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    const markdown = 'Before <a id="inline-1"></a> middle <A NAME="inline-2" /> after.\n'
    await adapter.mount(container, markdown, {})

    const p = container.querySelector('p[data-block-index="0"]') as HTMLElement | null
    expect(p).not.toBeNull()
    expect(p!.textContent).not.toContain('<a ')
    expect(p!.querySelector('[data-anchor-id="inline-1"]')).not.toBeNull()
    expect(p!.querySelector('[data-anchor-id="inline-2"]')).not.toBeNull()
    expect(p!.querySelector('a')).toBeNull()
    expect(readMarkdown(adapter)).toBe(markdown)
  })

  it('AC-2: never hides non-empty <a>, <a href>, bare <a></a>, or other HTML blocks (PR #602 preserved)', async() => {
    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    const markdown = [
      '<a href="https://example.com"></a>',
      '',
      '<a id="with-href" href=""></a>',
      '',
      '<a></a>',
      '',
      '<a id=""></a>',
      '',
      '<a id="with-text">Visible</a>',
      '',
      '<a id="with-child"><span></span></a>',
      '',
      '<div>content</div>',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    const figures = [...container.querySelectorAll('figure.mu-html-block')]
    expect(figures.length).toBeGreaterThanOrEqual(6)
    for (const fig of figures) {
      expect(fig.classList.contains('mu-empty-anchor-block')).toBe(false)
      const preview = fig.querySelector('.mu-html-preview') as HTMLElement | null
      expect(preview).not.toBeNull()
      expect(window.getComputedStyle(preview!).display).toBe('block')
    }
    expect(readMarkdown(adapter)).toBe(markdown)
  })

  it('AC-3: FORMAT_LINK_CLICK #sd-03 resolves safe [data-anchor-id="sd-03"] element', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    await adapter.mount(container, '[Jump](#sd-03)\n\n<a id="sd-03"></a>\n\n## SD-03\n', {})

    const emitted: Element[] = []
    const onScroll = (el: Element) => { emitted.push(el) }
    bus.on('scroll-to-anchor-element', onScroll)
    cleanups.push(() => bus.off('scroll-to-anchor-element', onScroll))

    const editorStore = useEditorStore()
    editorStore.FORMAT_LINK_CLICK({ data: { href: '#sd-03' }, dirname: '/repo' } as never)

    expect(emitted.length).toBe(1)
    expect(emitted[0].getAttribute('data-anchor-id')).toBe('sd-03')
  })

  it('AC-5: ArrowDown and ArrowUp skip over pure empty anchor blocks smoothly with zero ghost stop', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const markdown = 'Before line\n\n<a id="sd-01"></a>\n\nAfter line\n'
    await adapter.mount(container, markdown, {})

    // Place caret on block 0 ("Before line")
    adapter.setCursorByOffset({ anchor: { line: 0, ch: 2 }, focus: { line: 0, ch: 2 } })

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    const afterDown = adapter.getCursorOffset()
    expect(afterDown?.focus.line).toBe(4)

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    const afterUp = adapter.getCursorOffset()
    expect(afterUp?.focus.line).toBe(0)
  })

  it('P1-1: ArrowDown, ArrowUp, ArrowRight, and typing never land inside or corrupt hidden empty anchors', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    // Case A: ArrowDown across standalone empty anchor into inline-anchor paragraph
    const mdDown = 'ABC\n\n<a id="b"></a>\n\nx<a id="q"></a>y\n'
    await adapter.mount(container, mdDown, {})
    adapter.setCursorByOffset({ anchor: { line: 0, ch: 2 }, focus: { line: 0, ch: 2 } })
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }))
    const afterDown = readMarkdown(adapter)
    expect(afterDown).toContain('<a id="q"></a>')
    expect(afterDown).not.toContain('<Za id="q"></a>')

    // Case B: ArrowUp across standalone empty anchor into inline-anchor paragraph
    const mdUp = 'x<a id="q"></a>y\n\n<a id="b"></a>\n\nABC\n'
    await adapter.mount(container, mdUp, {})
    adapter.setCursorByOffset({ anchor: { line: 4, ch: 2 }, focus: { line: 4, ch: 2 } })
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }))
    const afterUp = readMarkdown(adapter)
    expect(afterUp).toContain('<a id="q"></a>')
    expect(afterUp).not.toContain('<Za id="q"></a>')

    // Case C: Inline ArrowRight skips over hidden empty anchor
    const mdInline = 'x<a id="q"></a>y\n'
    await adapter.mount(container, mdInline, {})
    adapter.setCursorByOffset({ anchor: { line: 0, ch: 1 }, focus: { line: 0, ch: 1 } })
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }))
    const afterRight = readMarkdown(adapter)
    expect(afterRight).toContain('<a id="q"></a>')
    expect(afterRight).not.toContain('<Za id="q"></a>')
  })

  it('P1-2: editor.vue listens to scroll-to-anchor-element and InkivayaHostAdapter reveals unmounted virtualized anchor', async() => {
    const editorVuePath = path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue')
    const editorVueSrc = fs.readFileSync(editorVuePath, 'utf8')
    expect(editorVueSrc).toContain("registerBusHandler('scroll-to-anchor-element'")

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    // Long virtualized document with anchor far below the initial viewport
    const filler = Array.from({ length: 260 }, (_, i) => `Paragraph line number ${i} with enough content to push anchors far below viewport.`).join('\n\n')
    const longMd = `# Start\n\n[Jump](#sd-06)\n\n${filler}\n\n<a id="sd-06"></a>\n\n## End SD-06\n`
    await adapter.mount(container, longMd, {})

    expect(container.querySelector('[data-anchor-id="sd-06"]')).toBeNull()
    expect(typeof adapter.revealAnchorById).toBe('function')
    expect(adapter.revealAnchorById!('sd-06')).toBe(true)
    expect(container.querySelector('[data-anchor-id="sd-06"]')).not.toBeNull()
  })

  it('AC-6: self-contained portable sequence-diagrams sample hides all 6 anchors (sd-01..sd-06) and preserves bytes', async() => {
    const sections = ['sd-01', 'sd-02', 'sd-03', 'sd-04', 'sd-05', 'sd-06'].map(
      (id, idx) => [
        `<a id="${id}"></a>`,
        '',
        `## SD-0${idx + 1} Step ${idx + 1}`,
        '',
        '```mermaid',
        'sequenceDiagram',
        `    participant A as Client${idx + 1}`,
        `    participant B as Server${idx + 1}`,
        `    A->>B: request ${id}`,
        `    B-->>A: response ${id}`,
        '```',
        ''
      ].join('\n')
    )
    const markdown = [
      '# Portable Sequence Diagrams Fixture',
      '',
      'Jump: [SD-03](#sd-03) [SD-06](#sd-06)',
      '',
      ...sections
    ].join('\n')

    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    await adapter.mount(container, markdown, {})

    for (const id of ['sd-01', 'sd-02', 'sd-03', 'sd-04', 'sd-05', 'sd-06']) {
      if (typeof adapter.revealAnchorById === 'function') {
        expect(adapter.revealAnchorById(id)).toBe(true)
      }
      const el = container.querySelector(`figure.mu-html-block.mu-empty-anchor-block[data-anchor-id="${id}"]`) as HTMLElement | null
      expect(el).not.toBeNull()
      expect(el!.querySelector('a')).toBeNull()
      expect(window.getComputedStyle(el!).height).toBe('0px')
      expect(window.getComputedStyle(el!).visibility).toBe('hidden')
    }
    expect(readMarkdown(adapter)).toBe(markdown)
  })

  it('Round-4 P1: DOM selection after y in [a](https://example.org)<a id="q"></a>y inserts Z at raw offset 39', async() => {
    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    const markdown = '[a](https://example.org)<a id="q"></a>y\n'
    await adapter.mount(container, markdown, {})

    const p = container.querySelector('p[data-block-index="0"]') as HTMLElement | null
    expect(p).not.toBeNull()
    const walker = document.createTreeWalker(p!, NodeFilter.SHOW_TEXT)
    let yNode: Text | null = null
    let cur = walker.nextNode()
    while (cur) {
      if ((cur as Text).data === 'y') {
        yNode = cur as Text
        break
      }
      cur = walker.nextNode()
    }
    expect(yNode).not.toBeNull()

    const range = document.createRange()
    range.setStart(yNode!, 1)
    range.collapse(true)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))

    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }))
    expect(readMarkdown(adapter)).toBe('[a](https://example.org)<a id="q"></a>yZ\n')
  })

  it('AC-1 & AC-4: handles consecutive and blank-line-separated pure anchors and preserves bytes after editing another paragraph', async() => {
    const style = mountEditorStyles()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
      style.remove()
    })

    const markdown = [
      'Editable intro',
      '',
      '<a id="m1"></a>',
      '<a name="m2"></a>',
      '',
      '<a id="b1">',
      '',
      '</a>',
      '',
      'Tail paragraph',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    const hiddenAnchors = [...container.querySelectorAll('figure.mu-html-block.mu-empty-anchor-block')]
    expect(hiddenAnchors.length).toBe(2)
    expect(container.querySelector('[data-anchor-id="m1"]')).not.toBeNull()
    expect(container.querySelector('[data-anchor-id="m2"]')).not.toBeNull()
    expect(container.querySelector('[data-anchor-id="b1"]')).not.toBeNull()
    expect(container.querySelector('figure.mu-html-block a')).toBeNull()

    // Edit another paragraph and ensure all pure anchors stay byte-for-byte intact
    const nextDoc = markdown.replace('Editable intro', 'Updated intro')
    expect(adapter.replaceBlockText(0, 'Updated intro', 13)).toBe(true)
    expect(readMarkdown(adapter)).toBe(nextDoc)
    expect(readMarkdown(adapter)).toContain('<a id="m1"></a>\n<a name="m2"></a>')
    expect(readMarkdown(adapter)).toContain('<a id="b1">\n\n</a>')
  })

  it('Round 2 P1-1: DOM caret after y in x<a id="q"></a>y maps to raw offset end for Z, (, CJK, emoji, and code stays visible', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const placeDomCaretAfterY = () => {
      const p = container.querySelector('[data-block-index="0"]') as HTMLElement | null
      expect(p).not.toBeNull()
      const walker = document.createTreeWalker(p!, NodeFilter.SHOW_TEXT)
      let lastText: Text | null = null
      let node = walker.nextNode()
      while (node) {
        lastText = node as Text
        node = walker.nextNode()
      }
      expect(lastText?.data).toBe('y')
      const range = document.createRange()
      range.setStart(lastText!, lastText!.length)
      range.collapse(true)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    }

    // 1. Typing 'Z', '(', '测试', '😀' after visible 'y' via DOM selection
    for (const [typed, expected] of [
      ['Z', 'x<a id="q"></a>yZ\n'],
      ['(', 'x<a id="q"></a>y()\n'],
      ['测试', 'x<a id="q"></a>y测试\n'],
      ['😀', 'x<a id="q"></a>y😀\n']
    ] as const) {
      await adapter.mount(container, 'x<a id="q"></a>y\n', {})
      placeDomCaretAfterY()
      container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: typed, bubbles: true, cancelable: true }))
      expect(readMarkdown(adapter)).toBe(expected)
    }

    // 2. Forced caret strictly inside hidden anchor: auto-pair & multi-char never corrupt anchor
    for (const typed of ['(', '测试', '😀']) {
      await adapter.mount(container, 'x<a id="q"></a>y\n', {})
      adapter.setCursorByOffset({ anchor: { line: 0, ch: 2 }, focus: { line: 0, ch: 2 } })
      container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: typed, bubbles: true, cancelable: true }))
      const md = readMarkdown(adapter)
      expect(md).toContain('<a id="q"></a>')
    }

    // 3. Inline code containing anchor syntax is visible and ArrowRight does NOT skip it
    await adapter.mount(container, '`<a id="q"></a>`\n', {})
    adapter.setCursorByOffset({ anchor: { line: 0, ch: 1 }, focus: { line: 0, ch: 1 } })
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    expect(adapter.getCursorOffset()?.focus.ch).toBe(2)

    // 4. Fenced code block containing anchor syntax is visible and ArrowRight/ArrowLeft do NOT skip it
    await adapter.mount(container, '```html\n<a id="q"></a>\n```\n', {})
    adapter.setCursorByOffset({ anchor: { line: 1, ch: 0 }, focus: { line: 1, ch: 0 } })
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'Z', bubbles: true, cancelable: true }))
    expect(readMarkdown(adapter)).toBe('```html\n<Za id="q"></a>\n```\n')
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    container.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '!', bubbles: true, cancelable: true }))
    expect(readMarkdown(adapter)).toBe('```html\n!<Za id="q"></a>\n```\n')
  })

  it('Round 2 P1-2: revealAnchorById skips inline code examples in 1800-paragraph virtualized doc and hits real anchor', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const topFiller = Array.from({ length: 1800 }, (_, i) => `Top paragraph ${i} filler line.`).join('\n\n')
    const midFiller = Array.from({ length: 1800 }, (_, i) => `Mid paragraph ${i} filler line.`).join('\n\n')
    const longMd = [
      '# Start',
      '',
      topFiller,
      '',
      'Example syntax: `<a id="dup-target"></a>` should never match.',
      '',
      midFiller,
      '',
      '<a id="dup-target"></a>',
      '',
      '## Real Target',
      ''
    ].join('\n')
    await adapter.mount(container, longMd, {})

    expect(adapter.revealAnchorById!('dup-target')).toBe(true)
    const realAnchorEl = container.querySelector('[data-anchor-id="dup-target"]')
    expect(realAnchorEl).not.toBeNull()
    expect(container.textContent).toContain('Real Target')
  })
})
