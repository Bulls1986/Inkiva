import { describe, expect, it } from 'vitest'
import {
  DELIM_CAN_CLOSE,
  DELIM_CAN_OPEN,
  DelimiterStack,
  InkivayaEditor,
  TOKEN_STRIDE,
  TokenKind,
  createFlatTokenBuffer,
  renderCommonMarkToHtml,
  rescanInlineRegion,
  scanInlineTokens,
  unpackTokenKind
} from '../src/index'

interface MockNode {
  nodeType: number
  tagName?: string
  data?: string
  textContent: string
  parentNode: MockNode | null
  childNodes: MockNode[]
  attributes: Map<string, string>
  style: Record<string, string>
  className: string
  firstChild: MockNode | null
  lastChild: MockNode | null
  nextSibling: MockNode | null
  previousSibling: MockNode | null
  isConnected: boolean
  appendChild(child: MockNode): MockNode
  insertBefore(child: MockNode, ref: MockNode | null): MockNode
  removeChild(child: MockNode): MockNode
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  removeAttribute(name: string): void
  replaceData?(offset: number, count: number, data: string): void
  addEventListener?(): void
  removeEventListener?(): void
  querySelectorAll?(): MockNode[]
  querySelector?(): MockNode | null
  closest?(): MockNode | null
}

function createMockNode(tagName: string | null, text = ''): MockNode {
  const node: MockNode = {
    nodeType: tagName === null ? 3 : 1,
    ...(tagName !== null ? { tagName: tagName.toUpperCase() } : {}),
    textContent: text,
    parentNode: null,
    childNodes: [],
    attributes: new Map(),
    style: {},
    className: '',
    isConnected: true,
    get firstChild() {
      return this.childNodes[0] ?? null
    },
    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] ?? null
    },
    get nextSibling() {
      if (!this.parentNode) return null
      const idx = this.parentNode.childNodes.indexOf(this)
      return idx >= 0 && idx + 1 < this.parentNode.childNodes.length
        ? this.parentNode.childNodes[idx + 1]
        : null
    },
    get previousSibling() {
      if (!this.parentNode) return null
      const idx = this.parentNode.childNodes.indexOf(this)
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null
    },
    appendChild(child: MockNode) {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = this
      this.childNodes.push(child)
      return child
    },
    insertBefore(child: MockNode, ref: MockNode | null) {
      if (!ref) return this.appendChild(child)
      if (child.parentNode) child.parentNode.removeChild(child)
      const idx = this.childNodes.indexOf(ref)
      if (idx === -1) return this.appendChild(child)
      child.parentNode = this
      this.childNodes.splice(idx, 0, child)
      return child
    },
    removeChild(child: MockNode) {
      const idx = this.childNodes.indexOf(child)
      if (idx !== -1) this.childNodes.splice(idx, 1)
      child.parentNode = null
      return child
    },
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value)
      if (name === 'class') this.className = value
    },
    getAttribute(name: string) {
      return this.attributes.get(name) ?? null
    },
    removeAttribute(name: string) {
      this.attributes.delete(name)
      if (name === 'class') this.className = ''
    },
    querySelectorAll() {
      return []
    },
    querySelector() {
      return null
    },
    closest() {
      return null
    }
  }
  if (tagName === null) {
    Object.defineProperty(node, 'data', {
      get() {
        return node.textContent
      },
      set(val: string) {
        node.textContent = val
      }
    })
    node.replaceData = (offset: number, count: number, data: string) => {
      node.textContent =
        node.textContent.slice(0, offset) + data + node.textContent.slice(offset + count)
    }
  }
  return node
}

function createMockFactory() {
  return {
    createElement: (tag: string) => createMockNode(tag) as unknown as HTMLElement,
    createTextNode: (text: string) => createMockNode(null, text) as unknown as Text
  }
}

function mountEditor(initial: string, opts?: ConstructorParameters<typeof InkivayaEditor>[0]) {
  const container = createMockNode('div')
  const editor = new InkivayaEditor(opts)
  editor.mount(container as unknown as HTMLElement, initial, {
    factory: createMockFactory(),
    viewportHeight: 600,
    imeMode: 'plaintext-only'
  })
  return { editor, container }
}

function readMarkdown(editor: InkivayaEditor): string {
  const snap = editor.captureSnapshot()
  const md = snap.toMarkdownString()
  snap.release()
  return md
}

function typeText(editor: InkivayaEditor, text: string): void {
  const internal = editor as unknown as {
    handleBeforeInput(inputType: string, data: string | null): boolean
  }
  for (const ch of text) {
    internal.handleBeforeInput('insertText', ch)
  }
}

function countTags(node: MockNode, tagUpper: string): number {
  let count = node.tagName === tagUpper ? 1 : 0
  for (const child of node.childNodes) {
    count += countTags(child, tagUpper)
  }
  return count
}

