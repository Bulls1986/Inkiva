import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApplicationAppearance } from 'common/theme'

const rendererRoot = resolve(__dirname, '../../../src/renderer/src')
const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const hexToRgb = (hex: string): [number, number, number] => {
  const clean = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Expected 6-digit solid hex color, received: ${hex}`)
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (fg: string, bg: string): number => {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

const APPEARANCES: readonly ApplicationAppearance[] = ['light', 'dark', 'paper']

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

const mockMermaidInit = vi.fn()
const mockMermaidRender = vi.fn()

vi.mock('mermaid', () => ({
  default: {
    initialize: mockMermaidInit,
    render: mockMermaidRender
  }
}))

describe('BL-141: Mermaid three-theme adaptive tokens, WCAG AA, serial queue, and export consistency', () => {
  beforeEach(() => {
    mockMermaidInit.mockReset()
    mockMermaidRender.mockReset()
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-inkiva-appearance')
  })

  afterEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-inkiva-appearance')
    vi.restoreAllMocks()
  })

  it('builds solid hex theme: base configs with strict security and zero CSS vars / alpha colors', async() => {
    const { buildMermaidThemeConfig } = await import('@/util/mermaidTheme')

    for (const appearance of APPEARANCES) {
      const cfg = buildMermaidThemeConfig(appearance)
      expect(cfg.theme).toBe('base')
      expect(cfg.securityLevel).toBe('strict')
      expect(cfg.htmlLabels).toBe(false)
      expect(cfg.flowchart.htmlLabels).toBe(false)
      expect(cfg.darkMode).toBe(appearance === 'dark')

      for (const [key, value] of Object.entries(cfg.themeVariables)) {
        if (key === 'darkMode') {
          expect(value, `${appearance}.${key}`).toBe(appearance === 'dark')
          continue
        }
        expect(value, `${appearance}.${key}`).toMatch(/^#[0-9A-Fa-f]{6}$/)
        expect(value, `${appearance}.${key}`).not.toMatch(/var\(|rgba?\(/i)
      }
    }

    const light = buildMermaidThemeConfig('light')
    const dark = buildMermaidThemeConfig('dark')
    const paper = buildMermaidThemeConfig('paper')

    expect(light.themeVariables.background).toBe('#FFFFFF')
    expect(dark.themeVariables.background).toBe('#1B1D21')
    expect(paper.themeVariables.background).toBe('#F8F8F6')

    expect(light.themeVariables.primaryColor).toBe('#EEF4FD')
    expect(dark.themeVariables.primaryColor).toBe('#212E42')
    expect(paper.themeVariables.primaryColor).toBe('#EAEFF5')

    expect(buildMermaidThemeConfig('unknown' as ApplicationAppearance)).toEqual(light)
  })

  it('passes WCAG AA contrast assertions across light, dark, and paper palettes (text >= 4.5:1, semantic borders/lines >= 3.0:1)', async() => {
    const { buildMermaidThemeConfig } = await import('@/util/mermaidTheme')

    for (const appearance of APPEARANCES) {
      const { themeVariables: t } = buildMermaidThemeConfig(appearance)

      const textPairs: Array<[string, string, string]> = [
        ['primaryTextColor/primaryColor', t.primaryTextColor, t.primaryColor],
        ['secondaryTextColor/secondaryColor', t.secondaryTextColor, t.secondaryColor],
        ['textColor/mainBkg', t.textColor, t.mainBkg],
        ['textColor/background', t.textColor, t.background],
        ['textColor/edgeLabelBackground', t.textColor, t.edgeLabelBackground],
        ['tertiaryTextColor/tertiaryColor', t.tertiaryTextColor, t.tertiaryColor],
        ['actorTextColor/actorBkg', t.actorTextColor, t.actorBkg],
        ['signalTextColor/background', t.signalTextColor, t.background],
        ['noteTextColor/noteBkgColor', t.noteTextColor, t.noteBkgColor],
        ['taskTextColor/taskBkgColor', t.taskTextColor, t.taskBkgColor],
        ['activeTaskTextColor/activeTaskBkgColor', t.activeTaskTextColor, t.activeTaskBkgColor],
        ['doneTaskTextColor/doneTaskBkgColor', t.doneTaskTextColor, t.doneTaskBkgColor],
        ['white/critBkgColor', '#FFFFFF', t.critBkgColor]
      ]
      for (const [label, fg, bg] of textPairs) {
        expect(contrastRatio(fg, bg), `${appearance} ${label}`).toBeGreaterThanOrEqual(4.5)
      }

      const strokePairs: Array<[string, string, string]> = [
        ['primaryBorderColor/background', t.primaryBorderColor, t.background],
        ['primaryBorderColor/primaryColor', t.primaryBorderColor, t.primaryColor],
        ['actorBorder/actorBkg', t.actorBorder, t.actorBkg],
        ['noteBorderColor/background', t.noteBorderColor, t.background],
        ['noteBorderColor/noteBkgColor', t.noteBorderColor, t.noteBkgColor],
        ['lineColor/background', t.lineColor, t.background],
        ['signalColor/background', t.signalColor, t.background],
        ['actorLineColor/background', t.actorLineColor, t.background],
        ['taskBorderColor/background', t.taskBorderColor, t.background],
        ['doneTaskBorderColor/background', t.doneTaskBorderColor, t.background],
        ['doneTaskBorderColor/doneTaskBkgColor', t.doneTaskBorderColor, t.doneTaskBkgColor],
        ['critBorderColor/background', t.critBorderColor, t.background]
      ]
      for (const [label, stroke, bg] of strokePairs) {
        expect(contrastRatio(stroke, bg), `${appearance} ${label}`).toBeGreaterThanOrEqual(3.0)
      }
    }
  })

  it('serializes concurrent mermaid.initialize + render calls across appearances and cleans up temp nodes on error', async() => {
    const { renderMermaidSerialized } = await import('@/util/mermaidTheme')

    let activeCount = 0
    let maxConcurrent = 0
    const callOrder: string[] = []

    mockMermaidRender.mockImplementation(async(id: string) => {
      activeCount += 1
      maxConcurrent = Math.max(maxConcurrent, activeCount)
      const initArg = mockMermaidInit.mock.calls.at(-1)?.[0] as { themeVariables?: { background?: string } }
      callOrder.push(`${id}:${initArg.themeVariables?.background ?? 'none'}`)
      await new Promise((resolve) => setTimeout(resolve, id === 'm-dark' ? 20 : 5))
      activeCount -= 1
      if (id === 'm-paper') {
        const temp = document.createElement('div')
        temp.id = `d${id}`
        document.body.appendChild(temp)
        throw new Error('syntax boom')
      }
      return { svg: `<svg data-id="${id}"></svg>` }
    })

    const pDark = renderMermaidSerialized('graph LR; A-->B', { id: 'm-dark', appearance: 'dark' })
    const pPaper = renderMermaidSerialized('graph LR; C-->D', { id: 'm-paper', appearance: 'paper' })
    const pLight = renderMermaidSerialized('graph LR; E-->F', { id: 'm-light', appearance: 'light' })

    const results = await Promise.allSettled([pDark, pPaper, pLight])
    expect(maxConcurrent).toBe(1)
    expect(callOrder).toEqual([
      'm-dark:#1B1D21',
      'm-paper:#F8F8F6',
      'm-light:#FFFFFF'
    ])
    expect(results[0]).toEqual({ status: 'fulfilled', value: '<svg data-id="m-dark"></svg>' })
    expect(results[1].status).toBe('rejected')
    expect(document.getElementById('dm-paper')).toBeNull()
    expect(results[2]).toEqual({ status: 'fulfilled', value: '<svg data-id="m-light"></svg>' })
    expect(mockMermaidInit).toHaveBeenCalledTimes(3)
    for (const [cfg] of mockMermaidInit.mock.calls) {
      expect(cfg.securityLevel).toBe('strict')
      expect(cfg.htmlLabels).toBe(false)
      expect(cfg.theme).toBe('base')
    }
  })

  it('keys svgCache by mermaid:<appearance>:<code>, clears stale cache on appearance switch, and keeps preview transparent', async() => {
    const { attachInkivayaDiagramTools } = await import('@/editor/inkivayaDiagramTools')
    const svgCache = new Map<string, string>()
    let currentAppearance: ApplicationAppearance = 'light'
    const renderMermaid = vi.fn(async(_code: string, theme: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" data-theme="${theme}"></svg>`
    )

    const container = document.createElement('div')
    const code = 'graph TD\nA-->B'
    const block = makeMermaidBlock(code, 0)
    container.appendChild(block)
    document.body.appendChild(container)
    document.documentElement.setAttribute('data-inkiva-appearance', 'light')

    const handle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => currentAppearance,
      renderMermaid,
      svgCache
    })

    try {
      await vi.waitFor(() => {
        expect(renderMermaid).toHaveBeenCalledTimes(1)
      })
      expect(renderMermaid).toHaveBeenLastCalledWith(code, 'light')
      expect(svgCache.has(`mermaid:light:${code}`)).toBe(true)

      const styleText = document.getElementById('inkivaya-diagram-tools-style')?.textContent ?? ''
      expect(styleText).toMatch(/\.mu-diagram-preview\s*\{[^}]*background:\s*transparent/)

      // Switch to paper theme -> old light cache cleared, paper rendered
      currentAppearance = 'paper'
      document.documentElement.setAttribute('data-inkiva-appearance', 'paper')
      await vi.waitFor(() => {
        expect(renderMermaid).toHaveBeenCalledTimes(2)
      })
      expect(renderMermaid).toHaveBeenLastCalledWith(code, 'paper')
      expect(svgCache.has(`mermaid:light:${code}`)).toBe(false)
      expect(svgCache.has(`mermaid:paper:${code}`)).toBe(true)

      // Switch to dark theme -> old paper cache cleared, dark rendered
      currentAppearance = 'dark'
      document.documentElement.setAttribute('data-inkiva-appearance', 'dark')
      await vi.waitFor(() => {
        expect(renderMermaid).toHaveBeenCalledTimes(3)
      })
      expect(renderMermaid).toHaveBeenLastCalledWith(code, 'dark')
      expect(svgCache.has(`mermaid:paper:${code}`)).toBe(false)
      expect(svgCache.has(`mermaid:dark:${code}`)).toBe(true)
    } finally {
      handle.dispose()
    }
  })

  it('forwards appearance into diagramNodeViewPlugin and re-renders when appearance changes', async() => {
    const { createDiagramNodeViewPlugin } = await import('@/editor/plugins/builtin/diagramNodeViewPlugin')
    let appearance: ApplicationAppearance = 'light'
    const renderDiagram = vi.fn(async(_lang: string, _code: string, _signal: AbortSignal, theme?: ApplicationAppearance) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" data-theme="${theme ?? 'none'}"></svg>`
    )
    const plugin = createDiagramNodeViewPlugin({
      schedule: (cb) => {
        cb()
        return () => {}
      },
      getAppearance: () => appearance,
      renderDiagram
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const instance = plugin.provider.mount({
      blockId: 1,
      blockIndex: 0,
      blockKind: 5,
      rawText: '```mermaid\ngraph LR\nA-->B\n```',
      factory: {
        createElement: (tag: string) => document.createElement(tag),
        createTextNode: (text: string) => document.createTextNode(text)
      },
      container,
      dispatchCommand: () => false,
      commitBlockText: () => false
    } as unknown as Parameters<typeof plugin.provider.mount>[0])

    expect(instance).not.toBeNull()
    await vi.waitFor(() => {
      expect(renderDiagram).toHaveBeenCalledTimes(1)
    })
    expect(renderDiagram.mock.calls[0]?.[3]).toBe('light')
    expect(container.querySelector('.iv-diagram-block')?.getAttribute('data-diagram-theme')).toBe('light')

    appearance = 'dark'
    instance?.update({
      blockIndex: 0,
      rawText: '```mermaid\ngraph LR\nA-->B\n```'
    })

    await vi.waitFor(() => {
      expect(renderDiagram).toHaveBeenCalledTimes(2)
    })
    expect(renderDiagram.mock.calls[1]?.[3]).toBe('dark')
    expect(container.querySelector('.iv-diagram-block')?.getAttribute('data-diagram-theme')).toBe('dark')
    instance?.unmount()
  })

  it('removes mermaidInitDone lock in inkivayaExportEnhance and forwards target appearance dynamically', async() => {
    const enhanceSrc = readRenderer('util/inkivayaExportEnhance.ts')
    expect(enhanceSrc).not.toContain('mermaidInitDone')

    const { enhanceInkivayaExportHtml } = await import('@/util/inkivayaExportEnhance')
    const sampleHtml = '<figure class="mu-diagram-block" data-diagram-lang="mermaid"><pre class="mu-diagram-source"><code class="language-mermaid">graph LR\nA--&gt;B</code></pre></figure>'

    mockMermaidRender.mockImplementation(async(id: string) => {
      const initArg = mockMermaidInit.mock.calls.at(-1)?.[0] as { themeVariables?: { background?: string } }
      return { svg: `<svg data-id="${id}" data-bg="${initArg.themeVariables?.background ?? ''}"></svg>` }
    })

    const darkOut = await enhanceInkivayaExportHtml(sampleHtml, { appearance: 'dark' })
    const paperOut = await enhanceInkivayaExportHtml(sampleHtml, { appearance: 'paper' })
    const lightOut = await enhanceInkivayaExportHtml(sampleHtml, { appearance: 'light' })

    expect(darkOut).toContain('data-bg="#1B1D21"')
    expect(paperOut).toContain('data-bg="#F8F8F6"')
    expect(lightOut).toContain('data-bg="#FFFFFF"')
    expect(mockMermaidInit).toHaveBeenCalledTimes(3)
  })

  it('forces light appearance for printOptimization PDF exports while honoring appearance for styled HTML', async() => {
    const headlessMod = await import('@/util/headlessMarkdownRenderer')
    const renderStandaloneDocument = vi.fn(async() => '<!doctype html><html><body>\n  <article class="markdown-body"><p>hi</p></article>\n</body></html>')
    headlessMod.registerHeadlessMarkdownRenderer('inkivaya', () => ({
      renderFragment: vi.fn(async() => '<p>hi</p>'),
      renderStandaloneDocument
    }))

    try {
      const { exportStyledHTML } = await import('@/util/exportHtml')
      await exportStyledHTML(undefined, '# Title', {
        appearance: 'dark',
        printOptimization: false
      })
      expect(renderStandaloneDocument).toHaveBeenLastCalledWith(
        '# Title',
        expect.objectContaining({ appearance: 'dark' })
      )

      await exportStyledHTML(undefined, '# Title', {
        appearance: 'dark',
        printOptimization: true
      })
      expect(renderStandaloneDocument).toHaveBeenLastCalledWith(
        '# Title',
        expect.objectContaining({ appearance: 'light' })
      )
    } finally {
      headlessMod.resetHeadlessMarkdownRendererRegistry()
    }
  })

  it('upgrades editor.vue getMermaidTheme to ApplicationAppearance and keeps ImageLightbox mermaid adaptive across themes', () => {
    const editorSrc = readRenderer('components/editorWithTabs/editor.vue')
    expect(editorSrc).toContain('getMermaidTheme: () => getApplicationAppearance(theme.value)')

    const lightboxSrc = readRenderer('components/lightbox/ImageLightbox.vue')
    expect(lightboxSrc).toMatch(/ADAPTIVE_DARK_DIAGRAM_TYPES\s*=\s*new Set\(\[[^\]]*'mermaid'/)
    expect(lightboxSrc).toMatch(/\.inkiva-lightbox-media-wrap\.is-diagram\s*\{[^}]*background:\s*var\(--surface-editor/)
  })
})
