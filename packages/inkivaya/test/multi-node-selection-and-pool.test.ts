import { describe, expect, it } from 'vitest'
import { createFlatTokenBuffer, pushFlatToken, TokenFlag, TokenKind } from '../src/core/parser/flatTokens'
import { type DomBlockSlot, type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'
import { type VirtualHighlightDriver, type StaticRangeLike } from '../src/view/highlightLayer'
import { patchBlockTokens, patchPlainTextInPlace } from '../src/view/patchRenderer'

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

  return { createElement: makeEl, createTextNode: makeText }
}

describe('B-3e: multi-node selection/highlight mapping and spanPool tag isolation', () => {
  it('spanPool only recycles <span> elements and never absorbs semantic tags like <strong>/<em>/<code>', () => {
    const dom = createMockDom()
    const rootEl = dom.createElement('p')
    const strongEl = dom.createElement('strong')
    strongEl.appendChild(dom.createTextNode('bold'))
    const spanEl = dom.createElement('span')
    spanEl.appendChild(dom.createTextNode('tok'))
    rootEl.appendChild(strongEl)
    rootEl.appendChild(spanEl)

    const slot: DomBlockSlot = {
      kind: 'paragraph',
      rootEl,
      textNodes: [],
      spanPool: [],
      boundBlockId: 1
    }

    patchPlainTextInPlace(slot, 'boldtok', 'plain', dom)
    expect(slot.spanPool.map((el) => el.tagName)).toEqual(['SPAN'])

    // Also verify patchBlockTokens does not pool non-<span> elements on mismatch rebuild
    const codeEl = dom.createElement('code')
    codeEl.appendChild(dom.createTextNode('x'))
    rootEl.appendChild(codeEl)
    const prevTokens = createFlatTokenBuffer(4)
    const nextTokens = createFlatTokenBuffer(4)
    pushFlatToken(nextTokens, TokenKind.Strong, TokenFlag.None, 0, 0, 4)
    patchBlockTokens(slot, 'plainx', 'bold', prevTokens, nextTokens, dom)
    for (const pooled of slot.spanPool) {
      expect(pooled.tagName).toBe('SPAN')
    }
  })

  it('maps getMountedSegments and CSS.highlights search ranges onto inner text nodes inside formatted <strong>/<code> blocks', () => {
    const dom = createMockDom()
    const store = new Map<string, StaticRangeLike[]>()
    const driver: VirtualHighlightDriver = {
      registry: {
        set(name, highlight) {
          store.set(name, highlight as StaticRangeLike[])
        },
        delete(name) {
          store.delete(name)
        },
        clear() {
          store.clear()
        }
      },
      createHighlight: (ranges) => [...ranges],
      createStaticRange: (init) => init
    }

    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    // "前 **重点** 后 `code`" -> strong text node contains "重点" starting at offset 4
    editor.mount(container, '前 **重点** 后 `code`', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    const pEl = container.firstChild as DomElementLike
    const strongEl = pEl.childNodes.find((n) => !('replaceData' in n) && n.tagName === 'STRONG') as DomElementLike
    const strongTextNode = strongEl.firstChild as DomTextLike
    expect(strongTextNode.data).toBe('重点')

    const mapper = editor.getSelectionMapper()
    expect(mapper).not.toBeNull()
    const posInStrong = mapper?.logicalToDom(0, 5, 'trailing')
    expect(posInStrong?.node).toBe(strongTextNode)
    expect(posInStrong?.offset).toBe(1)

    const codeEl = pEl.childNodes.find((n) => !('replaceData' in n) && n.tagName === 'CODE') as DomElementLike
    const openMarker = codeEl.childNodes[0] as DomElementLike
    const codeTextNode = codeEl.childNodes[1] as DomTextLike
    const closeMarker = codeEl.childNodes[2] as DomElementLike
    expect(openMarker.getAttribute('class')).toBe('mu-syntax-marker mu-inline-code-marker')
    expect(closeMarker.getAttribute('class')).toBe('mu-syntax-marker mu-inline-code-marker')
    const codeStart = '前 **重点** 后 `'.length
    const posInCode = mapper?.logicalToDom(0, codeStart + 2, 'trailing')
    expect(posInCode?.node).toBe(codeTextNode)
    expect(posInCode?.offset).toBe(2)

    // Search hit inside <strong> must create a StaticRange anchored to strongTextNode (not pEl!)
    const handle = editor.search('重点')
    expect(handle.total).toBe(1)
    const activeRanges = store.get('inkivaya-search-active') ?? []
    expect(activeRanges).toHaveLength(1)
    expect(activeRanges[0].startContainer).toBe(strongTextNode)
    expect(activeRanges[0].startOffset).toBe(0)
    expect(activeRanges[0].endContainer).toBe(strongTextNode)
    expect(activeRanges[0].endOffset).toBe(2)

    handle.clear()
    editor.destroy()
  })
})