describe('BL-139 strictDoubleTildeStrikethrough', () => {
  it('keeps single tildes as plain text in CommonMark/GFM parser when enabled', () => {
    expect(renderCommonMarkToHtml('3~5天到6~8天', { strictDoubleTildeStrikethrough: true })).toBe(
      '<p>3~5天到6~8天</p>\n'
    )
    expect(renderCommonMarkToHtml('~100~', { strictDoubleTildeStrikethrough: true })).toBe(
      '<p>~100~</p>\n'
    )
    expect(renderCommonMarkToHtml('~~deleted~~', { strictDoubleTildeStrikethrough: true })).toBe(
      '<p><del>deleted</del></p>\n'
    )
    // Default false preserves existing GFM single-tilde strikethrough behavior
    expect(renderCommonMarkToHtml('~deleted~')).toBe('<p><del>deleted</del></p>\n')
  })

  it('skips single-tilde pairs in DelimiterStack when strictDoubleTildeStrikethrough is enabled', () => {
    const stack = new DelimiterStack()
    stack.push(0x7e, 1, 0, DELIM_CAN_OPEN)
    stack.push(0x7e, 1, 4, DELIM_CAN_CLOSE)
    stack.push(0x7e, 2, 10, DELIM_CAN_OPEN)
    stack.push(0x7e, 2, 15, DELIM_CAN_CLOSE)

    const out = { data: new Uint32Array(25), count: 0 }
    const count = stack.processEmphasis(0, out, { strictDoubleTildeStrikethrough: true })
    expect(count).toBe(1)
    expect(out.data[0]).toBe(10)
    expect(out.data[1]).toBe(12)
  })

  it('suppresses single-tilde subscript scanning in inlineScanner and rescanInlineRegion when enabled', () => {
    const text = '3~5天到6~8天 ~~del~~'
    const buf = createFlatTokenBuffer(32)
    scanInlineTokens(text, buf, { strictDoubleTildeStrikethrough: true })
    const kinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      kinds.push(unpackTokenKind(buf.data[i * TOKEN_STRIDE]))
    }
    expect(kinds).not.toContain(TokenKind.Sub)
    expect(kinds).toContain(TokenKind.Strike)

    // Default keeps Sub token behavior intact
    scanInlineTokens('3~5天到6~8天', buf)
    const defaultKinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      defaultKinds.push(unpackTokenKind(buf.data[i * TOKEN_STRIDE]))
    }
    expect(defaultKinds).toContain(TokenKind.Sub)

    // rescanInlineRegion preserves option (both fast-shift and delimiter-touching fallback)
    scanInlineTokens(text, buf, { strictDoubleTildeStrikethrough: true })
    const nextText = 'a3~5天到6~8天 ~~del~~'
    rescanInlineRegion(text, nextText, 0, 0, 1, buf, { strictDoubleTildeStrikethrough: true })
    const rescannedKinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      rescannedKinds.push(unpackTokenKind(buf.data[i * TOKEN_STRIDE]))
    }
    expect(rescannedKinds).not.toContain(TokenKind.Sub)

    rescanInlineRegion(nextText, 'a3~5天~ ~~del~~', 5, 11, 6, buf, {
      strictDoubleTildeStrikethrough: true
    })
    const fallbackKinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      fallbackKinds.push(unpackTokenKind(buf.data[i * TOKEN_STRIDE]))
    }
    expect(fallbackKinds).not.toContain(TokenKind.Sub)
    expect(fallbackKinds).toContain(TokenKind.Strike)
  })

  it('updates rendered DOM in InkivayaEditor when toggling strictDoubleTildeStrikethrough', () => {
    const { editor, container } = mountEditor('3~5天到6~8天', {
      strictDoubleTildeStrikethrough: true
    })
    expect(countTags(container, 'SUB')).toBe(0)

    editor.setOptions({ strictDoubleTildeStrikethrough: false })
    expect(countTags(container, 'SUB')).toBe(1)

    editor.setOptions({ strictDoubleTildeStrikethrough: true })
    expect(countTags(container, 'SUB')).toBe(0)
  })
})

