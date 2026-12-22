import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  attachInkivayaDiagramTools,
  type InkivayaDiagramToolsHandle
} from '@/editor/inkivayaDiagramTools'
import * as diagramToolsMod from '@/editor/inkivayaDiagramTools'
import { attachInkivayaCodeHighlight } from '@/editor/inkivayaCodeHighlight'

const makeMermaidBlock = (code: string, idx = 0): HTMLElement => {
  const pre = document.createElement('pre')
  pre.className = 'mu-code-block mu-fenced-code'
  pre.setAttribute('data-block-index', String(idx))
  pre.setAttribute('data-code-lang', 'mermaid')
  const langSpan = document.createElement('span')
  langSpan.className = 'mu-language-input'
  langSpan.textContent = 'mermaid'
  const codeEl = document.createElement('code')
  codeEl.className = 'mu-code'
  const bodySpan = document.createElement('span')
  bodySpan.className = 'mu-codeblock-content'
  bodySpan.setAttribute('data-code-body', 'true')
  bodySpan.textContent = code
  codeEl.appendChild(bodySpan)
  pre.append(langSpan, codeEl)
  return pre
}

describe('PR-F2: Mermaid height + SVG LRU cache and scroll-restore guard', () => {
  let handle: InkivayaDiagramToolsHandle | null = null

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('marks uncached Mermaid block data-diagram-pending="true" until resolved, then caches height and restores SVG synchronously on remount', async() => {
    let resolveRender: ((svg: string) => void) | null = null
    const renderMermaid = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveRender = resolve
        })
    )
    const onSettled = vi.fn()
    const container = document.createElement('div')
    const diagramCode = 'sequenceDiagram\nAlice->>Bob: Hello\nBob-->>Alice: Hi'
    const firstBlock = makeMermaidBlock(diagramCode, 0)
    container.appendChild(firstBlock)
    document.body.appendChild(container)

    const heightCache = new Map<string, number>()
    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      onDiagramSettled: onSettled,
      heightCache
    })

    // While async render is in flight, pending attribute MUST be set
    const firstPreview = firstBlock.querySelector('.mu-diagram-preview') as HTMLElement | null
    expect(firstPreview).not.toBeNull()
    expect(firstPreview?.getAttribute('data-diagram-pending')).toBe('true')
    expect(renderMermaid).toHaveBeenCalledTimes(1)

    // Complete first render with explicit 240px height
    resolveRender!(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240"/></svg>'
    )
    await vi.waitFor(() => {
      expect(firstBlock.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    expect(firstPreview?.getAttribute('data-diagram-pending')).toBeNull()
    // Settled render MUST clear inline minHeight so SVG scales naturally with no blank padding
    expect(firstPreview?.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toContain(240)
    expect(onSettled).toHaveBeenCalledTimes(1)

    // Simulate scrolling out of virtual window (unmount) and scrolling back in (fresh DOM node with same Mermaid signature)
    firstBlock.remove()
    const remountedBlock = makeMermaidBlock(diagramCode, 0)
    container.appendChild(remountedBlock)
    handle.refresh()

    // Wait 0ms tick? Cache hit MUST restore synchronously right after refresh()/scan without calling renderMermaid again!
    const remountPreview = remountedBlock.querySelector('.mu-diagram-preview') as HTMLElement | null
    expect(remountPreview?.querySelector('svg')).not.toBeNull()
    expect(remountPreview?.style.minHeight).toBe('')
    expect(remountPreview?.getAttribute('data-diagram-pending')).toBeNull()
    expect(remountedBlock.classList.contains('mu-diagram-preview-only')).toBe(true)
    expect(renderMermaid).toHaveBeenCalledTimes(1)
  })

  it('caps Mermaid SVG LRU cache at 24 entries and evicts the least-recently-used diagram', async() => {
    const svgCache = new Map<string, string>()
    const renderMermaid = vi.fn(async(code: string) => {
      const id = code.replace(/\W+/g, '_')
      return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="120"><text>${id}</text></svg>`
    })
    const container = document.createElement('div')
    document.body.appendChild(container)

    const opts = {
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default' as const,
      renderMermaid,
      svgCache
    }
    handle = attachInkivayaDiagramTools(opts)

    for (let i = 0; i < 25; i++) {
      container.appendChild(makeMermaidBlock(`sequenceDiagram\nA->>B: msg${i}`, i))
    }
    handle.refresh()
    await vi.waitFor(() => {
      expect(renderMermaid).toHaveBeenCalledTimes(25)
    })

    expect(svgCache.size).toBe(24)
    const keys = Array.from(svgCache.keys())
    expect(keys.some((k) => k.includes('msg0'))).toBe(false)
    expect(keys.some((k) => k.includes('msg24'))).toBe(true)
  })

  it('cancels pending scroll restore on wheel/touchstart/scroll keydown so onDiagramSettled never hijacks scrollTop', () => {
    const bindScrollRestoreCancel = (
      diagramToolsMod as unknown as {
        bindScrollRestoreCancel?: (target: EventTarget, onIntent: () => void) => () => void
      }
    ).bindScrollRestoreCancel
    expect(typeof bindScrollRestoreCancel).toBe('function')

    const ele = document.createElement('div')
    document.body.appendChild(ele)
    let pending: { id: string; target: number; cancel: () => void } | null = {
      id: 'tab-1',
      target: 1800,
      cancel: vi.fn()
    }
    const cancelPending = () => {
      if (!pending) return
      pending.cancel()
      pending = null
    }
    const disposeGuard = bindScrollRestoreCancel!(ele, cancelPending)

    // Non-scroll typing key and pointerdown must not cancel capture guard
    ele.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    ele.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(pending).not.toBeNull()

    // Wheel cancels immediately and prevents onDiagramSettled from restoring scrollTop
    ele.scrollTop = 420
    ele.dispatchEvent(new Event('wheel', { bubbles: true }))
    expect(pending).toBeNull()
    const onDiagramSettled = () => {
      if (pending) ele.scrollTop = pending.target
    }
    onDiagramSettled()
    expect(ele.scrollTop).toBe(420)

    // touchstart & scroll keydown also cancel
    for (const ev of [
      new Event('touchstart', { bubbles: true }),
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }),
      new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      new KeyboardEvent('keydown', { key: ' ', bubbles: true })
    ]) {
      pending = { id: 'tab-1', target: 1800, cancel: vi.fn() }
      ele.dispatchEvent(ev)
      expect(pending).toBeNull()
    }

    disposeGuard()
  })

  it('restores warm SVG LRU cache synchronously on refresh() even while waiting for editorEditableAt (tab switch-back)', async() => {
    const svgCache = new Map<string, string>()
    const heightCache = new Map<string, number>()
    const renderMermaid = vi.fn(async() =>
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="480"><rect width="320" height="480"/></svg>'
    )
    const onSettled = vi.fn()
    const container = document.createElement('div')
    const code = 'graph TD\nA-->B'
    const firstBlock = makeMermaidBlock(code, 0)
    container.appendChild(firstBlock)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      onDiagramSettled: onSettled,
      heightCache,
      svgCache
    })

    await vi.waitFor(() => {
      expect(firstBlock.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    expect(renderMermaid).toHaveBeenCalledTimes(1)

    // Simulate tab switch-back: detach/remount DOM node while beginEditorPerformanceOperation
    // sets data-editor-open-start-at and deletes data-editor-editable-at.
    firstBlock.remove()
    container.dataset.editorOpenStartAt = '100'
    delete container.dataset.editorEditableAt
    const remountedBlock = makeMermaidBlock(code, 0)
    container.appendChild(remountedBlock)
    onSettled.mockClear()
    handle.refresh()

    const remountPreview = remountedBlock.querySelector('.mu-diagram-preview') as HTMLElement | null
    expect(remountPreview?.querySelector('svg')).not.toBeNull()
    expect(remountPreview?.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toContain(480)
    expect(remountPreview?.getAttribute('data-diagram-pending')).toBeNull()
    expect(remountedBlock.classList.contains('mu-diagram-preview-only')).toBe(true)
    expect(remountedBlock.querySelector('.mu-diagram-container')).not.toBeNull()
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(renderMermaid).toHaveBeenCalledTimes(1)
  })

  it('updates cached height downward instead of locking onto previous preview minHeight', async() => {
    let nextHeight = 360
    const renderMermaid = vi.fn(async() =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="${nextHeight}"><rect width="320" height="${nextHeight}"/></svg>`
    )
    const heightCache = new Map<string, number>()
    const container = document.createElement('div')
    const block = makeMermaidBlock('graph TD\nX-->Y', 0)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      heightCache
    })

    await vi.waitFor(() => {
      expect(block.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const preview = block.querySelector('.mu-diagram-preview') as HTMLElement
    expect(preview.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toContain(360)

    // Simulate preview retaining old minHeight rect while new SVG is shorter (120px)
    vi.spyOn(preview, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 360,
      width: 320,
      height: 360,
      toJSON: () => ({})
    })
    nextHeight = 120
    const bodySpan = block.querySelector('[data-code-body="true"]')!
    bodySpan.textContent = 'graph TD\nX-->Z'
    handle.refresh()

    await vi.waitFor(() => {
      expect(renderMermaid).toHaveBeenCalledTimes(2)
    })
    expect(preview.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toContain(120)
  })

  it('skips watch(currentFile) scrollToCursor(0) after synchronous cache restore settles saved tab scroll', () => {
    const shouldSkipTabSwitchScrollToCursor = (
      diagramToolsMod as unknown as {
        shouldSkipTabSwitchScrollToCursor?: (
          savedTabScroll: number,
          hasPendingScrollRestore: boolean
        ) => boolean
      }
    ).shouldSkipTabSwitchScrollToCursor
    expect(typeof shouldSkipTabSwitchScrollToCursor).toBe('function')

    // Case 1: warm Mermaid SVG cache restores scrollTop synchronously and clears pending restore
    // BEFORE Vue's watch(currentFile) microtask runs -> must still skip scrollToCursor(0).
    expect(shouldSkipTabSwitchScrollToCursor!(12538, false)).toBe(true)
    // Case 2: pending restore still waiting for async diagram -> must skip scrollToCursor(0).
    expect(shouldSkipTabSwitchScrollToCursor!(0, true)).toBe(true)
    // Case 3: fresh tab at top with no pending restore -> allow scrollToCursor(0).
    expect(shouldSkipTabSwitchScrollToCursor!(0, false)).toBe(false)

    // Verify editor.vue guards scrollToCursor(0) inside watch(currentFile)
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const editorVueSource = readFileSync(editorVuePath, 'utf-8')
    const watcherMatch = editorVueSource.match(/watch\(currentFile,[\s\S]{0,600}?\n\}\)/)
    expect(watcherMatch?.[0] ?? '').toContain('shouldSkipTabSwitchScrollToCursor')
  })

  it('deduplicates in-flight Mermaid renders and clears stale data-diagram-pending when a pooled node becomes PlantUML', async() => {
    const deferred: { resolve?: (svg: string) => void } = {}
    const renderMermaid = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          deferred.resolve = resolve
        })
    )
    const container = document.createElement('div')
    const block = makeMermaidBlock('graph TD;\n  Start-->Finish;', 0)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid
    })

    expect(renderMermaid).toHaveBeenCalledTimes(1)
    expect(block.getAttribute('data-diagram-pending')).toBe('true')

    // Repeated mutation ticks while Mermaid render is still in flight must NOT launch duplicate concurrent renders.
    const bodySpan = block.querySelector('[data-code-body="true"]')
    if (bodySpan) {
      bodySpan.textContent = 'graph TD;\n  Start-->Finish;'
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(renderMermaid).toHaveBeenCalledTimes(1)

    // Simulate domPool recycling the pending Mermaid <pre> directly into a PlantUML block.
    block.setAttribute('data-code-lang', 'plantuml')
    const langSpan = block.querySelector('.mu-language-input')
    if (langSpan) langSpan.textContent = 'plantuml'
    if (bodySpan) bodySpan.textContent = 'Alice -> Bob: Hello'
    handle.refresh()

    await vi.waitFor(() => {
      expect(block.querySelector('.mu-diagram-preview img')).not.toBeNull()
    })
    expect(block.getAttribute('data-diagram-pending')).toBeNull()
    expect(block.querySelector('.mu-diagram-preview')?.getAttribute('data-diagram-pending')).toBeNull()

    // Resolving the obsolete Mermaid render must not overwrite the PlantUML preview.
    deferred.resolve?.('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"></svg>')
    await Promise.resolve()
    expect(block.querySelector('.mu-diagram-preview img')).not.toBeNull()
    expect(block.querySelector('.mu-diagram-preview svg')).toBeNull()
  })

  it('does not starve inkivayaCodeHighlight scans or Mermaid renders under repeated zero-displacement scroll events', async() => {
    vi.useFakeTimers()
    try {
      const container = document.createElement('div')
      Object.defineProperty(container, 'scrollTop', { value: 300, writable: true, configurable: true })
      const jsPre = document.createElement('pre')
      jsPre.className = 'mu-code-block mu-fenced-code'
      jsPre.setAttribute('data-code-lang', 'js')
      const codeEl = document.createElement('code')
      codeEl.className = 'mu-code'
      const bodySpan = document.createElement('span')
      bodySpan.className = 'mu-codeblock-content'
      bodySpan.setAttribute('data-code-body', 'true')
      bodySpan.textContent = 'const x = 1'
      codeEl.appendChild(bodySpan)
      jsPre.appendChild(codeEl)
      container.appendChild(jsPre)
      document.body.appendChild(container)

      const highlightHandle = attachInkivayaCodeHighlight({ container })
      // Clear initial highlight signature by changing text after initial scan
      bodySpan.textContent = 'const y = 2'
      await vi.advanceTimersByTimeAsync(0)
      // Dispatch real scroll movement once to enter scrolling debounce, then spam zero-displacement scrolls every 80ms (< 120ms SCROLL_IDLE_MS)
      container.scrollTop = 301
      container.dispatchEvent(new Event('scroll'))
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(80)
        container.dispatchEvent(new Event('scroll'))
      }
      // Total elapsed > 480ms with zero displacement since tick 0 -> highlight scan MUST have flushed
      expect(jsPre.querySelector('.mu-code-highlight-overlay')?.textContent).toContain('y')
      highlightHandle.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not starve deferred Mermaid scan timer when MutationObserver fires continuously', async() => {
    vi.useFakeTimers()
    try {
      const renderMermaid = vi.fn(async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60"/></svg>'
      )
      const container = document.createElement('div')
      container.dataset.editorOpenStartAt = '1'
      container.dataset.editorEditableAt = '2'
      document.body.appendChild(container)

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid
      })

      const block = makeMermaidBlock('graph TD;\n  A-->B;', 0)
      container.appendChild(block)
      // Flush microtask so MutationObserver schedules deferredTimer = setTimeout(..., 0)
      await Promise.resolve()
      // Add another harmless child inside the block on a second microtask;
      // if scheduleAsyncScan resets deferredTimer, scan would keep getting pushed back.
      const noise = document.createElement('span')
      block.appendChild(noise)
      await Promise.resolve()

      await vi.advanceTimersByTimeAsync(10)
      expect(renderMermaid).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('measures scaled SVG height instead of unscaled viewBox height, applies cached minHeight only while pending, and sets flex-start CSS', async() => {
    const heightCache = new Map<string, number>()
    const pending: { resolve: ((svg: string) => void) | null } = { resolve: null }
    const renderMermaid = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          pending.resolve = resolve
        })
    )
    const container = document.createElement('div')
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 720,
      bottom: 800,
      width: 720,
      height: 800,
      toJSON: () => ({})
    })
    const wideCode = 'sequenceDiagram\nA->>B: wide\nB->>C: step\nC->>D: done'
    const block = makeMermaidBlock(wideCode, 0)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      heightCache
    })

    // First resolve: offscreen/jsdom (svgRect === 0) with viewBox 1800x1200 in 720px container -> 480px (not 1200px)
    pending.resolve?.(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 1800 1200"><rect width="1800" height="1200"/></svg>'
    )
    await vi.waitFor(() => {
      expect(block.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    const preview = block.querySelector('.mu-diagram-preview') as HTMLElement
    expect(preview.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toEqual([480])

    // Style tag must align-items: flex-start, gate preview-only hiding with :not(.mu-diagram-editing), and use cursor: pointer
    const styleText = document.getElementById('inkivaya-diagram-tools-style')?.textContent ?? ''
    expect(styleText).toContain('align-items: flex-start')
    expect(styleText).toContain('.mu-diagram-preview-only:not(.mu-diagram-editing)')
    expect(styleText).toContain('cursor: pointer')

    // Re-render uncached (bypass SVG cache via retry/new handle with warm heightCache): pending placeholder MUST keep cached 480px minHeight until settled
    handle.dispose()
    block.remove()
    const freshBlock = makeMermaidBlock(wideCode, 0)
    container.appendChild(freshBlock)
    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      heightCache
    })
    const freshPreview = freshBlock.querySelector('.mu-diagram-preview') as HTMLElement
    expect(freshPreview.getAttribute('data-diagram-pending')).toBe('true')
    expect(freshPreview.style.minHeight).toBe('480px')

    // When settled, live svgRect height (e.g. 420px) takes precedence over viewBox height (1200px) and minHeight is cleared
    const origAppend = freshPreview.appendChild.bind(freshPreview)
    vi.spyOn(freshPreview, 'appendChild').mockImplementation((node: Node) => {
      if (node instanceof Element && node.tagName.toLowerCase() === 'svg') {
        vi.spyOn(node, 'getBoundingClientRect').mockReturnValue({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 720,
          bottom: 420,
          width: 720,
          height: 420,
          toJSON: () => ({})
        })
      }
      return origAppend(node)
    })
    pending.resolve?.(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 1800 1200"><rect width="1800" height="1200"/></svg>'
    )
    await vi.waitFor(() => {
      expect(freshPreview.getAttribute('data-diagram-pending')).toBeNull()
    })
    expect(freshPreview.style.minHeight).toBe('')
    expect(Array.from(heightCache.values())).toEqual([420])
  })
})
