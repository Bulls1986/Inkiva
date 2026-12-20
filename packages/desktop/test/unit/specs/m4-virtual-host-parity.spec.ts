import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createTocScrollSync,
  syncTocHeadingAnchors,
  TOC_HEADING_SLUG_ATTRIBUTE
} from '@/util/tocOutline'
import { createEditorLayoutReconciler } from '@/util/editorLayout'

const EDITOR_VUE_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs/editor.vue'
)

describe('M4-Wave 8B: Inkivaya virtualization host parity', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('syncs and resolves active TOC slugs via Inkivaya data-block-index headings and surface offsets', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-editor-root', 'true')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 5000, configurable: true })
    let scrollTop = 0
    Object.defineProperty(container, 'scrollTop', {
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v
      },
      configurable: true
    })
    container.getBoundingClientRect = () =>
      ({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 }) as DOMRect

    const h2 = document.createElement('h2')
    h2.setAttribute('data-block-kind', 'heading')
    h2.setAttribute('data-block-index', '20')
    h2.textContent = '## Heading Twenty'
    h2.getBoundingClientRect = () =>
      ({ top: 20, bottom: 56, left: 0, right: 800, width: 800, height: 36 }) as DOMRect
    container.appendChild(h2)
    document.body.appendChild(container)

    const toc = [
      { slug: 'heading-0', blockIndex: 0 },
      { slug: 'heading-10', blockIndex: 10 },
      { slug: 'heading-20', blockIndex: 20 },
      { slug: 'heading-30', blockIndex: 30 }
    ]

    syncTocHeadingAnchors(container, toc)
    expect(h2.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe('heading-20')

    // Now test active resolution when heading is mounted AFTER last anchor-stamp pass
    h2.removeAttribute(TOC_HEADING_SLUG_ATTRIBUTE)
    const offsets: Record<number, number> = { 0: 0, 10: 800, 20: 1600, 30: 2400 }
    const activeChanges: Array<string | null> = []
    const sync = createTocScrollSync(
      container,
      (slug) => activeChanges.push(slug),
      40,
      (idx) => offsets[idx] ?? null
    )
    sync.update(toc)
    sync.refresh()
    expect(activeChanges.at(-1)).toBe('heading-20')

    // Move mounted heading far above the correction floor so virtual offset lookup wins
    h2.getBoundingClientRect = () =>
      ({ top: -1200, bottom: -1164, left: 0, right: 800, width: 800, height: 36 }) as DOMRect
    scrollTop = 2500
    sync.refresh()
    expect(activeChanges.at(-1)).toBe('heading-30')

    sync.destroy()
  })

  it('createEditorLayoutReconciler observes direct [data-block-index] children on Inkivaya root and skips virtual spacers', async() => {
    const callbacks: ResizeObserverCallback[] = []
    const observed: Element[] = []
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }

      observe(el: Element) {
        observed.push(el)
      }

      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-editor-root', 'true')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.getBoundingClientRect = () =>
      ({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 }) as DOMRect

    const spacer = document.createElement('div')
    spacer.setAttribute('aria-hidden', 'true')
    const block = document.createElement('p')
    block.setAttribute('data-block-index', '5')
    block.setAttribute('data-block-kind', 'paragraph')
    let blockHeight = 32
    block.getBoundingClientRect = () =>
      ({ top: 100, bottom: 100 + blockHeight, left: 0, right: 800, width: 800, height: blockHeight }) as DOMRect

    container.append(spacer, block)
    document.body.appendChild(container)

    const onChange = vi.fn()
    const reconciler = createEditorLayoutReconciler(container, { onChange })
    expect(observed).toContain(block)
    expect(observed).not.toContain(spacer)

    blockHeight = 160
    for (const observerCb of callbacks) {
      observerCb([{ target: block } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    expect(onChange).toHaveBeenCalled()
    expect(onChange.mock.calls[0][0][0].delta).toBe(128)

    reconciler.destroy()
    vi.unstubAllGlobals()
  })

  it('editor.vue wires documentGeometry.getBlockOffset into Inkivaya tocScrollSync and creates editorLayoutReconciler', () => {
    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')
    const inkivayaMountStart = src.indexOf('disposeInkivayaCollapseListener?.()')
    expect(inkivayaMountStart).toBeGreaterThan(-1)
    const slice = src.slice(inkivayaMountStart, inkivayaMountStart + 1200)
    expect(slice).toContain('documentGeometry.getBlockOffset')
    expect(slice).toContain('createEditorLayoutReconciler')
  })
})
