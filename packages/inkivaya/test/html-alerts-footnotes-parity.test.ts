import { describe, expect, it } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import type { DomElementLike, DomFactoryLike, DomTextLike } from '../src/view/domPool'

type MockEl = DomElementLike & {
  namespaceURI?: string
  addEventListener: (type: string, cb: (ev: unknown) => void) => void
  removeEventListener: (type: string, cb: (ev: unknown) => void) => void
  dispatchClick: () => void
  parentElement: MockEl | null
}

function createMockDom(): DomFactoryLike {
  const listenersByEl = new WeakMap<MockEl, Map<string, Array<(ev: unknown) => void>>>()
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

  const makeEl = (tag: string, namespaceURI?: string): MockEl => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const listeners = new Map<string, Array<(ev: unknown) => void>>()
    const el: MockEl = {
      tagName: namespaceURI ? tag : tag.toUpperCase(),
      namespaceURI,
      parentElement: null,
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
        if (!('replaceData' in child)) {
          ;(child as MockEl).parentElement = el
        }
        children.push(child)
        return child
      },
      insertBefore<T extends DomTextLike | DomElementLike>(
        node: T,
        ref: DomTextLike | DomElementLike | null
      ): T {
        if (!('replaceData' in node)) {
          ;(node as MockEl).parentElement = el
        }
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild<T extends DomTextLike | DomElementLike>(child: T): T {
        const idx = children.indexOf(child)
        if (idx >= 0) {
          children.splice(idx, 1)
          if (!('replaceData' in child)) {
            ;(child as MockEl).parentElement = null
          }
        }
        return child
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
      dispatchClick() {
        let cur: MockEl | null = el
        while (cur) {
          const list = listenersByEl.get(cur)?.get('click')
          if (list) {
            for (const fn of list) {
              fn({ target: el })
            }
          }
          cur = cur.parentElement
        }
      }
    }
    listenersByEl.set(el, listeners)
    return el
  }

  return {
    createElement: (tag: string) => makeEl(tag),
    createElementNS: (ns: string, tag: string) => makeEl(tag, ns),
    createTextNode: makeText
  }
}

function hasClass(el: DomElementLike, token: string): boolean {
  const raw = el.getAttribute('class') ?? ''
  return raw.split(/\s+/).filter(Boolean).includes(token)
}

function findAll(root: DomElementLike, pred: (el: DomElementLike) => boolean): MockEl[] {
  const out: MockEl[] = []
  const walk = (el: DomElementLike): void => {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i]
      if (!('replaceData' in child)) {
        if (pred(child)) out.push(child as MockEl)
        walk(child)
      }
    }
  }
  walk(root)
  return out
}

