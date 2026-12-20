import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'

class FakeEl {
  tagName: string
  attrs = new Map<string, string>()
  children: Array<FakeEl | FakeText> = []
  parentElement: FakeEl | null = null
  style: Record<string, string> = {}
  scrollTop = 0
  clientHeight = 800
  scrollHeight = 800

  constructor(tag: string) {
    this.tagName = tag.toUpperCase()
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  get textContent(): string {
    return this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join('')
  }

  set textContent(value: string) {
    this.children = value ? [new FakeText(value)] : []
  }

  get childNodes(): Array<FakeEl | FakeText> {
    return this.children
  }

  get firstChild(): FakeEl | FakeText | null {
    return this.children[0] ?? null
  }

  appendChild<T extends FakeEl | FakeText>(node: T): T {
    if (node instanceof FakeEl) node.parentElement = this
    this.children.push(node)
    return node
  }

  insertBefore<T extends FakeEl | FakeText>(node: T, ref: FakeEl | FakeText | null): T {
    if (node instanceof FakeEl) node.parentElement = this
    const idx = ref ? this.children.indexOf(ref) : -1
    if (idx >= 0) this.children.splice(idx, 0, node)
    else this.children.push(node)
    return node
  }

  removeChild<T extends FakeEl | FakeText>(node: T): T {
    const idx = this.children.indexOf(node)
    if (idx >= 0) this.children.splice(idx, 1)
    if (node instanceof FakeEl) node.parentElement = null
    return node
  }

  remove(): void {
    if (!this.parentElement) return
    this.parentElement.removeChild(this)
  }

  addEventListener(): void {}

  removeEventListener(): void {}

  focus(): void {}

  blur(): void {}

  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (el: FakeEl): void => {
      for (const ch of el.children) {
        if (ch instanceof FakeEl) {
          if (sel === 'a.mu-link' && ch.tagName === 'A' && (ch.getAttribute('class') ?? '').split(/\s+/).includes('mu-link')) {
            out.push(ch)
          }
          walk(ch)
        }
      }
    }
    walk(this)
    return out
  }
}

class FakeText {
  data: string

  constructor(data: string) {
    this.data = data
  }

  get length(): number {
    return this.data.length
  }

  replaceData(offset: number, count: number, replacement: string): void {
    this.data = this.data.slice(0, offset) + replacement + this.data.slice(offset + count)
  }
}

const createFactory = () => ({
  createElement: (tag: string) => new FakeEl(tag) as unknown as HTMLElement,
  createTextNode: (data: string) => new FakeText(data) as unknown as Text
})

describe('M4-Wave 4B: link data-raw, unsupported protocol link DOM, and safety', () => {
  it('emits data-raw on safe anchor links alongside href and logical range', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '[go](#my-section)\n', { factory: createFactory() })
    const links = container.querySelectorAll('a.mu-link')
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('#my-section')
    expect(links[0].getAttribute('data-raw')).toBe('[go](#my-section)')
    editor.destroy()
  })

  it('renders unsupported custom protocol link as a.mu-link with data-raw-href and NO executable href', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(
      container as unknown as HTMLElement,
      '[sambesi://localhost/node/11164](sambesi://localhost/node/11164)\n',
      { factory: createFactory() }
    )
    const links = container.querySelectorAll('a.mu-link')
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBeNull()
    expect(links[0].getAttribute('data-raw-href')).toBe('sambesi://localhost/node/11164')
    expect(links[0].getAttribute('data-raw')).toBe('[sambesi://localhost/node/11164](sambesi://localhost/node/11164)')
    editor.destroy()
  })

  it('keeps javascript: links non-executable (no href attribute)', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '[bad](javascript:alert(1))\n', { factory: createFactory() })
    const links = container.querySelectorAll('a.mu-link')
    for (const link of links) {
      expect(link.getAttribute('href')).toBeNull()
    }
    editor.destroy()
  })

  it('unwraps <ol>/<ul groupEl> when replacing an ordered list with a task list item', () => {
    const container = new FakeEl('div')
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '1. item\n', { factory: createFactory() })
    expect(container.children.some((c) => c instanceof FakeEl && c.tagName === 'OL')).toBe(true)

    const mapper = editor.getSelectionMapper()
    const total = editor.getDocumentUtf16Length()
    editor.setSelection({
      anchor: mapper!.globalToDocPosition(0),
      focus: mapper!.globalToDocPosition(total),
      isCollapsed: false,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection('- [ ] task\n', { isolate: true })

    expect(container.children.some((c) => c instanceof FakeEl && c.tagName === 'OL')).toBe(false)
    expect(
      container.children.some(
        (c) => c instanceof FakeEl && (c.getAttribute('class') ?? '').includes('mu-task-list-item')
      )
    ).toBe(true)
    editor.destroy()
  })
})
