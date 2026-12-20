import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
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

function collectByTag(root: DomElementLike, tag: string): DomElementLike[] {
  const target = tag.toUpperCase()
  const out: DomElementLike[] = []
  const walk = (el: DomElementLike): void => {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i]
      if (!('replaceData' in child)) {
        if (child.tagName === target) out.push(child)
        walk(child)
      }
    }
  }
  walk(root)
  return out
}

describe('B-3c: Inkivaya inline format DOM rendering (zero innerHTML)', () => {
  it('renders strong, em, inline code, and CJK boundary bold (**"加粗"**) as real semantic elements', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '例子例子**"加粗"**例子例子',
      '',
      '中文**加粗**中文',
      '',
      'Mix *italic* and `code` and ~~strike~~ here.'
    ].join('\n')

    editor.mount(container, md, { factory: dom, viewportHeight: 600, overscanBlocks: 2 })

    const strongs = collectByTag(container, 'STRONG')
    expect(strongs).toHaveLength(2)
    expect(strongs[0].textContent).toContain('加粗')
    expect(strongs[1].textContent).toContain('加粗')

    const ems = collectByTag(container, 'EM')
    expect(ems).toHaveLength(1)
    expect(ems[0].textContent).toContain('italic')

    const codes = collectByTag(container, 'CODE')
    expect(codes).toHaveLength(1)
    expect(codes[0].textContent).toContain('code')

    const dels = collectByTag(container, 'DEL')
    expect(dels).toHaveLength(1)
    expect(dels[0].textContent).toContain('strike')

    // Updating block text dynamically updates inline DOM nodes without stale elements
    editor.setContent('Plain text only.')
    expect(collectByTag(container, 'STRONG')).toHaveLength(0)
    expect((container.firstChild as DomElementLike).textContent).toBe('Plain text only.')

    editor.destroy()
  })
})
