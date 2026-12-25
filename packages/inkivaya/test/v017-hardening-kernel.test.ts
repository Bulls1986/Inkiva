import { describe, expect, it } from 'vitest'
import { createFlatTokenBuffer, TokenKind, unpackTokenKind } from '../src/core/parser/flatTokens'
import {
  scanInlineTokens,
  rescanInlineRegion
} from '../src/core/parser/inlineScanner'
import {
  compileAutoReplaceConfig,
  matchAutoReplaceBeforeSpace
} from '../src/core/input/autoReplace'
import { InkivayaEditor } from '../src/view/editorView'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'

function collectKinds(text: string, strictDoubleTildeStrikethrough = false): Array<{ kind: TokenKind; raw: string }> {
  const buf = createFlatTokenBuffer(64)
  scanInlineTokens(text, buf, { strictDoubleTildeStrikethrough })
  const out: Array<{ kind: TokenKind; raw: string }> = []
  for (let i = 0; i < buf.count; i++) {
    const off = i * 4
    out.push({
      kind: unpackTokenKind(buf.data[off]),
      raw: text.slice(buf.data[off + 1], buf.data[off + 2])
    })
  }
  return out
}

describe('v0.17.0 hardening: inlineScanner & delimiterStack', () => {
  it('strictDoubleTilde rejects ~~~foo~~ asymmetric strikethrough', () => {
    const tokens = collectKinds('~~~foo~~', true)
    expect(tokens.some((t) => t.kind === TokenKind.Strike || t.kind === TokenKind.StrikeOpen)).toBe(false)
  })

  it('default mode does not misparse ~~~foo~~~ as Subscript ~foo~', () => {
    const tokens = collectKinds('~~~foo~~~', false)
    expect(tokens.some((t) => t.kind === TokenKind.Sub || t.kind === TokenKind.SubOpen)).toBe(false)
  })

  it('delimiterStack skips origdelims > 2 in default mode so ~~~~ does not poison openersBottom', () => {
    const tokens = collectKinds('~~~~a~b~c~', false)
    // Expect ~b~ to still parse as Sub, while ~~~~ is kept as plain text (never Strike)
    const subs = tokens.filter((t) => t.kind === TokenKind.Sub)
    expect(subs.length).toBeGreaterThanOrEqual(1)
    expect(tokens.some((t) => t.kind === TokenKind.Strike)).toBe(false)
  })

  it('rescanInlineRegion inserting a space inside ~~strike~~ does not leave orphaned StrikeOpen/StrikeClose', () => {
    const prev = '~~strike~~'
    const next = '~ ~strike~~'
    const buf = createFlatTokenBuffer(64)
    scanInlineTokens(prev, buf)
    rescanInlineRegion(prev, next, 1, 1, 2, buf)

    const expected = createFlatTokenBuffer(64)
    scanInlineTokens(next, expected)

    const actualKinds: number[] = []
    for (let i = 0; i < buf.count; i++) actualKinds.push(unpackTokenKind(buf.data[i * 4]))
    const expectedKinds: number[] = []
    for (let i = 0; i < expected.count; i++) expectedKinds.push(unpackTokenKind(expected.data[i * 4]))
    expect(actualKinds).toEqual(expectedKinds)
  })

  it('rescanInlineRegion inserting a space inside ~sub~ matches full rescan', () => {
    const prev = 'H~2~O'
    const next = 'H~ 2~O'
    const buf = createFlatTokenBuffer(64)
    scanInlineTokens(prev, buf)
    rescanInlineRegion(prev, next, 2, 2, 3, buf)

    const expected = createFlatTokenBuffer(64)
    scanInlineTokens(next, expected)

    const actualKinds: number[] = []
    for (let i = 0; i < buf.count; i++) actualKinds.push(unpackTokenKind(buf.data[i * 4]))
    const expectedKinds: number[] = []
    for (let i = 0; i < expected.count; i++) expectedKinds.push(unpackTokenKind(expected.data[i * 4]))
    expect(actualKinds).toEqual(expectedKinds)
  })
})

