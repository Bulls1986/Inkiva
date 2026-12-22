import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { attachInkivayaTableTools } from '@/editor/inkivayaTableTools'
import { attachInkivayaMathTools } from '@/editor/inkivayaMathTools'
import { attachInkivayaImageTools } from '@/editor/inkivayaImageTools'

const createStubHost = (markdown = ''): EditorHostPort => ({
  kernel: 'inkivaya',
  captureSnapshot: () => ({
    docVersion: 1,
    toUtf8Chunks: function * () {},
    toMarkdownString: () => markdown,
    release: () => {}
  }),
  replaceContent: () => {},
  on: () => () => {}
}) as unknown as EditorHostPort

describe('PR-S2: scroll safety for table math, concurrent KaTeX, lazy image cleanup & fixed toolbars', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    document.getElementById('inkivaya-image-tools-style')?.remove()
    vi.restoreAllMocks()
  })

  it('P1-1: re-renders KaTeX formulas in newly mounted virtual-scroll table cells without duplicate text', async() => {
    const container = document.createElement('div')
    container.className = 'mu-editor editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const handle = attachInkivayaTableTools({
      container,
      host: createStubHost(),
      getEngine: () => null,
      isReadOnly: () => false,
      confirmTableOverwrite: async() => true
    })

    // Wait for initial attach microtask so the table below genuinely mimics late virtual-scroll mounting
    await new Promise((resolve) => setTimeout(resolve, 20))

    // Simulate virtual scroll mounting a table cell containing inline math AFTER initial attach
    const table = document.createElement('table')
    table.className = 'mu-table'
    table.setAttribute('data-block-index', '10')
    table.setAttribute('data-block-kind', 'table')
    const tr = document.createElement('tr')
    const td = document.createElement('td')
    const cell = document.createElement('span')
    cell.className = 'mu-table-cell-content'
    cell.textContent = 'formula $x+y$ ok'
    td.appendChild(cell)
    tr.appendChild(td)
    table.appendChild(tr)
    container.appendChild(table)

    await vi.waitFor(() => {
      const rendered = cell.querySelectorAll('.mu-math-render')
      expect(rendered).toHaveLength(1)
    }, { timeout: 3000 })

    // Verify no duplicated raw text like "$x+y$x+y$"
    expect(cell.textContent).not.toContain('$x+y$x+y$')
    expect(cell.querySelector('.mu-math-render')?.getAttribute('data-math-raw')).toBe('$x+y$')

    handle.dispose()
  })

  it('P1-2: concurrent scan(false) in inkivayaMathTools never appends duplicate .mu-math-render nodes', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    const mathHost = document.createElement('span')
    mathHost.className = 'mu-math'
    mathHost.setAttribute('data-math-tex', 'E=mc^2')
    const src = document.createElement('span')
    src.className = 'mu-math-source'
    src.textContent = 'E=mc^2'
    mathHost.appendChild(src)
    container.appendChild(mathHost)
    document.body.appendChild(container)

    const resolvers: Array<() => void> = []
    const renderMath = vi.fn(async(targetEl: HTMLElement, tex: string) => {
      await new Promise<void>((resolve) => {
        resolvers.push(resolve)
      })
      const inner = document.createElement('span')
      inner.className = 'katex'
      inner.textContent = tex
      targetEl.appendChild(inner)
    })

    const handle = attachInkivayaMathTools({ container, renderMath })

    // Trigger a second concurrent non-force scan while the first async render is still pending
    await Promise.resolve()
    mathHost.setAttribute('data-math-tex', 'E=mc^2 ')
    mathHost.setAttribute('data-math-tex', 'E=mc^2')
    const added = document.createElement('span')
    added.className = 'mu-math'
    added.setAttribute('data-math-tex', 'a+b')
    container.appendChild(added)

    await new Promise((resolve) => setTimeout(resolve, 20))
    // Resolve both concurrent render calls
    while (resolvers.length > 0) {
      resolvers.shift()?.()
      await Promise.resolve()
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    while (resolvers.length > 0) {
      resolvers.shift()?.()
      await Promise.resolve()
    }

    expect(mathHost.querySelectorAll('.mu-math-render')).toHaveLength(1)
    handle.dispose()
  })

  it('P2-2: unobserves removed [data-image-lazy="pending"] wrappers when evicted during scroll', async() => {
    const origIO = globalThis.IntersectionObserver
    const origInnerHeight = window.innerHeight
    const origGetRect = HTMLElement.prototype.getBoundingClientRect
    const unobserved: Element[] = []
    const observed: Element[] = []

    class MockIO {
      observe(el: Element): void { observed.push(el) }
      unobserve(el: Element): void { unobserved.push(el) }
      disconnect(): void {}
    }

    globalThis.IntersectionObserver = MockIO as unknown as typeof IntersectionObserver
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    HTMLElement.prototype.getBoundingClientRect = () => ({
      top: 1500, bottom: 1540, left: 0, right: 400, width: 400, height: 40, x: 0, y: 1500, toJSON: () => ({})
    })

    try {
      const container = document.createElement('div')
      container.className = 'editor-component'
      const p = document.createElement('p')
      p.className = 'mu-paragraph'
      p.textContent = '![remote](https://example.com/offscreen.png)'
      container.appendChild(p)
      document.body.appendChild(container)

      const handle = attachInkivayaImageTools({
        container,
        host: createStubHost(),
        isReadOnly: () => false,
        getDirname: () => '/tmp',
        isRemoteImageBlocked: () => false
      })

      const lazyWrapper = p.querySelector('[data-image-lazy="pending"]') as HTMLElement | null
      expect(lazyWrapper).not.toBeNull()
      expect(observed).toContain(lazyWrapper)

      // Evict the paragraph during virtual scrolling
      p.remove()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unobserved).toContain(lazyWrapper)

      handle.dispose()
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect
      globalThis.IntersectionObserver = origIO
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    }
  })

  it('P2-3a: hides fixed table props toolbar and drag bars when scrolling', async() => {
    const container = document.createElement('div')
    container.className = 'mu-editor editor-component'
    const table = document.createElement('table')
    table.className = 'mu-table'
    table.setAttribute('data-block-index', '0')
    table.setAttribute('data-block-kind', 'table')
    const tr = document.createElement('tr')
    const td = document.createElement('td')
    td.setAttribute('data-table-row', '0')
    td.setAttribute('data-table-col', '0')
    const cell = document.createElement('span')
    cell.className = 'mu-table-cell-content'
    cell.textContent = 'Cell'
    td.appendChild(cell)
    tr.appendChild(td)
    table.appendChild(tr)
    container.appendChild(table)
    document.body.appendChild(container)

    const handle = attachInkivayaTableTools({
      container,
      host: createStubHost('| Cell |\n| --- |\n'),
      getEngine: () => null,
      isReadOnly: () => false,
      confirmTableOverwrite: async() => true
    })

    // Trigger mousemove over cell / click to show props toolbar and drag bars if present
    cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    cell.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    table.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 20, clientY: 20 }))
    await Promise.resolve()

    const beforeScrollProps = document.querySelectorAll('.mu-table-props-toolbar, .mu-table-drag-bar')
    container.dispatchEvent(new Event('scroll'))
    await Promise.resolve()

    for (const el of Array.from(beforeScrollProps)) {
      const htmlEl = el as HTMLElement
      expect(htmlEl.style.display === 'none' || htmlEl.style.opacity === '0' || !htmlEl.isConnected).toBe(true)
    }

    // Verify source explicitly calls hidePropsToolbar() and hideDragBars() inside onScroll
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const src = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/editor/inkivayaTableTools.ts'),
      'utf8'
    )
    const onScrollMatch = /const onScroll = \(\): void => \{[\s\S]*?\n {2}\}/.exec(src)
    expect(onScrollMatch?.[0]).toContain('hidePropsToolbar()')
    expect(onScrollMatch?.[0]).toContain('hideDragBars()')

    handle.dispose()
  })
})
