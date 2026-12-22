import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'
import { extractHeadingTitle, OutlineIndex } from '../src/core/index/outlineIndex'
import { BlockFlag } from '../src/core/index/blockTree'

class FakeText implements DomTextLike {
  nodeType = 3
  parentNode: FakeEl | null = null
  constructor(public data: string) {}
  get length(): number { return this.data.length }
  get textContent(): string { return this.data }
  set textContent(v: string) { this.data = v }
  replaceData(offset: number, count: number, text: string): void {
    this.data = this.data.slice(0, offset) + text + this.data.slice(offset + count)
  }
}

class FakeEl implements DomElementLike {
  nodeType = 1
  parentNode: FakeEl | null = null
  parentElement: FakeEl | null = null
  children: FakeEl[] = []
  childNodes: Array<FakeEl | FakeText> = []
  attrs = new Map<string, string>()
  style: Record<string, string> = {}

  constructor(public tagName: string) {}
  get firstChild(): FakeEl | FakeText | null { return this.childNodes[0] ?? null }
  get textContent(): string { return this.childNodes.map((c) => c.textContent).join('') }
  set textContent(v: string) {
    this.childNodes = v ? [new FakeText(v)] : []
    this.children = []
  }

  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value) }
  removeAttribute(name: string): void { this.attrs.delete(name) }

  appendChild(child: DomElementLike | DomTextLike): void {
    const c = child as FakeEl | FakeText
    if (c.parentNode) c.parentNode.removeChild(c)
    c.parentNode = this
    if (c instanceof FakeEl) c.parentElement = this
    this.childNodes.push(c)
    if (c instanceof FakeEl) this.children.push(c)
  }

  insertBefore(child: DomElementLike | DomTextLike, ref: DomElementLike | DomTextLike | null): void {
    const c = child as FakeEl | FakeText
    if (c.parentNode) c.parentNode.removeChild(c)
    const idx = ref ? this.childNodes.indexOf(ref as FakeEl | FakeText) : -1
    c.parentNode = this
    if (c instanceof FakeEl) c.parentElement = this
    if (idx === -1) {
      this.childNodes.push(c)
      if (c instanceof FakeEl) this.children.push(c)
    } else {
      this.childNodes.splice(idx, 0, c)
      this.children = this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl)
    }
  }

  removeChild(child: DomElementLike | DomTextLike): void {
    const idx = this.childNodes.indexOf(child as FakeEl | FakeText)
    if (idx !== -1) {
      this.childNodes.splice(idx, 1)
      this.children = this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl)
      const c = child as FakeEl | FakeText
      c.parentNode = null
      if (c instanceof FakeEl) c.parentElement = null
    }
  }
}

const createFactory = (): DomFactoryLike => ({
  createElement: (tag: string) => new FakeEl(tag.toUpperCase()),
  createTextNode: (data: string) => new FakeText(data)
})

function findAll(root: FakeEl, pred: (el: FakeEl) => boolean): FakeEl[] {
  const out: FakeEl[] = []
  const visit = (el: FakeEl): void => {
    if (pred(el)) out.push(el)
    for (const child of el.children) visit(child)
  }
  visit(root)
  return out
}

