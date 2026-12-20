import { describe, expect, it } from 'vitest'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import { InkivayaEditor } from '../src/view/editorView'
import { type StaticRangeLike, type VirtualHighlightDriver } from '../src/view/highlightLayer'

type Listener = (ev: unknown) => void

function createEventedDom(): {
  factory: DomFactoryLike
  createContainer: () => DomElementLike & {
    scrollTop: number
    addEventListener: (type: string, fn: Listener, options?: AddEventListenerOptions) => void
    removeEventListener: (type: string, fn: Listener, options?: EventListenerOptions | boolean) => void
    listenerOptions: (type: string) => Array<AddEventListenerOptions | undefined>
    dispatch: (type: string, ev?: unknown) => void
    listenerCount: (type: string) => number
  }
} {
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

  const factory: DomFactoryLike = { createElement: makeEl, createTextNode: makeText }

  const createContainer = () => {
    const base = makeEl('div')
    const listeners = new Map<string, Array<{ fn: Listener; options?: AddEventListenerOptions }>>()
    return Object.assign(base, {
      scrollTop: 0,
      addEventListener(type: string, fn: Listener, options?: AddEventListenerOptions) {
        const list = listeners.get(type) ?? []
        list.push({ fn, options })
        listeners.set(type, list)
      },
      removeEventListener(type: string, fn: Listener, options?: EventListenerOptions | boolean) {
        const list = listeners.get(type)
        if (!list) return
        const targetCapture = typeof options === 'boolean' ? options : Boolean(options?.capture)
        const idx = list.findIndex(
          (entry) => entry.fn === fn && Boolean(entry.options?.capture) === targetCapture
        )
        if (idx >= 0) list.splice(idx, 1)
      },
      listenerOptions(type: string) {
        return (listeners.get(type) ?? []).map((entry) => entry.options)
      },
      dispatch(type: string, ev: unknown = {}) {
        for (const entry of [...(listeners.get(type) ?? [])]) {
          entry.fn(ev)
        }
      },
      listenerCount(type: string) {
        return listeners.get(type)?.length ?? 0
      }
    })
  }

  return { factory, createContainer }
}

function createFakeHighlightEnv(): {
  driver: VirtualHighlightDriver
  store: Map<string, StaticRangeLike[]>
} {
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
  return { driver, store }
}

