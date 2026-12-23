import { describe, expect, it } from 'vitest'
import {
  BlockKind,
  InkivayaEditor,
  createPastePreprocessor,
  renderCommonMarkToHtml,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src/index'
import {
  escapeTableCellText,
  locateTableCellAtOffset,
  parseTableCellRanges,
  parseTableCells
} from '../src/view/tableOps'

function createMockDom(): {
  factory: DomFactoryLike
  createElement: (tag: string) => DomElementLike
} {
  const createTextNode = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset: number, count: number, text: string) {
        node.data = node.data.slice(0, offset) + text + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createElement = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const childNodes: Array<DomElementLike | DomTextLike> = []
    let _scrollTop = 0

    const el: DomElementLike & {
      addEventListener(type: string, cb: (ev: unknown) => void): void
      removeEventListener(type: string, cb: (ev: unknown) => void): void
      dispatch(type: string, ev?: unknown): void
      parentElement: DomElementLike | null
    } = {
      tagName: tag.toUpperCase(),
      childNodes,
      parentElement: null,
      get firstChild() {
        return childNodes[0] ?? null
      },
      get textContent() {
        return childNodes.map((c) => ('replaceData' in c ? c.data : (c.textContent ?? ''))).join('')
      },
      set textContent(v: string | null) {
        childNodes.length = 0
        if (v !== null && v !== '') childNodes.push(createTextNode(v))
      },
      get scrollTop() {
        return _scrollTop
      },
      set scrollTop(v: number) {
        _scrollTop = v
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value)
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name: string) {
        attrs.delete(name)
      },
      appendChild(child: DomElementLike | DomTextLike) {
        const prevIdx = childNodes.indexOf(child)
        if (prevIdx >= 0) childNodes.splice(prevIdx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = el
        }
        childNodes.push(child)
      },
      insertBefore(child: DomElementLike | DomTextLike, ref: DomElementLike | DomTextLike | null) {
        const prevIdx = childNodes.indexOf(child)
        if (prevIdx >= 0) childNodes.splice(prevIdx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = el
        }
        if (!ref) {
          childNodes.push(child)
          return
        }
        const idx = childNodes.indexOf(ref)
        if (idx >= 0) childNodes.splice(idx, 0, child)
        else childNodes.push(child)
      },
      removeChild(child: DomElementLike | DomTextLike) {
        const idx = childNodes.indexOf(child)
        if (idx >= 0) childNodes.splice(idx, 1)
        if (!('replaceData' in child)) {
          ;(child as { parentElement?: DomElementLike | null }).parentElement = null
        }
      },
      addEventListener(type: string, cb: (ev: unknown) => void) {
        const list = listeners.get(type) ?? []
        list.push(cb)
        listeners.set(type, list)
      },
      removeEventListener(type: string, cb: (ev: unknown) => void) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(cb)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type: string, ev?: unknown) {
        for (const cb of listeners.get(type) ?? []) cb(ev)
      },
      focus() {}
    }
    return el
  }

  return { factory: { createElement, createTextNode }, createElement }
}