describe('PR-F7: nested unordered list under task list, safe inline HTML, outline marker stripping', () => {
  it('groups indented unordered items following a task list item with zero literal "- " residue and nesting indent', () => {
    const md = [
      '- [ ] 一级任务',
      '  - 二级无序子项',
      '  - 二级无序子项2',
      ''
    ].join('\n')

    const container = new FakeEl('DIV')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: createFactory(), viewportHeight: 720 })

    const lists = findAll(container, (el) => el.tagName === 'UL')
    expect(lists.length).toBeGreaterThanOrEqual(1)
    const nestedItems = findAll(lists[0], (el) => el.tagName === 'LI')
    expect(nestedItems).toHaveLength(2)
    expect(nestedItems[0].textContent).toBe('二级无序子项')
    expect(nestedItems[1].textContent).toBe('二级无序子项2')
    expect(nestedItems[0].textContent.startsWith('- ')).toBe(false)
    expect(Number(lists[0].getAttribute('data-list-indent-cols'))).toBeGreaterThan(0)

    editor.destroy()
  })

  it('renders allowlisted inline HTML tags safely with syntax markers and escapes non-allowlisted tags', () => {
    const md = [
      'Press <kbd>Cmd</kbd> for H<sub>2</sub>O and x<sup>2</sup> with <mark>hi</mark> <u>u</u> <s>s</s> <small>sm</small>.',
      'Unsafe <script>alert(1)</script> and <img src=x onerror=alert(1)> stay text.',
      ''
    ].join('\n')

    const container = new FakeEl('DIV')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: createFactory(), viewportHeight: 720 })

    expect(findAll(container, (el) => el.tagName === 'KBD')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'SUB')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'SUP')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'MARK')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'U')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'S')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'SMALL')).toHaveLength(1)

    const kbd = findAll(container, (el) => el.tagName === 'KBD')[0]
    expect(kbd.textContent).toBe('<kbd>Cmd</kbd>')
    const markers = findAll(kbd, (el) => el.tagName === 'SPAN' && (el.getAttribute('class') ?? '').includes('mu-syntax-marker'))
    expect(markers.map((m) => m.textContent)).toEqual(['<kbd>', '</kbd>'])

    // Zero XSS tags created
    expect(findAll(container, (el) => el.tagName === 'SCRIPT')).toHaveLength(0)
    expect(findAll(container, (el) => el.tagName === 'IMG')).toHaveLength(0)
    expect(container.textContent).toContain('<script>alert(1)</script>')

    editor.destroy()
  })

  it('renders allowlisted inline HTML tags alongside other Markdown formatting (**bold**, ==highlight==, links, math)', () => {
    const md = [
      '**粗体** ==高亮== <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>、<mark>HTML标记</mark>、H<sub>2</sub>O 与 x<sup>2</sup> 和 [Inkiva](https://inkiva.net) 与 $E=mc^2$。',
      '安全边界：<kbd onclick="evil()">x</kbd> <script>alert(1)</script> 和 <kbd>unclosed `</kbd>`.',
      ''
    ].join('\n')

    const container = new FakeEl('DIV')
    const editor = new InkivayaEditor()
    editor.mount(container, md, { factory: createFactory(), viewportHeight: 720 })

    const kbds = findAll(container, (el) => el.tagName === 'KBD')
    expect(kbds.map((k) => k.textContent)).toEqual(['<kbd>Cmd</kbd>', '<kbd>Shift</kbd>', '<kbd>P</kbd>'])
    const marks = findAll(container, (el) => el.tagName === 'MARK')
    expect(marks.map((m) => m.textContent)).toEqual(['高亮', '<mark>HTML标记</mark>'])
    expect(findAll(container, (el) => el.tagName === 'SUB').map((s) => s.textContent)).toEqual(['<sub>2</sub>'])
    expect(findAll(container, (el) => el.tagName === 'SUP').map((s) => s.textContent)).toEqual(['<sup>2</sup>'])
    expect(findAll(container, (el) => el.tagName === 'STRONG')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'A')).toHaveLength(1)
    // XSS and attribute-bearing tags stay text
    expect(findAll(container, (el) => el.tagName === 'SCRIPT')).toHaveLength(0)
    expect(container.textContent).toContain('<kbd onclick="evil()">x</kbd>')
    // Inline code backtick `</kbd>` must not close unclosed <kbd>
    expect(kbds.some((k) => k.textContent.includes('unclosed'))).toBe(false)

    editor.destroy()
  })

  it('strips inline Markdown markers from outline heading titles in O(L)', () => {
    expect(extractHeadingTitle('# **目标：构建 AI 中台**', BlockFlag.None)).toBe('目标：构建 AI 中台')
    expect(extractHeadingTitle('## __强调__ *斜体* ~~删除~~ ==高亮== `代码` [链接](https://example.com)', BlockFlag.None)).toBe(
      '强调 斜体 删除 高亮 代码 链接'
    )

    const container = new FakeEl('DIV')
    const editor = new InkivayaEditor()
    editor.mount(container, '# **目标：构建 AI 中台**\n\nBody\n', { factory: createFactory(), viewportHeight: 720 })
    const outline = editor.getOutlineSnapshot()
    expect(outline[0]?.content).toBe('目标：构建 AI 中台')
    expect(typeof OutlineIndex).toBe('function')
    editor.destroy()
  })
})