describe('v0.17.0 hardening: autoReplace boundaries', () => {
  const cfg = compileAutoReplaceConfig(['dash', 'arrow', 'notEqual', 'ellipsis', 'smartQuotes'])

  it('does not replace HTML comment open <!-- with <!—', () => {
    expect(matchAutoReplaceBeforeSpace('<!--', cfg)).toBeNull()
  })

  it('matches backtick run length properly so ``a ` b`` does not suppress replacement afterwards', () => {
    const m = matchAutoReplaceBeforeSpace('``a ` b`` ->', cfg)
    expect(m?.replacement).toBe('→')
  })

  it('does not treat a single currency $5 as opening inline math', () => {
    const m = matchAutoReplaceBeforeSpace('cost $5 ->', cfg)
    expect(m?.replacement).toBe('→')
  })

  it('does not suppress replacement after inline code containing ]( or nested parens in closed link', () => {
    const m1 = matchAutoReplaceBeforeSpace('`a](b` ->', cfg)
    expect(m1?.replacement).toBe('→')
    const m2 = matchAutoReplaceBeforeSpace('[doc](dir/(1)/a.md) ->', cfg)
    expect(m2?.replacement).toBe('→')
  })

  it('converts smart quote after escaped backslash \\\\" and CJK opening punctuation', () => {
    const m1 = matchAutoReplaceBeforeSpace('\\\\"hi', cfg)
    expect(m1?.replacement).toBe('\\\\\u201chi')
    const m2 = matchAutoReplaceBeforeSpace('说："你好"', cfg)
    expect(m2?.replacement).toBe('说：\u201c你好\u201d')
  })

  it('checks word boundary by Unicode code point for surrogate-pair emoji triggers', () => {
    const customCfg = compileAutoReplaceConfig([], [{ id: 'e1', trigger: '😀x', replacement: 'SMILE' }])
    const m = matchAutoReplaceBeforeSpace('a😀x', customCfg)
    expect(m?.replacement).toBe('SMILE')
    // Also verify a word-char trigger preceded by a non-word surrogate-pair emoji matches
    const customCfg2 = compileAutoReplaceConfig([], [{ id: 'e2', trigger: 'ok', replacement: 'OK!' }])
    const m2 = matchAutoReplaceBeforeSpace('😀ok', customCfg2)
    expect(m2?.replacement).toBe('OK!')
  })
})

interface MockEditorEl extends DomElementLike {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  style: Record<string, string>
  addEventListener: (type: string, fn: (ev: unknown) => void, options?: AddEventListenerOptions) => void
  removeEventListener: (type: string, fn: (ev: unknown) => void) => void
  dispatch: (type: string, ev?: unknown) => void
  getBoundingClientRect: () => { top: number; bottom: number; left: number; right: number; width: number; height: number }
  focus: () => void
}

function createEditorMockDom(): { factory: DomFactoryLike; createContainer: () => MockEditorEl } {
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

  const makeEl = (tag: string): MockEditorEl => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const el: MockEditorEl = {
      tagName: tag.toUpperCase(),
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 400,
      style: {},
      get firstChild() {
        return children[0] ?? null
      },
      childNodes: children,
      get textContent() {
        return children.map((c) => ('replaceData' in c ? c.data : (c.textContent ?? ''))).join('')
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
      insertBefore<T extends DomTextLike | DomElementLike>(node: T, ref: DomTextLike | DomElementLike | null): T {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) children.splice(idx, 1)
        return child
      },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type: string, ev: unknown = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn(ev)
      },
      getBoundingClientRect() {
        return { top: 0, bottom: 400, left: 0, right: 800, width: 800, height: 400 }
      },
      focus() {}
    }
    return el
  }

  return {
    factory: { createElement: makeEl, createTextNode: makeText },
    createContainer: () => makeEl('div')
  }
}

