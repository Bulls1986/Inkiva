import { describe, expect, it, vi } from 'vitest'
import {
  BlockKind,
  DEFAULT_INITIAL_SCAN_BYTES,
  FootnoteRegistry,
  InkivayaEditor,
  LazyBlockScanner,
  LinkRefRegistry,
  PieceBTree
} from '../src/index'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

function createMockDom(): DomFactoryLike {
  const makeText = (initial: string): DomTextLike => {
    const node: DomTextLike = {
      data: initial,
      get length() {
        return node.data.length
      },
      replaceData(offset: number, count: number, data: string) {
        node.data = node.data.slice(0, offset) + data + node.data.slice(offset + count)
      }
    }
    return node
  }

  const makeEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: DomElementLike = {
      tagName: tag.toUpperCase(),
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children
          .map((c) => ('replaceData' in c ? c.data : (c.textContent ?? '')))
          .join('')
      },
      set textContent(val: string | null) {
        children.length = 0
        if (val) children.push(makeText(val))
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
      appendChild<T extends DomTextLike | DomElementLike>(child: T): T {
        children.push(child)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) children.splice(idx, 1)
        return child
      }
    }
    return el
  }

  return {
    createElement: makeEl,
    createTextNode: makeText
  }
}

describe('R5-PR2: Inkivaya scanner, registries, outline sync, and height fixes', () => {
  it('R5-2-1: treats backtick fence lines with backticks in info string as paragraphs (CommonMark §4.5)', () => {
    const md = [
      '```inline code```',
      '',
      '# After Inline',
      '',
      '```foo`bar',
      '',
      '## After FooBar',
      '',
      '~~~til~info',
      'still code',
      '~~~',
      ''
    ].join('\n')

    const tree = PieceBTree.fromText(md)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree)

    expect(scanner.index.getBlock(0).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(2).kind).toBe(BlockKind.Heading)
    expect(scanner.index.getBlock(2).level).toBe(1)
    expect(scanner.index.getBlock(4).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(6).kind).toBe(BlockKind.Heading)
    expect(scanner.index.getBlock(6).level).toBe(2)
    // Tilde fence info string may contain tildes per CommonMark §4.5
    expect(scanner.index.getBlock(8).kind).toBe(BlockKind.Code)
    expect(scanner.index.getBlock(9).kind).toBe(BlockKind.Code)
    expect(scanner.index.getBlock(10).kind).toBe(BlockKind.Code)
  })

  it('R5-2-2: insertTextInBlock respects readOnly, advances incomplete scan cursor, and rescans newlines', () => {
    const dom = createMockDom()
    const roContainer = dom.createElement('div')
    const roEditor = new InkivayaEditor()
    roEditor.mount(roContainer, 'Hello world\n', { factory: dom, viewportHeight: 600 })
    roEditor.setReadOnly(true)
    expect(roEditor.insertTextInBlock(0, 5, ' X')).toBeNull()
    expect(roEditor.getBlockText(0)?.text).toBe('Hello world')
    roEditor.destroy()

    // Large doc with incomplete initial tail scan (>48KB)
    const parts: string[] = ['Intro\n']
    let size = parts[0].length
    while (size < DEFAULT_INITIAL_SCAN_BYTES + 2048) {
      const line = 'Padding paragraph line for lazy scan cursor test.\n'
      parts.push(line)
      size += line.length
    }
    parts.push('## Tail Heading\n')
    const md = parts.join('')

    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: dom, viewportHeight: 600 })
    const internal = editor as unknown as {
      _activeTab: { scanner: LazyBlockScanner; tree: PieceBTree }
    }
    expect(internal._activeTab.scanner.progress.complete).toBe(false)

    const inserted = editor.insertTextInBlock(0, 5, ' inserted\n## Split Heading')
    expect(inserted).not.toBeNull()

    let guard = 0
    while (!internal._activeTab.scanner.progress.complete && guard < 200) {
      internal._activeTab.scanner.scanTailSlice(internal._activeTab.tree, 50, 64 * 1024)
      guard++
    }
    const idx = internal._activeTab.scanner.index
    expect(idx.getBlock(1).kind).toBe(BlockKind.Heading)
    expect(idx.getBlock(1).level).toBe(2)

    const lastHeadingIdx = idx.count - 1
    expect(idx.getBlock(lastHeadingIdx).kind).toBe(BlockKind.Heading)
    expect(editor.getBlockText(lastHeadingIdx)?.text).toBe('## Tail Heading')
    editor.destroy()
  })

  it('R5-2-3: emits outline changes after applyGlobalTextEdit, EditContext commit, and applyBytePatchFromCommand', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# Title\n\nBody\n', { factory: dom, viewportHeight: 600 })
    const listener = vi.fn()
    editor.onOutlineChange(listener)

    // Seed initial outline sync state
    expect(editor.getOutlineSnapshot().map((e) => e.content)).toEqual(['Title'])

    // 1. Regular typing via insertTextAtSelection -> applyGlobalTextEdit
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 7 },
      focus: { blockIndex: 0, utf16Offset: 7 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(' One')
    expect(listener).toHaveBeenCalled()
    expect(editor.getOutlineSnapshot().map((e) => e.content)).toEqual(['Title One'])

    // 2. EditContext commit -> flushEditContextComposition
    listener.mockClear()
    const internal = editor as unknown as {
      _activeTab: unknown
      applyComposingPreviewEdit: (
        tab: unknown,
        startUtf16: number,
        deleteUtf16: number,
        text: string
      ) => void
      flushEditContextComposition: (tab: unknown) => void
      applyBytePatchFromCommand: (patch: {
        byteOffset: number
        deleteLength: number
        insertText: string
      }) => void
    }
    const baseLen = '# Title One'.length
    internal.applyComposingPreviewEdit(internal._activeTab, baseLen, 0, ' Two')
    internal.flushEditContextComposition(internal._activeTab)
    expect(listener).toHaveBeenCalled()
    expect(editor.getOutlineSnapshot().map((e) => e.content)).toEqual(['Title One Two'])

    // 3. applyBytePatchFromCommand
    listener.mockClear()
    internal.applyBytePatchFromCommand({
      byteOffset: 0,
      deleteLength: '# Title One Two'.length,
      insertText: '# Renamed'
    })
    expect(listener).toHaveBeenCalled()
    expect(editor.getOutlineSnapshot().map((e) => e.content)).toEqual(['Renamed'])

    editor.destroy()
  })

  it('R5-2-4: updates, removes, and shifts LinkRefRegistry and FootnoteRegistry during rescanAfterEdit', () => {
    const initial = [
      'Intro',
      '[ref]: https://old.example.com "Old"',
      '[^n1]: footnote body',
      'Tail'
    ].join('\n')
    const tree = PieceBTree.fromText(initial)
    const linkRefs = new LinkRefRegistry()
    const footnotes = new FootnoteRegistry()
    const scanner = new LazyBlockScanner(undefined, { linkRefs, footnotes })
    scanner.scanInitialSync(tree)

    expect(linkRefs.get('ref')?.url).toBe('https://old.example.com')
    expect(footnotes.get('n1')?.blockIndex).toBe(2)

    // 1. Insert text on line 0 above both definitions -> offsets & blockIndex shift
    const prefix = 'Header\n'
    const prefixBytes = new TextEncoder().encode(prefix)
    tree.insertBytes(0, prefixBytes)
    scanner.rescanAfterEdit(tree, { byteOffset: 0, deleteLength: 0, insertBytes: prefixBytes })

    const refStartAfterInsert = prefixBytes.byteLength + new TextEncoder().encode('Intro\n').byteLength
    expect(linkRefs.get('ref')?.byteStart).toBe(refStartAfterInsert)
    expect(footnotes.get('n1')?.blockIndex).toBe(3)

    // 2. Modify link ref URL in place
    const oldLine = '[ref]: https://old.example.com "Old"'
    const newLine = '[ref]: https://new.example.com "New"'
    const oldLineBytes = new TextEncoder().encode(oldLine)
    const newLineBytes = new TextEncoder().encode(newLine)
    tree.replaceBytes(refStartAfterInsert, oldLineBytes.byteLength, newLineBytes)
    scanner.rescanAfterEdit(tree, {
      byteOffset: refStartAfterInsert,
      deleteLength: oldLineBytes.byteLength,
      insertBytes: newLineBytes
    })
    expect(linkRefs.get('ref')?.url).toBe('https://new.example.com')

    // 3. Delete footnote definition -> removed from registry
    const fnEntry = footnotes.get('n1')
    expect(fnEntry).toBeDefined()
    if (!fnEntry) return
    const plain = new TextEncoder().encode('plain text\n')
    const fnOldLen = fnEntry.byteEnd - fnEntry.byteStart
    tree.replaceBytes(fnEntry.byteStart, fnOldLen, plain)
    scanner.rescanAfterEdit(tree, {
      byteOffset: fnEntry.byteStart,
      deleteLength: fnOldLen,
      insertBytes: plain
    })
    expect(footnotes.has('n1')).toBe(false)
  })

  it('R5-2-5: reestimateHeightsForWidth preserves zero height on child rows of mounted grouped blocks', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = ['| A | B |', '| - | - |', '| 1 | 2 |', '', 'Paragraph'].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 600 })

    const internal = editor as unknown as {
      _activeTab: { scanner: LazyBlockScanner }
      reestimateHeightsForWidth: (tab: unknown, width: number) => void
    }
    const idx = internal._activeTab.scanner.index
    // Simulate syncMountedBlockHeights having collapsed table child rows 1 and 2 to 0
    idx.setBlockHeight(0, 96)
    idx.setBlockHeight(1, 0)
    idx.setBlockHeight(2, 0)

    internal.reestimateHeightsForWidth(internal._activeTab, 500)
    expect(idx.getBlockHeight(1)).toBe(0)
    expect(idx.getBlockHeight(2)).toBe(0)
    editor.destroy()
  })

  it('R5-2-6: restricts CommonMark Type 7 HTML blocks while keeping standalone closed anchors single-line', () => {
    const md = [
      '<a href="https://a.com">link</a>',
      'Following paragraph',
      '',
      '<span>note</span>',
      'Still paragraph',
      '',
      'Leading paragraph',
      '<custom-widget>',
      'Also paragraph',
      '',
      '<custom-widget>',
      'Inside html block',
      '',
      '<my-widget data-a="1>2" />',
      'Inside quoted html block',
      '',
      'Paragraph before anchor',
      '<a id="after-p"></a>',
      'Still same flow',
      '',
      '<a href="https://a.com">one</a> and <a href="https://b.com">two</a>',
      'After two anchors',
      '',
      '<a id="sd-01"></a>',
      'Next plain paragraph',
      ''
    ].join('\n')

    const tree = PieceBTree.fromText(md)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree)

    // Standalone single-line paired anchor keeps HtmlBlock contract but closes immediately
    expect(scanner.index.getBlock(0).kind).toBe(BlockKind.HtmlBlock)
    expect(scanner.index.getBlock(1).kind).toBe(BlockKind.Paragraph)
    // Non-anchor inline paired tag stays Paragraph
    expect(scanner.index.getBlock(3).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(4).kind).toBe(BlockKind.Paragraph)
    // Type 7 cannot interrupt a paragraph
    expect(scanner.index.getBlock(6).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(7).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(8).kind).toBe(BlockKind.Paragraph)
    // Standalone complete tags after blank line start Type 7 HTML blocks
    expect(scanner.index.getBlock(10).kind).toBe(BlockKind.HtmlBlock)
    expect(scanner.index.getBlock(11).kind).toBe(BlockKind.HtmlBlock)
    expect(scanner.index.getBlock(13).kind).toBe(BlockKind.HtmlBlock)
    expect(scanner.index.getBlock(14).kind).toBe(BlockKind.HtmlBlock)
    // Standalone anchor after paragraph does not interrupt paragraph
    expect(scanner.index.getBlock(16).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(17).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(18).kind).toBe(BlockKind.Paragraph)
    // Multiple inline anchors on one line stay Paragraph
    expect(scanner.index.getBlock(20).kind).toBe(BlockKind.Paragraph)
    expect(scanner.index.getBlock(21).kind).toBe(BlockKind.Paragraph)
    // Standalone empty anchor stays HtmlBlock without swallowing next paragraph
    expect(scanner.index.getBlock(23).kind).toBe(BlockKind.HtmlBlock)
    expect(scanner.index.getBlock(24).kind).toBe(BlockKind.Paragraph)
  })
})