describe('M3-Stream B-3x: HTML blocks, GFM Alerts/Callouts, Footnotes, and image-safe link scanning', () => {
  it('renders HTML blocks safely as figure.mu-html-block via textContent with zero executable script elements', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '<div>',
      '<script>window.__xss = 1</script>',
      '<span>safe source</span>',
      '</div>',
      '',
      'After html'
    ].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 1200 })

    const figures = findAll(container, (el) => el.tagName === 'FIGURE' && hasClass(el, 'mu-html-block'))
    expect(figures).toHaveLength(1)
    expect(figures[0].getAttribute('data-block-kind')).toBe('html-block')
    expect(figures[0].textContent).toContain('<script>window.__xss = 1</script>')
    expect(figures[0].textContent).toContain('<span>safe source</span>')

    // Zero executable HTML child elements created from raw source
    expect(findAll(figures[0], (el) => el.tagName === 'SCRIPT')).toHaveLength(0)
    expect(findAll(figures[0], (el) => el.tagName === 'SPAN')).toHaveLength(0)

    // In-place edit inside the HTML block updates the rendered figure text
    editor.replaceBlockText(2, '<span>updated source</span>')
    const updatedFigs = findAll(container, (el) => el.tagName === 'FIGURE' && hasClass(el, 'mu-html-block'))
    expect(updatedFigs).toHaveLength(1)
    expect(updatedFigs[0].textContent).toContain('<span>updated source</span>')

    // Replacing opening <div> leaves <script>...</script> as a still-safe HTML block (zero executable <script> nodes)
    editor.replaceBlockText(0, 'Plain paragraph')
    expect(findAll(container, (el) => el.tagName === 'P' && el.textContent === 'Plain paragraph')).toHaveLength(1)
    expect(findAll(container, (el) => el.tagName === 'SCRIPT')).toHaveLength(0)

    // Demoting a single-line HTML block removes figure.mu-html-block cleanly
    const singleDom = createMockDom()
    const singleContainer = singleDom.createElement('div')
    const singleEditor = new InkivayaEditor()
    singleEditor.mount(singleContainer, '<div>single</div>\n\nTail', { factory: singleDom, viewportHeight: 800 })
    expect(findAll(singleContainer, (el) => el.tagName === 'FIGURE' && hasClass(el, 'mu-html-block'))).toHaveLength(1)
    singleEditor.replaceBlockText(0, 'Demoted html')
    expect(findAll(singleContainer, (el) => el.tagName === 'FIGURE' && hasClass(el, 'mu-html-block'))).toHaveLength(0)
    expect(findAll(singleContainer, (el) => el.tagName === 'P' && el.textContent === 'Demoted html')).toHaveLength(1)
    singleEditor.destroy()

    editor.destroy()
  })

  it('renders 5 GitHub Alerts with SVG icons and toggles collapsible Callouts without mutating Markdown bytes', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '> [!note]',
      '> Blue note body.',
      '',
      '> [!TiP]',
      '> Green tip body.',
      '',
      '> [!IMPORTANT]',
      '> Purple important body.',
      '',
      '> [!warning]',
      '> Amber warning body.',
      '',
      '> [!CAUTION]',
      '> Red caution body.',
      '',
      '> [!TIP]+ Expanded Callout',
      '> Default open body.',
      '',
      '> [!WARNING]- Collapsed Callout',
      '> Default collapsed body.'
    ].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 1600 })

    for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
      const alerts = findAll(
        container,
        (el) => el.tagName === 'BLOCKQUOTE' && hasClass(el, 'mu-alert') && hasClass(el, `mu-alert-${kind}`)
      )
      expect(alerts.length).toBeGreaterThanOrEqual(1)
      const icons = findAll(
        alerts[0],
        (el) => el.tagName.toLowerCase() === 'svg' && hasClass(el, 'markdown-alert-icon')
      )
      expect(icons).toHaveLength(1)
      expect(icons[0].namespaceURI).toBe('http://www.w3.org/2000/svg')
    }

    const expandedCallout = findAll(
      container,
      (el) =>
        el.tagName === 'BLOCKQUOTE' &&
        hasClass(el, 'mu-callout') &&
        el.getAttribute('data-callout-fold') === 'expanded'
    )
    expect(expandedCallout).toHaveLength(1)
    expect(hasClass(expandedCallout[0], 'mu-callout-collapsed')).toBe(false)
    expect(expandedCallout[0].textContent).toContain('Expanded Callout')
    expect(expandedCallout[0].textContent).toContain('Default open body.')

    const collapsedCallout = findAll(
      container,
      (el) =>
        el.tagName === 'BLOCKQUOTE' &&
        hasClass(el, 'mu-callout') &&
        el.getAttribute('data-callout-fold') === 'collapsed'
    )
    expect(collapsedCallout).toHaveLength(1)
    expect(hasClass(collapsedCallout[0], 'mu-callout-collapsed')).toBe(true)
    expect(collapsedCallout[0].textContent).toContain('Default collapsed body.')

    const snapBefore = editor.captureSnapshot()
    const mdBefore = snapBefore.toMarkdownString()
    snapBefore.release()
    const versionBefore = editor.getDocVersion()
    const toggleBtn = findAll(collapsedCallout[0], (el) => hasClass(el, 'mu-callout-toggle'))[0]
    expect(toggleBtn).toBeDefined()
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')

    // Expand via click — must NOT mutate raw Markdown or docVersion
    toggleBtn.dispatchClick()
    expect(hasClass(collapsedCallout[0], 'mu-callout-collapsed')).toBe(false)
    expect(collapsedCallout[0].getAttribute('data-callout-fold')).toBe('collapsed')
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
    const snapAfter = editor.captureSnapshot()
    expect(snapAfter.toMarkdownString()).toBe(mdBefore)
    snapAfter.release()
    expect(editor.getDocVersion()).toBe(versionBefore)

    // Collapse back via click
    toggleBtn.dispatchClick()
    expect(hasClass(collapsedCallout[0], 'mu-callout-collapsed')).toBe(true)
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')

    // Editing a body line inside the alert refreshes content cleanly
    editor.replaceBlockText(1, '> Updated note body.')
    const noteAlert = findAll(
      container,
      (el) => el.tagName === 'BLOCKQUOTE' && hasClass(el, 'mu-alert-note')
    )[0]
    expect(noteAlert.textContent).toContain('Updated note body.')

    editor.destroy()
  })

  it('renders footnote definitions with backlink jump and inline footnote references while skipping code spans/fences', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = [
      '# Title',
      '',
      'Lead ref[^9], named[^rfc-2119], second[^2], code literal `[^99]`.',
      '',
      '```md',
      'Keep [^9] inside code',
      '```',
      '',
      '[^2]: Second definition.',
      '',
      '[^9]: First appeared definition.',
      '',
      '[^rfc-2119]: Named RFC stays intact.'
    ].join('\n')
    editor.mount(container, md, { factory: dom, viewportHeight: 1600 })

    const ref9 = findAll(
      container,
      (el) => el.tagName === 'SUP' && el.getAttribute('id') === 'noteref-9' && hasClass(el, 'mu-inline-footnote-identifier')
    )
    expect(ref9).toHaveLength(1)
    expect(ref9[0].textContent).toBe('9')

    const refNamed = findAll(
      container,
      (el) => el.tagName === 'SUP' && el.getAttribute('id') === 'noteref-rfc-2119' && hasClass(el, 'mu-inline-footnote-identifier')
    )
    expect(refNamed).toHaveLength(1)

    // Code literal [^99] must NOT become a footnote sup
    expect(findAll(container, (el) => el.getAttribute('id') === 'noteref-99')).toHaveLength(0)

    const def9 = findAll(
      container,
      (el) => el.tagName === 'FIGURE' && hasClass(el, 'mu-footnote') && (el.textContent ?? '').includes('First appeared definition.')
    )
    expect(def9).toHaveLength(1)
    expect(def9[0].getAttribute('data-footnote-id')).toBe('9')
    expect(findAll(def9[0], (el) => hasClass(el, 'mu-footnote-input'))[0]?.textContent).toBe('9')

    const backlink = findAll(def9[0], (el) => el.tagName === 'I' && hasClass(el, 'mu-footnote-backlink'))[0]
    expect(backlink).toBeDefined()

    // Move selection away from block 2 first, then click backlink to prove jump
    editor.setSelection({
      anchor: { blockIndex: 10, utf16Offset: 0 },
      focus: { blockIndex: 10, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    backlink.dispatchClick()
    expect(editor.getSelection()?.focus.blockIndex).toBe(2)

    editor.destroy()
  })

  it('skips image syntax ![alt](url) in appendTextWithSafeLinks while preserving real safe links', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const md = 'Image ![logo](https://inkiva.net/logo.png) and [docs](https://inkiva.net) and [bad](javascript:alert(1)).'
    editor.mount(container, md, { factory: dom, viewportHeight: 800 })

    const links = findAll(container, (el) => el.tagName === 'A' && hasClass(el, 'mu-link'))
    expect(links).toHaveLength(1)
    expect(links[0].textContent).toBe('docs')
    expect(links[0].getAttribute('href')).toBe('https://inkiva.net')
    expect(container.textContent).toContain('![logo](https://inkiva.net/logo.png)')
    expect(container.textContent).toContain('[bad](javascript:alert(1))')

    editor.destroy()
  })
})
