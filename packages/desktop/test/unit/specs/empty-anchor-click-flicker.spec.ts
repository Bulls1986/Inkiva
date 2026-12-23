import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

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

describe('Empty <a> HTML block click stability (no collapse/flicker)', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it.each([
    '<a href="https://example.com"></a>',
    '<a name="section-1"></a>',
    '<a id="section-1"></a>',
    '<a></a>',
    '<a name="self-closing" />'
  ])('keeps .mu-html-preview visible when clicking standalone empty anchor %s', async(anchorTag) => {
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

    const markdown = `# Title\n\n${anchorTag}\n\nFollowing paragraph\n`
    await adapter.mount(container, markdown, {})

    const figure = container.querySelector('figure.mu-html-block') as HTMLElement | null
    expect(figure).not.toBeNull()
    const preview = figure!.querySelector('.mu-html-preview') as HTMLElement | null
    expect(preview).not.toBeNull()
    const code = preview!.querySelector('code') as HTMLElement | null
    expect(code).not.toBeNull()

    // No sibling .mu-html-container exists in Inkivaya HTML blocks; .mu-html-preview is the sole content.
    expect(figure!.querySelector(':scope > .mu-html-container')).toBeNull()
    expect(window.getComputedStyle(preview!).display).toBe('block')

    let selectionEvents = 0
    const offSelection = adapter.on('selection-change', () => {
      selectionEvents += 1
    })
    cleanups.push(offSelection)

    // Simulate clicking inside the empty anchor HTML block (pointerdown -> selectionchange -> click)
    const textNode = code!.firstChild!
    code!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    const range = document.createRange()
    range.setStart(textNode, Math.min(2, textNode.textContent?.length ?? 0))
    range.collapse(true)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    code!.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(figure!.classList.contains('mu-active')).toBe(true)
    // Regression: blockSyntax.css unconditionally hid .mu-html-preview when .mu-active was set,
    // collapsing the block to 0px mid-click and flashing back on focus/target shift.
    expect(window.getComputedStyle(preview!).display).not.toBe('none')
    expect(selectionEvents).toBeLessThanOrEqual(2)

    // Same invariant when .mu-disable-html-render is set without a .mu-html-container fallback
    figure!.classList.add('mu-disable-html-render')
    expect(window.getComputedStyle(preview!).display).not.toBe('none')

    // Markdown source stays byte-for-byte intact and no executable <a> DOM node was injected
    expect(figure!.querySelector('a')).toBeNull()
    expect(readMarkdown(adapter)).toBe(markdown)
  })

  it('still hides .mu-html-preview when a sibling .mu-html-container editor is present', () => {
    const style = mountEditorStyles()
    const wrapper = document.createElement('div')
    wrapper.className = 'editor-component'
    wrapper.setAttribute('data-inkiva-kernel', 'inkivaya')
    wrapper.innerHTML = [
      '<figure class="mu-html-block mu-active">',
      '  <div class="mu-html-container"></div>',
      '  <div class="mu-html-preview"><div>legacy</div></div>',
      '</figure>'
    ].join('\n')
    document.body.appendChild(wrapper)
    cleanups.push(() => {
      wrapper.remove()
      style.remove()
    })

    const preview = wrapper.querySelector('.mu-html-preview') as HTMLElement
    expect(window.getComputedStyle(preview).display).toBe('none')
  })

  it('keeps inline empty anchors, non-empty HTML anchors, and Markdown links stable without mutating source', async() => {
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
      'Inline empty <a href="https://example.com"></a> and <a></a> text.',
      '',
      '<a href="https://example.com">Non-empty anchor</a>',
      '',
      '[Markdown Link](https://example.com)',
      ''
    ].join('\n')
    await adapter.mount(container, markdown, {})

    const inlineP = container.querySelector('p[data-block-index="0"]') as HTMLElement | null
    expect(inlineP).not.toBeNull()
    inlineP!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(inlineP!.classList.contains('mu-active')).toBe(true)
    expect(inlineP!.textContent).toContain('<a href="https://example.com"></a>')

    const htmlFig = container.querySelector('figure.mu-html-block') as HTMLElement | null
    const htmlPreview = htmlFig?.querySelector('.mu-html-preview') as HTMLElement | null
    expect(htmlFig).not.toBeNull()
    expect(htmlPreview).not.toBeNull()
    adapter.setCursorByOffset({ anchor: { line: 2, ch: 3 }, focus: { line: 2, ch: 3 } })
    expect(htmlFig!.classList.contains('mu-active')).toBe(true)
    expect(window.getComputedStyle(htmlPreview!).display).not.toBe('none')

    const mdLink = container.querySelector('a.mu-link') as HTMLAnchorElement | null
    expect(mdLink).not.toBeNull()
    expect(mdLink!.getAttribute('href')).toBe('https://example.com')
    expect(mdLink!.textContent).toBe('Markdown Link')

    expect(readMarkdown(adapter)).toBe(markdown)
  })
})