describe('Inkivaya paste table safety, HTML->MD conversion, escaped pipes, and URL/blank-line normalization', () => {
  const prep = createPastePreprocessor()

  it('P0-1: converts multiline plain text and unescaped pipes into safe GFM table cell content', () => {
    const res = prep.process({
      plainText: 'line1\r\nline2|x\nline3\\|y\nline4\\\\|z',
      lineEnding: '\r\n',
      targetBlockKind: BlockKind.Table
    })
    expect(res.sourceKind).toBe('plain')
    expect(res.markdown).toBe('line1<br>line2\\|x<br>line3\\|y<br>line4\\\\\\|z')
  })

  it('P0-1: keeps GFM table structure intact when pasting multiline plain text into a single cell via editor.paste()', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '| h1 | h2 |\n| --- | --- |\n|  | v2 |', {
      factory: dom.factory,
      viewportHeight: 800,
      overscanBlocks: 20,
      imeMode: 'plaintext-only'
    })

    expect(editor.focusTableCell(0, 1, 0)).toBe(true)
    const pasted = editor.paste({ plainText: 'line1\nline2|bar' })
    expect(pasted?.markdown).toBe('line1<br>line2\\|bar')

    const info = editor.getTableInfo(0)
    expect(info?.rows).toBe(2)
    expect(info?.cols).toBe(2)
    expect(info?.cells[1][0]).toBe('line1<br>line2|bar')
    expect(editor.getBlockText(2)?.text).toBe('| line1<br>line2\\|bar | v2 |')

    editor.destroy()
  })

  it('P0-2: converts HTML <table> with <br>, <p>, <div>, pipes, and ragged rows without corrupting GFM table', () => {
    const html = [
      '<table>',
      '<tr><th>Col A</th><th>Col B</th><th>Col C</th></tr>',
      '<tr><td><p>P1</p><p>P2</p></td><td>a|b<br>c</td></tr>',
      '<tr><td><div>D1</div><div>D2</div></td><td>x\\|y</td><td>ok</td></tr>',
      '</table>'
    ].join('')

    const res = prep.process({
      plainText: 'fallback',
      html,
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })

    expect(res.sourceKind).toBe('html-converted')
    expect(res.markdown).toBe(
      [
        '| Col A | Col B | Col C |',
        '| --- | --- | --- |',
        '| P1<br>P2 | a\\|b<br>c |  |',
        '| D1<br>D2 | x\\|y | ok |'
      ].join('\n')
    )
  })

  it('P0-2: does not emit Markdown inline formatting markers inside <pre> or <code>', () => {
    const html = [
      '<pre><code><b>const</b> <em>x</em> = 1;<br><del>old</del> <a href="https://example.com">link</a></code></pre>',
      '<p>Inline <code><b>foo</b> <em>bar</em> <del>baz</del></code> done</p>'
    ].join('')

    const res = prep.process({
      plainText: 'fallback',
      html,
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })

    expect(res.markdown).toContain('```\nconst x = 1;\nold link\n```')
    expect(res.markdown).not.toContain('**const**')
    expect(res.markdown).not.toContain('*x*')
    expect(res.markdown).not.toContain('~~old~~')
    expect(res.markdown).not.toContain('[link](')
    expect(res.markdown).toContain('`foo bar baz`')
  })

  it('P1-4: treats even preceding backslashes before | as real GFM table column delimiters', () => {
    expect(escapeTableCellText('a|b')).toBe('a\\|b')
    expect(escapeTableCellText('a\\|b')).toBe('a\\|b')
    expect(escapeTableCellText('a\\\\|b')).toBe('a\\\\\\|b')

    expect(parseTableCells('| a \\\\| b |')).toEqual(['a \\\\', 'b'])
    expect(parseTableCells('| a \\\\|')).toEqual(['a \\\\'])
    expect(parseTableCells('| a \\\\\\| b |')).toEqual(['a \\\\| b'])
    expect(parseTableCells('| a \\| b |')).toEqual(['a | b'])

    const line = '| a \\\\| b |'
    const ranges = parseTableCellRanges(line)
    expect(ranges.map((r) => r.text)).toEqual(['a \\\\', 'b'])
    expect(locateTableCellAtOffset(line, line.indexOf('b'))).toBe(1)

    const trailingLine = '| a \\\\|'
    expect(parseTableCellRanges(trailingLine).map((r) => r.text)).toEqual(['a \\\\'])

    const html = renderCommonMarkToHtml('| H1 | H2 |\n| --- | --- |\n| a \\\\| b |', { gfm: true })
    expect(html).toContain('<td>a \\</td>')
    expect(html).toContain('<td>b</td>')
  })

  it('P2-9: wraps link and image URLs containing spaces or parentheses in <...> and collapses 4+ newlines', () => {
    const html = [
      '<p><a href="https://en.wikipedia.org/wiki/Foo_(bar)">wiki</a></p>',
      '<p><br><br><br><br><img src="https://example.com/my image (1).png" alt="pic"></p>',
      '<p><a href="https://example.com/doc with spaces.pdf">doc</a></p>'
    ].join('')

    const res = prep.process({
      plainText: 'fallback',
      html,
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })

    expect(res.markdown).toContain('[wiki](<https://en.wikipedia.org/wiki/Foo_(bar)>)')
    expect(res.markdown).toContain('![pic](<https://example.com/my image (1).png>)')
    expect(res.markdown).toContain('[doc](<https://example.com/doc with spaces.pdf>)')
    expect(res.markdown).not.toContain('\n\n\n')
  })
})
