import { describe, expect, it } from 'vitest'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'

function createSimpleDom() {
  const createText = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset, count, next) {
        node.data = node.data.slice(0, offset) + next + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: DomElementLike = {
      tagName: tag.toUpperCase(),
      get textContent() {
        return children.map((c) => ('data' in c ? c.data : c.textContent ?? '')).join('')
      },
      set textContent(val) {
        children.length = 0
        if (val) children.push(createText(val))
      },
      get firstChild() {
        return children[0] ?? null
      },
      get childNodes() {
        return children
      },
      setAttribute(name, value) {
        attrs.set(name, value)
      },
      getAttribute(name) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name) {
        attrs.delete(name)
      },
      appendChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        children.push(child)
        return child
      },
      insertBefore(node, ref) {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        if (!ref) {
          children.push(node)
        } else {
          const idx = children.indexOf(ref)
          if (idx === -1) children.push(node)
          else children.splice(idx, 0, node)
        }
        return node
      },
      removeChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        return child
      }
    }
    return el
  }

  const factory: DomFactoryLike = {
    createElement: createEl,
    createTextNode: createText
  }
  return { factory, createEl }
}

describe('InkivayaEditor heading semantic levels (H1-H6)', () => {
  it('sets matching data-heading-level and aria-level for H1-H6 and clears them on non-headings', () => {
    const dom = createSimpleDom()
    const container = dom.createEl('div')
    const editor = new InkivayaEditor()
    const md = [
      '# H1 title',
      '',
      '## H2 title',
      '',
      '### H3 title',
      '',
      '#### H4 title',
      '',
      '##### H5 title',
      '',
      '###### H6 title',
      '',
      'Plain paragraph'
    ].join('\n')

    editor.mount(container, md, { factory: dom.factory, viewportHeight: 1200 })

    const children = Array.from(container.childNodes)
    const headings = children.filter(
      (node): node is DomElementLike =>
        'getAttribute' in node && node.getAttribute('data-block-kind') === 'heading'
    )
    expect(headings.length).toBe(6)

    for (let i = 0; i < 6; i++) {
      const expected = String(i + 1)
      expect(headings[i].getAttribute('data-heading-level')).toBe(expected)
      expect(headings[i].getAttribute('aria-level')).toBe(expected)
    }

    const paragraphs = children.filter(
      (node): node is DomElementLike =>
        'getAttribute' in node && node.getAttribute('data-block-kind') === 'paragraph'
    )
    expect(paragraphs.length).toBeGreaterThanOrEqual(1)
    for (const p of paragraphs) {
      expect(p.getAttribute('data-heading-level')).toBeNull()
      expect(p.getAttribute('aria-level')).toBeNull()
    }

    // Demoting H2 -> paragraph must clear both attributes
    editor.replaceBlockText(2, 'Now plain text')
    const afterNodes = Array.from(container.childNodes)
    const demoted = afterNodes.find(
      (node): node is DomElementLike =>
        'getAttribute' in node && node.getAttribute('data-block-index') === '2'
    )
    expect(demoted?.getAttribute('data-block-kind')).toBe('paragraph')
    expect(demoted?.getAttribute('data-heading-level')).toBeNull()
    expect(demoted?.getAttribute('aria-level')).toBeNull()

    editor.destroy()
  })
})