describe('B-3i: regex search and synchronous scroll materialization', () => {
  it('supports regexp search with highlights, case sensitivity, wholeWord, invalid pattern fallback, and zero-width safety', () => {
    const { factory, createContainer } = createEventedDom()
    const { driver, store } = createFakeHighlightEnv()
    const container = createContainer()
    const editor = new InkivayaEditor()
    editor.mount(container, 'apple\nAPRICOT\napricot\nfoo foobar\n', {
      factory,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    // Literal mode must NOT treat regex metacharacters as regex
    expect(editor.search('ap(ple|ricot)').total).toBe(0)

    // Regex case-sensitive (default) matches apple + apricot (2)
    const rxHandle = editor.search('ap(ple|ricot)', { regexp: true })
    expect(rxHandle.total).toBe(2)
    expect(store.get('inkivaya-search-active') ?? []).toHaveLength(1)
    expect(store.get('inkivaya-search-match') ?? []).toHaveLength(1)

    // Regex case-insensitive matches apple + APRICOT + apricot (3)
    expect(editor.search('ap(ple|ricot)', { regexp: true, caseSensitive: false }).total).toBe(3)

    // Whole-word wraps pattern safely
    expect(editor.search('foo', { regexp: true, wholeWord: true }).total).toBe(1)

    // Invalid regex fails softly with 0 matches and clears highlights
    expect(editor.search('ap(ple', { regexp: true }).total).toBe(0)
    expect(store.get('inkivaya-search-active') ?? []).toHaveLength(0)
    expect(store.get('inkivaya-search-match') ?? []).toHaveLength(0)

    // Zero-width / nullable regex terminates without hanging and skips empty matches
    expect(editor.search('^', { regexp: true }).total).toBe(0)
    const nullable = editor.search('foo*', { regexp: true })
    expect(nullable.total).toBe(2)

    rxHandle.clear()
    editor.destroy()
  })

  it('materializes the final block synchronously when container scroll event fires and cleans up on destroy', () => {
    const { factory, createContainer } = createEventedDom()
    const container = createContainer()
    const editor = new InkivayaEditor()

    const lines: string[] = []
    for (let i = 1; i <= 80; i++) {
      lines.push(`Paragraph line ${i}`)
    }
    lines.push('FINAL_SENTINEL_LINE')

    editor.mount(container, lines.join('\n\n'), {
      factory,
      viewportHeight: 240,
      overscanBlocks: 2
    })

    // Initially final block is far outside the viewport window
    const initialTexts = container.childNodes.map((n) => ('replaceData' in n ? n.data : (n.textContent ?? '')))
    expect(initialTexts.some((t) => t.includes('FINAL_SENTINEL_LINE'))).toBe(false)

    // Scroll event must synchronously update tab.scrollTop and mount the final block
    container.scrollTop = 10_000
    container.dispatch('scroll')
    expect(editor.scrollTop).toBe(10_000)

    const afterTexts = container.childNodes.map((n) => ('replaceData' in n ? n.data : (n.textContent ?? '')))
    expect(afterTexts.some((t) => t.includes('FINAL_SENTINEL_LINE'))).toBe(true)

    editor.destroy()
    expect(container.listenerCount('scroll')).toBe(0)
  })

  it('maintains top/bottom virtual spacers on styled containers so full scrollHeight reaches the final block', () => {
    const { factory, createContainer } = createEventedDom()
    const styledFactory: DomFactoryLike = {
      createElement: (tag) => Object.assign(createContainer(), { tagName: tag.toUpperCase(), style: { height: '', flexShrink: '' } }),
      createTextNode: factory.createTextNode
    }
    const container = Object.assign(createContainer(), { style: { height: '' } })
    const editor = new InkivayaEditor()
    const lines = Array.from({ length: 80 }, (_, i) => `Paragraph line ${i + 1}`)
    lines.push('FINAL_SENTINEL_LINE')

    editor.mount(container, lines.join('\n\n'), {
      factory: styledFactory,
      viewportHeight: 240,
      overscanBlocks: 2
    })

    const spacers = () =>
      container.childNodes.filter(
        (n) => !('replaceData' in n) && n.getAttribute('data-inkiva-spacer') !== null
      ) as Array<DomElementLike & { style: { height: string } }>

    const topAtStart = spacers().find((n) => n.getAttribute('data-inkiva-spacer') === 'top')
    const bottomAtStart = spacers().find((n) => n.getAttribute('data-inkiva-spacer') === 'bottom')
    expect(topAtStart?.style.height).toBe('0px')
    expect(Number.parseFloat(bottomAtStart?.style.height ?? '0')).toBeGreaterThan(0)

    container.scrollTop = 10_000
    container.dispatch('scroll')
    const topAtEnd = spacers().find((n) => n.getAttribute('data-inkiva-spacer') === 'top')
    const bottomAtEnd = spacers().find((n) => n.getAttribute('data-inkiva-spacer') === 'bottom')
    expect(Number.parseFloat(topAtEnd?.style.height ?? '0')).toBeGreaterThan(0)
    expect(bottomAtEnd?.style.height).toBe('0px')

    editor.destroy()
    expect(spacers()).toHaveLength(0)
  })

  it('registers the container scroll listener with { passive: true } and removes it on destroy', () => {
    const { factory, createContainer } = createEventedDom()
    const container = createContainer()
    const editor = new InkivayaEditor()

    editor.mount(container, 'hello world', { factory })

    expect(container.listenerCount('scroll')).toBe(1)
    expect(container.listenerOptions('scroll')[0]).toMatchObject({ passive: true })

    editor.destroy()
    expect(container.listenerCount('scroll')).toBe(0)
  })
})
