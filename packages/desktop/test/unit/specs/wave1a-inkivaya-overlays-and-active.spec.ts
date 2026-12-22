import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import * as gitGutterLayout from '@/services/git/gitGutterLayout'
import { indexTopLevelMarkdownBlocks } from '@/util/lineNavigation'
import { parseExecutableCodeBlocks } from '@shared/plugins/codeRun/codeBlockParser'

const OVERLAY_DIR = path.resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs'
)

const SIX_OVERLAYS = [
  'CodeBlockRunOverlay.vue',
  'StyleLinterOverlay.vue',
  'EditorEmbedOverlay.vue',
  'EditorAuthorshipOverlay.vue',
  'EditorInlineDiagnosticsOverlay.vue',
  'EditorGutterOverlay.vue'
] as const

describe('Wave 1A: Inkivaya overlay root resolution, block mapping, and grouped block .mu-active', () => {
  it('resolveEditorBlocksRoot prioritizes .mu-container and falls back to Inkivaya scroll root', () => {
    const resolveRoot = (
      gitGutterLayout as unknown as {
        resolveEditorBlocksRoot?: (el: Element) => Element | null
      }
    ).resolveEditorBlocksRoot
    expect(typeof resolveRoot).toBe('function')

    const muyaScroll = document.createElement('div')
    const muContainer = document.createElement('div')
    muContainer.className = 'mu-container'
    muyaScroll.appendChild(muContainer)
    expect(resolveRoot!(muyaScroll)).toBe(muContainer)

    const inkivayaScroll = document.createElement('div')
    inkivayaScroll.setAttribute('data-inkiva-kernel', 'inkivaya')
    expect(resolveRoot!(inkivayaScroll)).toBe(inkivayaScroll)

    const attrOnlyScroll = document.createElement('div')
    const child = document.createElement('p')
    child.setAttribute('data-block-index', '0')
    attrOnlyScroll.appendChild(child)
    expect(resolveRoot!(attrOnlyScroll)).toBe(attrOnlyScroll)

    const emptyScroll = document.createElement('div')
    expect(resolveRoot!(emptyScroll)).toBeNull()
  })

  it('collectMountedBlockElements maps Inkivaya 0-based line ranges back to top-level block indices and skips spacers/blanks', () => {
    const markdown = [
      '# Title',
      '',
      '```python',
      'print("hi")',
      '```',
      '',
      '$$',
      'a = 1',
      'b = 2',
      '$$',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '> [!NOTE] Tip',
      '> line 1',
      '> line 2'
    ].join('\n')

    const { blocks } = indexTopLevelMarkdownBlocks(markdown)

    const root = document.createElement('div')
    root.setAttribute('data-inkiva-kernel', 'inkivaya')

    const spacerTop = document.createElement('div')
    spacerTop.setAttribute('data-inkiva-spacer', 'top')
    root.appendChild(spacerTop)

    const h1 = document.createElement('h1')
    h1.setAttribute('data-block-index', '0')
    h1.setAttribute('data-block-kind', 'heading')
    root.appendChild(h1)

    const blank1 = document.createElement('div')
    blank1.setAttribute('data-block-index', '1')
    blank1.setAttribute('data-block-kind', 'blank')
    root.appendChild(blank1)

    const code = document.createElement('div')
    code.setAttribute('data-block-index', '2')
    code.setAttribute('data-fenced-end', '4')
    root.appendChild(code)

    const blank2 = document.createElement('div')
    blank2.setAttribute('data-block-index', '5')
    blank2.setAttribute('data-block-kind', 'blank')
    root.appendChild(blank2)

    const math = document.createElement('figure')
    math.setAttribute('data-block-index', '6')
    math.setAttribute('data-math-group-end', '9')
    root.appendChild(math)

    const table = document.createElement('table')
    table.setAttribute('data-block-index', '11')
    table.setAttribute('data-table-group-end', '13')
    root.appendChild(table)

    const callout = document.createElement('blockquote')
    callout.setAttribute('data-block-index', '15')
    callout.setAttribute('data-callout-group-end', '17')
    root.appendChild(callout)

    const spacerBottom = document.createElement('div')
    spacerBottom.setAttribute('data-inkiva-spacer', 'bottom')
    root.appendChild(spacerBottom)

    const map = gitGutterLayout.collectMountedBlockElements(root, blocks)
    // Top-level blocks: 0=h1(1), 1=python(3-5), 2=math(7-10), 3=table(12-14), 4=callout(16-18)
    expect(map.get(0)).toBe(h1)
    expect(map.get(1)).toBe(code)
    expect(map.get(2)).toBe(math)
    expect(map.get(3)).toBe(table)
    expect(map.get(4)).toBe(callout)
    expect(map.size).toBe(5)

    // Sparse executable blocks array (CodeBlockRunOverlay) must only match overlapping code block
    const execBlocks = parseExecutableCodeBlocks(markdown)
    expect(execBlocks).toHaveLength(1)
    expect(execBlocks[0]!.blockIndex).toBe(1)
    const execMap = gitGutterLayout.collectMountedBlockElements(root, execBlocks)
    expect(execMap.get(1)).toBe(code)
    expect(execMap.size).toBe(1)
  })

  it('all 6 editor overlays use resolveEditorBlocksRoot and pass blocks instead of hardcoding .mu-container', () => {
    for (const file of SIX_OVERLAYS) {
      const content = fs.readFileSync(path.join(OVERLAY_DIR, file), 'utf8')
      expect(content, `${file} should not hardcode querySelector('.mu-container')`).not.toContain(
        "querySelector('.mu-container')"
      )
      expect(content, `${file} should use resolveEditorBlocksRoot`).toContain(
        'resolveEditorBlocksRoot'
      )
      expect(content, `${file} should pass blocks to collectMountedBlockElements`).toMatch(
        /collectMountedBlockElements\([^,]+,\s*[^)]+\)/
      )
    }
  })

  it('InkivayaHostAdapter keeps .mu-active on math, html, table, and callout groups when editing line 2+', async() => {
    const markdown = [
      '$$',
      'a = 1',
      'b = 2',
      '$$',
      '',
      '<div>',
      '<span>hello</span>',
      '</div>',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '> [!NOTE] Title',
      '> First body',
      '> Second body'
    ].join('\n')

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()

    try {
      await adapter.mount(container, markdown, {})

      const mathEl = container.querySelector('[data-math-group-end]')
      const htmlEl = container.querySelector('[data-html-group-end]')
      const tableEl = container.querySelector('[data-table-group-end]')
      const calloutEl = container.querySelector('[data-callout-group-end]')
      expect(mathEl).not.toBeNull()
      expect(htmlEl).not.toBeNull()
      expect(tableEl).not.toBeNull()
      expect(calloutEl).not.toBeNull()

      // Math: move from opening line (0) to body line (1)
      adapter.setCursorByOffset({ anchor: { line: 0, ch: 1 }, focus: { line: 0, ch: 1 } })
      expect(mathEl!.classList.contains('mu-active')).toBe(true)
      adapter.setCursorByOffset({ anchor: { line: 1, ch: 2 }, focus: { line: 1, ch: 2 } })
      expect(mathEl!.classList.contains('mu-active')).toBe(true)

      // HTML: move from opening line (5) to inner line (6)
      adapter.setCursorByOffset({ anchor: { line: 5, ch: 1 }, focus: { line: 5, ch: 1 } })
      expect(htmlEl!.classList.contains('mu-active')).toBe(true)
      adapter.setCursorByOffset({ anchor: { line: 6, ch: 2 }, focus: { line: 6, ch: 2 } })
      expect(htmlEl!.classList.contains('mu-active')).toBe(true)

      // Table: move from header line (9) to body row (11)
      adapter.setCursorByOffset({ anchor: { line: 9, ch: 1 }, focus: { line: 9, ch: 1 } })
      expect(tableEl!.classList.contains('mu-active')).toBe(true)
      adapter.setCursorByOffset({ anchor: { line: 11, ch: 2 }, focus: { line: 11, ch: 2 } })
      expect(tableEl!.classList.contains('mu-active')).toBe(true)

      // Callout: move from header line (13) to second body line (15)
      adapter.setCursorByOffset({ anchor: { line: 13, ch: 1 }, focus: { line: 13, ch: 1 } })
      expect(calloutEl!.classList.contains('mu-active')).toBe(true)
      adapter.setCursorByOffset({ anchor: { line: 15, ch: 2 }, focus: { line: 15, ch: 2 } })
      expect(calloutEl!.classList.contains('mu-active')).toBe(true)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter preserves data-content-offset when syncing list item selectionchange', async() => {
    const markdown = '# Doc\n\n- one\n- two\n'
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()

    try {
      await adapter.mount(container, markdown, {})
      const liOne = container.querySelector('li[data-block-index="2"]')
      expect(liOne).not.toBeNull()
      const spanOne = liOne!.querySelector('span.mu-paragraph-content')
      expect(spanOne?.textContent).toBe('one')

      const range = document.createRange()
      range.selectNodeContents(spanOne!)
      range.collapse(false)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))

      expect(adapter.getCursorOffset()).toEqual({
        anchor: { line: 2, ch: 5 },
        focus: { line: 2, ch: 5 }
      })
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})