describe('v0.17.0 hardening: InkivayaEditor runtime behaviors', () => {
  it('sets data-content-offset on rendered task list items and footnote definitions', () => {
    const dom = createEditorMockDom()
    const container = dom.createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, '- [ ] [doc](https://example.com)\n\n[^1]: [ref](https://example.com)', {
      factory: dom.factory
    })

    const blocks = container.childNodes.filter((n): n is DomElementLike => 'getAttribute' in n)
    const taskBlock = blocks.find((el) => el.getAttribute('data-content-offset') !== null && el.textContent?.includes('doc'))
    const fnBlock = blocks.find((el) => el.getAttribute('data-footnote-id') === '1')
    expect(taskBlock).toBeDefined()
    expect(Number(taskBlock!.getAttribute('data-content-offset'))).toBeGreaterThan(0)
    expect(fnBlock).toBeDefined()
    expect(Number(fnBlock!.getAttribute('data-content-offset'))).toBeGreaterThan(0)
    editor.destroy()
  })

  it('skips auto-replace when typing space inside HtmlBlock while replacing in a normal paragraph', () => {
    const dom = createEditorMockDom()
    const container = dom.createContainer()
    const editor = new InkivayaEditor({
      autoReplaceEnabled: true,
      autoReplaceEnabledPresets: ['dash', 'arrow']
    })
    const initial = '<div>\n--\n</div>\n\n--'
    editor.mount(container as unknown as HTMLElement, initial, {
      factory: dom.factory
    })

    const internal = editor as unknown as {
      handleBeforeInput(inputType: string, data: string | null): boolean
    }
    const readMd = () => {
      const snap = editor.captureSnapshot()
      const md = snap.toMarkdownString()
      snap.release()
      return md
    }
    const setCaretGlobal = (offset: number) => {
      const pos = editor.getSelectionMapper()!.globalToDocPosition(offset)
      editor.setSelection({ anchor: pos, focus: pos, affinity: 'trailing' })
    }

    // Type space right after "--" inside HtmlBlock ("<div>\n--\n</div>")
    const htmlCaretOffset = '<div>\n--'.length
    setCaretGlobal(htmlCaretOffset)
    internal.handleBeforeInput('insertText', ' ')
    expect(readMd()).toContain('<div>\n-- \n</div>')

    // Type space right after "--" inside normal paragraph at the end
    const mdNow = readMd()
    setCaretGlobal(mdNow.length)
    internal.handleBeforeInput('insertText', ' ')
    expect(readMd()).toContain('— ')
    editor.destroy()
  })

  it('bypasses copy/cut for table cells and codeblocks while routing paste through editorView', () => {
    const dom = createEditorMockDom()
    const container = dom.createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container as unknown as HTMLElement, 'Hello world', {
      factory: dom.factory
    })
    const readMd = () => {
      const snap = editor.captureSnapshot()
      const md = snap.toMarkdownString()
      snap.release()
      return md
    }
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      affinity: 'trailing'
    })

    for (const sel of ['.mu-table-cell-content', '.mu-codeblock-content']) {
      const target = {
        closest: (query: string) => (query.includes(sel) ? {} : null)
      }

      let copyPrevented = false
      const copyData = new Map<string, string>()
      container.dispatch('copy', {
        target,
        clipboardData: { setData: (t: string, v: string) => copyData.set(t, v) },
        preventDefault: () => {
          copyPrevented = true
        }
      })
      expect(copyPrevented, `copy should bypass ${sel}`).toBe(false)
      expect(copyData.size, `copy should not hijack clipboard for ${sel}`).toBe(0)

      const beforeCut = readMd()
      let cutPrevented = false
      container.dispatch('cut', {
        target,
        clipboardData: { setData: () => {} },
        preventDefault: () => {
          cutPrevented = true
        }
      })
      expect(cutPrevented, `cut should bypass ${sel}`).toBe(false)
      expect(readMd()).toBe(beforeCut)

      let pastePrevented = false
      container.dispatch('paste', {
        target,
        clipboardData: {
          getData: (t: string) => (t === 'text/plain' ? 'X' : '')
        },
        preventDefault: () => {
          pastePrevented = true
        }
      })
      expect(pastePrevented, `paste should be handled by editor for ${sel}`).toBe(true)
    }

    expect(readMd()).toContain('X')
    editor.destroy()
  })
})
