import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachInkivayaDiagramTools,
  buildPlantUmlUrl,
  encodePlantUmlSyncFallback,
  parseSanitizedSvgElement,
  type InkivayaDiagramToolsHandle
} from '@/editor/inkivayaDiagramTools'

const makeFencedCodeBlock = (lang: string, body: string, idx = 0): HTMLElement => {
  const pre = document.createElement('pre')
  pre.className = 'mu-code-block mu-fenced-code'
  pre.setAttribute('data-block-index', String(idx))
  pre.setAttribute('data-code-lang', lang)
  const langSpan = document.createElement('span')
  langSpan.className = 'mu-language-input'
  langSpan.textContent = lang
  const code = document.createElement('code')
  code.className = 'mu-code'
  const bodySpan = document.createElement('span')
  bodySpan.className = 'mu-codeblock-content'
  bodySpan.setAttribute('data-code-body', 'true')
  bodySpan.textContent = body
  code.appendChild(bodySpan)
  pre.append(langSpan, code)
  return pre
}

describe('M4-Wave 5B: inkivayaDiagramTools', () => {
  let handle: InkivayaDiagramToolsHandle | null = null

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
  })

  it('sanitizes Mermaid SVG via DOMParser and strips script/event handlers', () => {
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><rect width="10" height="10" onclick="x()"/><a href="javascript:alert(2)">bad</a></svg>'
    const el = parseSanitizedSvgElement(dirty, document)
    expect(el).not.toBeNull()
    expect(el?.tagName.toLowerCase()).toBe('svg')
    expect(el?.hasAttribute('onload')).toBe(false)
    expect(el?.querySelector('script')).toBeNull()
    expect(el?.querySelector('rect')?.hasAttribute('onclick')).toBe(false)
    expect(el?.querySelector('a')?.hasAttribute('href')).toBe(false)
  })

  it('builds PlantUML SVG URLs without ~1 prefix and honours custom server URLs', () => {
    const encoded = encodePlantUmlSyncFallback('@startuml\nA -> B\n@enduml')
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(encoded.startsWith('~1')).toBe(false)
    expect(buildPlantUmlUrl('https://www.plantuml.com/plantuml/', encoded)).toBe(
      `https://www.plantuml.com/plantuml/svg/${encoded}`
    )
    expect(buildPlantUmlUrl('http://localhost:9999/plantuml', encoded)).toBe(
      `http://localhost:9999/plantuml/svg/${encoded}`
    )
  })

  it('renders Mermaid preview SVG inside .mu-diagram-block.mu-diagram-preview-only with collapsed .mu-diagram-container', async() => {
    const container = document.createElement('div')
    container.appendChild(makeFencedCodeBlock('mermaid', 'graph TD\nA --> B'))
    document.body.appendChild(container)
    const onSettled = vi.fn()

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80"/></svg>',
      onDiagramSettled: onSettled
    })

    const block = container.querySelector('.mu-diagram-block')
    expect(block).not.toBeNull()
    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    expect(block?.classList.contains('mu-diagram-preview-only')).toBe(true)
    const hiddenSource = block?.querySelector('.mu-diagram-container') as HTMLElement | null
    expect(hiddenSource).not.toBeNull()
    expect(hiddenSource?.style.overflow).toBe('hidden')
    expect(hiddenSource?.style.height).toBe('0px')
    const preview = block?.querySelector('.mu-diagram-preview') as HTMLElement | null
    const startedAt = Number(preview?.getAttribute('data-diagram-first-render-start'))
    expect(Number.isFinite(startedAt)).toBe(true)
    expect(startedAt).toBeGreaterThan(0)
    expect(onSettled).toHaveBeenCalled()
  })

  it('renders PlantUML img and refreshes URL when plantumlServer preference changes', async() => {
    let server = 'https://www.plantuml.com/plantuml'
    const container = document.createElement('div')
    container.appendChild(makeFencedCodeBlock('plantuml', '@startuml\nA -> B\n@enduml'))
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => server,
      getMermaidTheme: () => 'default'
    })

    await vi.waitFor(() => {
      const img = container.querySelector('img[src*="plantuml.com/plantuml"]')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toMatch(
        /^https:\/\/www\.plantuml\.com\/plantuml\/svg\/[A-Za-z0-9_-]+$/
      )
    })

    server = 'http://localhost:9999/plantuml'
    handle.refresh()
    await vi.waitFor(() => {
      const img = container.querySelector('img[src*="http://localhost:9999/plantuml"]')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toMatch(
        /^http:\/\/localhost:9999\/plantuml\/svg\/[A-Za-z0-9_-]+$/
      )
    })
  })

  it('avoids full-container querySelectorAll scans on unrelated mutations while decorating newly added mermaid blocks', async() => {
    const container = document.createElement('div')
    container.appendChild(makeFencedCodeBlock('mermaid', 'graph LR\nA --> B', 0))
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>'
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })

    const querySpy = vi.spyOn(container, 'querySelectorAll')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.textContent = 'plain text segment mounted during scroll'
    container.appendChild(p)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(querySpy).not.toHaveBeenCalled()
    querySpy.mockRestore()

    const added = makeFencedCodeBlock('mermaid', 'graph LR\nC --> D', 1)
    container.appendChild(added)
    await vi.waitFor(() => {
      expect(added.classList.contains('mu-diagram-block')).toBe(true)
      expect(added.querySelector('.mu-diagram-preview')).not.toBeNull()
    })
  })

  it('renders .mu-diagram-error with clickable .mu-diagram-error-retry on Mermaid failure and recovers on retry', async() => {
    let shouldFail = true
    const renderMermaid = vi.fn(async() => {
      if (shouldFail) throw new Error('Syntax error in Mermaid graph')
      return '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>'
    })
    const onSettled = vi.fn()
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.appendChild(makeFencedCodeBlock('mermaid', 'graph TD\nA -->'))
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid,
      onDiagramSettled: onSettled
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-error-retry')).not.toBeNull()
    })
    const block = container.querySelector('.mu-diagram-block')!
    expect(block.classList.contains('mu-diagram-error-state')).toBe(true)
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
    expect(container.querySelector('.mu-diagram-error-detail')?.textContent).toContain('Syntax error in Mermaid graph')

    shouldFail = false
    const retryBtn = container.querySelector('.mu-diagram-error-retry') as HTMLButtonElement
    retryBtn.click()

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    expect(renderMermaid).toHaveBeenCalledTimes(2)
    expect(block.classList.contains('mu-diagram-error-state')).toBe(false)
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(true)
    expect(container.querySelector('.mu-diagram-error')).toBeNull()
    expect(onSettled).toHaveBeenCalled()
  })

  it('renders .mu-diagram-error-retry when Mermaid returns invalid/empty SVG and ignores retry after dispose', async() => {
    const renderMermaid = vi.fn(async() => '<div>not an svg</div>')
    const container = document.createElement('div')
    container.appendChild(makeFencedCodeBlock('mermaid', 'graph TD\nA --> B'))
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid
    })

    await vi.waitFor(() => {
      expect(container.querySelector('.mu-diagram-error-retry')).not.toBeNull()
    })
    const retryBtn = container.querySelector('.mu-diagram-error-retry') as HTMLButtonElement
    const callsBeforeDispose = renderMermaid.mock.calls.length
    handle.dispose()
    handle = null
    retryBtn.click()
    await Promise.resolve()
    expect(renderMermaid).toHaveBeenCalledTimes(callsBeforeDispose)
  })

  it('mounts lightweight diagram placeholder immediately while deferring heavy render past 640ms until editorEditableAt is set', async() => {
    vi.useFakeTimers()
    try {
      const container = document.createElement('div')
      container.dataset.editorOpenStartAt = '100'
      container.appendChild(makeFencedCodeBlock('mermaid', 'graph TD\nA --> B'))
      document.body.appendChild(container)
      const renderMermaid = vi.fn(async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40"/></svg>'
      )

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid
      })

      // Lightweight placeholder (.mu-diagram-block + .mu-diagram-preview) MUST exist synchronously (< 50ms)
      expect(container.querySelector('.mu-diagram-block')).not.toBeNull()
      const preview = container.querySelector('.mu-diagram-preview')
      expect(preview).not.toBeNull()
      const originalAttachedAttr = preview?.getAttribute('data-diagram-placeholder-attached-at')
      expect(originalAttachedAttr).not.toBeNull()
      expect(originalAttachedAttr).not.toBe('')
      const placeholderAttachedAt = Number(originalAttachedAttr)
      expect(Number.isFinite(placeholderAttachedAt)).toBe(true)
      expect(placeholderAttachedAt).toBeGreaterThanOrEqual(0)
      // Must NOT stamp data-diagram-first-render-start or invoke renderMermaid before editableAt
      expect(container.querySelector('.mu-diagram-preview[data-diagram-first-render-start]')).toBeNull()
      expect(renderMermaid).not.toHaveBeenCalled()

      // Even after 900ms (CI editableAt can land ~875ms after openStartAt), MUST still wait!
      await vi.advanceTimersByTimeAsync(900)
      expect(container.querySelector('.mu-diagram-preview[data-diagram-first-render-start]')).toBeNull()
      expect(renderMermaid).not.toHaveBeenCalled()

      // Once editorEditableAt is written, attribute observer triggers async render strictly after editableAt
      container.dataset.editorEditableAt = '1000'
      await vi.advanceTimersByTimeAsync(50)
      expect(renderMermaid).toHaveBeenCalledTimes(1)
      expect(container.querySelector('.mu-diagram-preview svg')).not.toBeNull()
      // Placeholder attached timestamp must never be overwritten by subsequent render passes
      expect(preview?.getAttribute('data-diagram-placeholder-attached-at')).toBe(originalAttachedAttr)
      const startedAt = Number(
        container.querySelector('.mu-diagram-preview')?.getAttribute('data-diagram-first-render-start')
      )
      expect(startedAt).toBeGreaterThan(placeholderAttachedAt)
    } finally {
      vi.useRealTimers()
    }
  })

  it('discards stale Mermaid SVG resolution when <pre> is recycled into a non-diagram code block', async() => {
    let resolveSvg!: (svg: string) => void
    const container = document.createElement('div')
    const block = makeFencedCodeBlock('mermaid', 'graph TD\nA --> B', 1)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: () => new Promise<string>((resolve) => {
        resolveSvg = resolve
      })
    })

    // Simulate DOM pool reusing the same connected <pre> for a TypeScript block before Mermaid finishes
    block.setAttribute('data-code-lang', 'ts')
    block.classList.remove('mu-diagram-block', 'mu-diagram-preview-only', 'mu-diagram-error-state')
    block.removeAttribute('data-diagram-pending')
    const preview = block.querySelector('.mu-diagram-preview')
    preview?.remove()
    const bodySpan = block.querySelector('[data-code-body="true"]')
    if (bodySpan) bodySpan.textContent = 'const x: number = 1'

    resolveSvg('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>')
    await Promise.resolve()
    await Promise.resolve()

    expect(block.querySelector('.mu-diagram-preview svg')).toBeNull()
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
    expect(block.querySelector('[data-code-body="true"]')?.textContent).toBe('const x: number = 1')
  })

  it('discards stale Mermaid rejection error card when <pre> is recycled into another Mermaid block', async() => {
    let rejectSvg!: (err: Error) => void
    const container = document.createElement('div')
    const block = makeFencedCodeBlock('mermaid', 'graph TD\nOLD --> ERR', 2)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: () => new Promise<string>((_resolve, reject) => {
        rejectSvg = reject
      })
    })

    // Simulate DOM pool swapping body to a different code before rejection settles (without re-calling renderBlock yet)
    const bodySpan = block.querySelector('[data-code-body="true"]')
    if (bodySpan) bodySpan.textContent = 'graph TD\nNEW --> OK'

    rejectSvg(new Error('old diagram syntax error'))
    await Promise.resolve()
    await Promise.resolve()

    expect(block.querySelector('.mu-diagram-error')).toBeNull()
    expect(block.classList.contains('mu-diagram-error-state')).toBe(false)
  })

  it('discards stale PlantUML async image writeback when <pre> is recycled into a plain code block', async() => {
    const container = document.createElement('div')
    const block = makeFencedCodeBlock('plantuml', '@startuml\nA -> B\n@enduml', 3)
    container.appendChild(block)
    document.body.appendChild(container)

    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default'
    })

    // Immediately simulate DOM pool reusing this <pre> as a js code block before encodePlantUmlAsync resolves
    block.setAttribute('data-code-lang', 'js')
    block.classList.remove('mu-diagram-block', 'mu-diagram-preview-only', 'mu-diagram-error-state')
    block.removeAttribute('data-diagram-pending')
    block.querySelector('.mu-diagram-preview')?.remove()
    const bodySpan = block.querySelector('[data-code-body="true"]')
    if (bodySpan) bodySpan.textContent = 'console.log(42)'

    await new Promise((resolve) => setTimeout(resolve, 60))

    expect(block.querySelector('.mu-diagram-preview img')).toBeNull()
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
    expect(block.querySelector('[data-code-body="true"]')?.textContent).toBe('console.log(42)')
  })

  it('enters Mermaid edit mode on single click, preserves editing across live re-render, and exits on outside click, Escape, or switching blocks', async() => {
    vi.useFakeTimers()
    try {
      const onRequestFocusBlock = vi.fn()
      let renderCount = 0
      const renderMermaid = vi.fn(async() => {
        renderCount += 1
        return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" data-rev="${renderCount}"><rect width="240" height="120"/></svg>`
      })
      const container = document.createElement('div')
      const blockA = makeFencedCodeBlock('mermaid', 'graph TD\nA --> B', 4)
      const blockB = makeFencedCodeBlock('mermaid', 'graph TD\nC --> D', 9)
      const outside = document.createElement('p')
      outside.textContent = 'outside paragraph'
      container.append(blockA, blockB, outside)
      document.body.appendChild(container)

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid,
        onRequestFocusBlock
      })

      await vi.waitFor(() => {
        expect(blockA.querySelector('.mu-diagram-preview svg')).not.toBeNull()
        expect(blockB.querySelector('.mu-diagram-preview svg')).not.toBeNull()
      })
      expect(blockA.classList.contains('mu-diagram-preview-only')).toBe(true)

      // Single click on blockA preview enters edit mode after 220ms
      const previewA = blockA.querySelector('.mu-diagram-preview') as HTMLElement
      previewA.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      expect(blockA.classList.contains('mu-diagram-editing')).toBe(false)
      await vi.advanceTimersByTimeAsync(230)

      expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)
      expect(blockA.classList.contains('mu-diagram-preview-only')).toBe(false)
      expect(onRequestFocusBlock).toHaveBeenCalledWith(4)

      // Live re-render while editing MUST NOT collapse back to preview-only
      const bodyA = blockA.querySelector('[data-code-body="true"]')
      if (bodyA) bodyA.textContent = 'graph TD\nA --> B2'
      handle.refresh()
      await vi.waitFor(() => {
        expect(blockA.querySelector('.mu-diagram-preview svg')?.getAttribute('data-rev')).toBe('3')
      })
      expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)
      expect(blockA.classList.contains('mu-diagram-preview-only')).toBe(false)

      // Switching to blockB automatically closes blockA edit mode
      const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement
      previewB.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(230)
      expect(blockA.classList.contains('mu-diagram-editing')).toBe(false)
      expect(blockA.classList.contains('mu-diagram-preview-only')).toBe(true)
      expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
      expect(onRequestFocusBlock).toHaveBeenCalledWith(9)

      // Escape dispatched on EditContext container closes active edit mode
      container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
      expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)

      // Re-enter edit mode and click outside -> closes edit mode
      previewA.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(230)
      expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(blockA.classList.contains('mu-diagram-editing')).toBe(false)
      expect(blockA.classList.contains('mu-diagram-preview-only')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('supports PlantUML click-to-edit, clears minHeight on settle, and keeps edit mode across re-render', async() => {
    vi.useFakeTimers()
    try {
      let server = 'https://www.plantuml.com/plantuml'
      const container = document.createElement('div')
      const block = makeFencedCodeBlock('plantuml', '@startuml\nA -> B\n@enduml', 2)
      container.appendChild(block)
      document.body.appendChild(container)

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => server,
        getMermaidTheme: () => 'default'
      })

      await vi.waitFor(() => {
        expect(block.querySelector('.mu-diagram-preview img')).not.toBeNull()
      })
      const preview = block.querySelector('.mu-diagram-preview') as HTMLElement
      expect(preview.style.minHeight).toBe('')
      expect(block.classList.contains('mu-diagram-preview-only')).toBe(true)

      // Fallback focus to .mu-code when onRequestFocusBlock is omitted
      const codeEl = block.querySelector('.mu-code') as HTMLElement
      const focusSpy = vi.spyOn(codeEl, 'focus')
      preview.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(230)
      expect(block.classList.contains('mu-diagram-editing')).toBe(true)
      expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
      expect(focusSpy).toHaveBeenCalledTimes(1)

      // Re-rendering PlantUML while editing must NOT collapse back to preview-only
      server = 'http://localhost:8888/plantuml'
      preview.style.minHeight = '300px'
      handle.refresh()
      await vi.waitFor(() => {
        expect(block.querySelector('img[src*="localhost:8888"]')).not.toBeNull()
      })
      expect(preview.style.minHeight).toBe('')
      expect(block.classList.contains('mu-diagram-editing')).toBe(true)
      expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels pending single-click edit timer on dblclick zoom and still allows zoom while editing', async() => {
    vi.useFakeTimers()
    try {
      const onDiagramZoom = vi.fn()
      const container = document.createElement('div')
      const block = makeFencedCodeBlock('mermaid', 'graph TD\nA --> B', 0)
      container.appendChild(block)
      document.body.appendChild(container)

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid: async() =>
          '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80"/></svg>',
        onDiagramZoom
      })

      await vi.waitFor(() => {
        expect(block.querySelector('.mu-diagram-preview svg')).not.toBeNull()
      })
      const preview = block.querySelector('.mu-diagram-preview') as HTMLElement

      // Single click followed quickly by dblclick -> zoom only, NO edit mode
      preview.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(80)
      preview.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
      await vi.advanceTimersByTimeAsync(300)

      expect(onDiagramZoom).toHaveBeenCalledTimes(1)
      expect(block.classList.contains('mu-diagram-editing')).toBe(false)
      expect(block.classList.contains('mu-diagram-preview-only')).toBe(true)

      // Enter edit mode via single click, then dblclick preview -> still zooms without exiting edit mode
      preview.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(230)
      expect(block.classList.contains('mu-diagram-editing')).toBe(true)
      preview.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
      expect(onDiagramZoom).toHaveBeenCalledTimes(2)
      expect(block.classList.contains('mu-diagram-editing')).toBe(true)

      // Dispose clears pending timer & listeners
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(block.classList.contains('mu-diagram-editing')).toBe(false)
      preview.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      handle.dispose()
      handle = null
      await vi.advanceTimersByTimeAsync(300)
      expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not schedule edit mode when clicking diagram error card or retry button', async() => {
    vi.useFakeTimers()
    try {
      const container = document.createElement('div')
      const block = makeFencedCodeBlock('mermaid', 'graph TD\nBROKEN -->', 0)
      container.appendChild(block)
      document.body.appendChild(container)

      handle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid: async() => {
          throw new Error('bad syntax')
        }
      })

      await vi.waitFor(() => {
        expect(block.querySelector('.mu-diagram-error-retry')).not.toBeNull()
      })
      const errorCard = block.querySelector('.mu-diagram-error') as HTMLElement
      errorCard.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await vi.advanceTimersByTimeAsync(300)
      expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sets cursor: pointer on outer .mu-diagram-preview container', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default'
    })
    const styleEl = document.getElementById('inkivaya-diagram-tools-style') as HTMLStyleElement | null
    expect(styleEl).not.toBeNull()
    const css = styleEl?.textContent ?? ''
    const previewRuleMatch = css.match(/\.mu-diagram-block \.mu-diagram-preview\s*\{([^}]*)\}/)
    expect(previewRuleMatch?.[1] ?? '').toContain('cursor: pointer;')
  })
})