describe('BL-137 smart typography auto-replace', () => {
  it('stays completely disabled by default (BL-018 fidelity)', () => {
    const { editor } = mountEditor('')
    typeText(editor, 'a -> b -- c != d ... ')
    expect(readMarkdown(editor)).toBe('a -> b -- c != d ... ')
  })

  it('replaces built-in presets on space when enabled', () => {
    const { editor } = mountEditor('', { autoReplaceEnabled: true })
    typeText(editor, '--> ')
    expect(readMarkdown(editor)).toBe('→ ')

    typeText(editor, '-> ')
    expect(readMarkdown(editor)).toBe('→ → ')

    typeText(editor, '-- ')
    expect(readMarkdown(editor)).toBe('→ → — ')

    typeText(editor, '!= ')
    expect(readMarkdown(editor)).toBe('→ → — ≠ ')

    typeText(editor, '... ')
    expect(readMarkdown(editor)).toBe('→ → — ≠ … ')

    typeText(editor, '"hi" ')
    expect(readMarkdown(editor)).toBe('→ → — ≠ … “hi” ')

    const { editor: quoteEditor } = mountEditor('', {
      autoReplaceEnabled: true,
      autoPairQuote: false
    })
    typeText(quoteEditor, '"hi" don\'t ')
    expect(readMarkdown(quoteEditor)).toBe('“hi” don’t ')
  })

  it('supports disabling individual presets and adding custom rules', () => {
    const { editor } = mountEditor('', {
      autoReplaceEnabled: true,
      autoReplaceEnabledPresets: ['arrow'],
      customAutoReplaceRules: [
        { id: 'c1', trigger: '(c)', replacement: '©' },
        { id: 'c2', trigger: 'tm', replacement: '™' }
      ]
    })
    typeText(editor, '-- -> (c) tm html ')
    expect(readMarkdown(editor)).toBe('-- → © ™ html ')
  })

  it('does not mangle thematic break triple dashes', () => {
    const { editor } = mountEditor('', { autoReplaceEnabled: true })
    typeText(editor, '--- ')
    expect(readMarkdown(editor)).toBe('--- ')
  })

  it('isolates replacement in undo stack and reverts to original ASCII on single Undo or immediate Backspace', () => {
    const { editor } = mountEditor('', { autoReplaceEnabled: true })
    typeText(editor, '-> ')
    expect(readMarkdown(editor)).toBe('→ ')

    // Single Undo restores original ASCII trigger before replacement
    expect(editor.undo()).toBe(true)
    expect(readMarkdown(editor)).toBe('->')

    // Redo/new case: immediate Backspace reverts to original ASCII in one step
    const { editor: e2 } = mountEditor('', { autoReplaceEnabled: true })
    typeText(e2, '!= ')
    expect(readMarkdown(e2)).toBe('≠ ')
    expect(e2.handleKeyDown({ key: 'Backspace' })).toBe(true)
    expect(readMarkdown(e2)).toBe('!=')
  })

  it('skips code blocks, inline code, math blocks, inline math, YAML frontmatter, URLs, and IME composing', () => {
    const { editor: codeBlock } = mountEditor('```js\n\n```', { autoReplaceEnabled: true })
    codeBlock.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 0 },
      focus: { blockIndex: 1, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    typeText(codeBlock, 'a != b -> ')
    expect(readMarkdown(codeBlock)).toContain('a != b -> ')

    const { editor: inlineCode } = mountEditor('', { autoReplaceEnabled: true })
    typeText(inlineCode, '`a -> b ')
    expect(readMarkdown(inlineCode)).toBe('`a -> b ')

    const { editor: inlineMath } = mountEditor('', { autoReplaceEnabled: true })
    typeText(inlineMath, '$a != b ')
    expect(readMarkdown(inlineMath)).toBe('$a != b $')

    const { editor: mathBlock } = mountEditor('$$\n\n$$', { autoReplaceEnabled: true })
    mathBlock.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 0 },
      focus: { blockIndex: 1, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    typeText(mathBlock, 'a != b ')
    expect(readMarkdown(mathBlock)).toContain('a != b ')

    const { editor: fm } = mountEditor('---\ntitle: \n---', { autoReplaceEnabled: true })
    fm.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 7 },
      focus: { blockIndex: 1, utf16Offset: 7 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    typeText(fm, 'a -> b ')
    expect(readMarkdown(fm)).toContain('title: a -> b ')

    const { editor: urlEditor } = mountEditor('', { autoReplaceEnabled: true })
    typeText(urlEditor, 'https://example.com/a->b ')
    expect(readMarkdown(urlEditor)).toBe('https://example.com/a->b ')

    const { editor: linkTarget } = mountEditor('', { autoReplaceEnabled: true })
    typeText(linkTarget, '[x](https://a.com/a-- ')
    expect(readMarkdown(linkTarget)).toBe('[x](https://a.com/a-- )')

    const { editor: imeEditor } = mountEditor('', { autoReplaceEnabled: true })
    typeText(imeEditor, '->')
    const internalIme = imeEditor as unknown as {
      _imeBridge: { isComposing: boolean } | null
      handleBeforeInput(inputType: string, data: string | null): boolean
    }
    const prevBridge = internalIme._imeBridge
    internalIme._imeBridge = { isComposing: true }
    internalIme.handleBeforeInput('insertText', ' ')
    internalIme._imeBridge = prevBridge
    expect(readMarkdown(imeEditor)).toBe('-> ')
  })
})
