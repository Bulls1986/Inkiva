import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  attachInkivayaDiagramTools,
  type InkivayaDiagramToolsHandle
} from '@/editor/inkivayaDiagramTools'
import * as diagramToolsMod from '@/editor/inkivayaDiagramTools'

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

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      onDiagramSettled: onSettled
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
    expect(firstPreview?.style.minHeight).toBe('240px')
    expect(onSettled).toHaveBeenCalledTimes(1)

    // Simulate scrolling out of virtual window (unmount) and scrolling back in (fresh DOM node with same Mermaid signature)
    firstBlock.remove()
    const remountedBlock = makeMermaidBlock(diagramCode, 0)
    container.appendChild(remountedBlock)
    handle.refresh()

    // Wait 0ms tick? Cache hit MUST restore synchronously right after refresh()/scan without calling renderMermaid again!
    const remountPreview = remountedBlock.querySelector('.mu-diagram-preview') as HTMLElement | null
    expect(remountPreview?.querySelector('svg')).not.toBeNull()
    expect(remountPreview?.style.minHeight).toBe('240px')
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
    expect(remountPreview?.style.minHeight).toBe('480px')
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
    expect(preview.style.minHeight).toBe('360px')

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
    expect(preview.style.minHeight).toBe('120px')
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
})
