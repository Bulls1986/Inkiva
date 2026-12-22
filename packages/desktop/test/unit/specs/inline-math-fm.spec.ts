import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { attachInkivayaMathTools } from '@/editor/inkivayaMathTools'

const DESKTOP_ROOT = resolve(__dirname, '../../..')

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25))
}

describe('PR-F5: lazy KaTeX math tools & frontmatter deduplication', () => {
  it('does not invoke KaTeX loader when document contains no math elements', async() => {
    const container = document.createElement('div')
    container.innerHTML = '<p>普通正文，没有公式。</p>'
    document.body.appendChild(container)
    const loadSpy = vi.fn(async() => {})

    const handle = attachInkivayaMathTools({
      container,
      renderMath: loadSpy
    })
    await flushMicrotasks()

    expect(loadSpy).not.toHaveBeenCalled()
    handle.dispose()
    container.remove()
  })

  it('renders inline $E = mc^2$ and block $$...$$ lazily with KaTeX into .katex / .katex-display', async() => {
    const container = document.createElement('div')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.className = 'editor-component'
    container.innerHTML = [
      '<p>质能方程 <span class="mu-math" data-math-tex="E = mc^2"><span class="mu-syntax-marker">$</span><span class="mu-math-source">E = mc^2</span><span class="mu-syntax-marker">$</span></span></p>',
      '<figure class="mu-math-block" data-block-kind="math-block" data-math-tex="C_{total} = \\sum_{i=1}^{n} x_i"><div class="mu-math-container"><pre class="mu-math-source">$$\nC_{total} = \\sum_{i=1}^{n} x_i\n$$</pre></div></figure>'
    ].join('')
    document.body.appendChild(container)

    const handle = attachInkivayaMathTools({ container })
    await flushMicrotasks()

    const inlineMath = container.querySelector('.mu-math') as HTMLElement
    const inlineRender = inlineMath.querySelector('.mu-math-render') as HTMLElement
    expect(inlineMath.getAttribute('data-math-rendered')).toBe('true')
    expect(inlineRender).not.toBeNull()
    expect(inlineRender.getAttribute('contenteditable')).toBe('false')
    expect(inlineRender.querySelector('.katex')).not.toBeNull()

    const blockMath = container.querySelector('.mu-math-block') as HTMLElement
    const blockPreview = blockMath.querySelector('.mu-math-preview') as HTMLElement
    expect(blockMath.getAttribute('data-math-rendered')).toBe('true')
    expect(blockPreview).not.toBeNull()
    expect(blockPreview.getAttribute('contenteditable')).toBe('false')
    expect(blockPreview.querySelector('.katex-display')).not.toBeNull()

    handle.dispose()
    container.remove()
  })

  it('keeps inkivayaMathTools free of top-level static katex imports', () => {
    const src = readFileSync(resolve(DESKTOP_ROOT, 'src/renderer/src/editor/inkivayaMathTools.ts'), 'utf8')
    expect(src).not.toMatch(/^\s*import\s+.*['"]katex['"]/m)
    expect(src).toMatch(/import\(\s*['"]katex['"]\s*\)/)
  })

  it('hides duplicate frontmatter and toggles math source/preview on .mu-active in CSS and editor.vue', () => {
    const css = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )
    expect(css).toContain("[data-hide-frontmatter='true'] [data-block-kind='frontmatter']")
    expect(css).toMatch(/display:\s*none/)
    expect(css).toContain('.mu-math-render')
    expect(css).toContain('.mu-math-source')
    expect(css).toContain('mark')

    const editorVue = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain(':data-hide-frontmatter=')
    expect(editorVue).toContain('attachInkivayaMathTools')
  })

  it('skips table cells in attachInkivayaMathTools and keeps table .mu-math-render visible under .mu-active', async() => {
    const container = document.createElement('div')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    container.className = 'editor-component'
    container.innerHTML = [
      '<table class="mu-table mu-active"><tbody><tr>',
      '<td class="mu-table-cell"><span class="mu-table-cell-content"><span class="mu-math" data-math-tex="x|y"><span class="mu-syntax-marker">$</span><span class="mu-math-source">x|y</span><span class="mu-syntax-marker">$</span></span></span></td>',
      '<td class="mu-table-cell"><span class="mu-table-cell-content"><span class="mu-math-render" data-math-raw="$x|y$"><span class="katex">x|y</span></span></span></td>',
      '</tr></tbody></table>',
      '<p class="mu-active"><span class="mu-math" data-math-tex="E = mc^2"><span class="mu-syntax-marker">$</span><span class="mu-math-source">E = mc^2</span><span class="mu-syntax-marker">$</span></span></p>'
    ].join('')
    document.body.appendChild(container)

    const renderSpy = vi.fn(async(target: HTMLElement, tex: string) => {
      const katex = document.createElement('span')
      katex.className = 'katex'
      katex.textContent = tex
      target.appendChild(katex)
    })

    const handle = attachInkivayaMathTools({ container, renderMath: renderSpy })
    await flushMicrotasks()

    const tableMath = container.querySelector('table.mu-table .mu-math') as HTMLElement
    expect(tableMath.getAttribute('data-math-rendered')).toBeNull()
    expect(tableMath.querySelector('.mu-math-render')).toBeNull()

    const tableRender = container.querySelector('table.mu-table .mu-math-render[data-math-raw="$x|y$"]') as HTMLElement
    expect(tableRender).not.toBeNull()
    expect(tableRender.getAttribute('data-math-raw')).toBe('$x|y$')

    const paraMath = container.querySelector('p .mu-math') as HTMLElement
    expect(paraMath.getAttribute('data-math-rendered')).toBe('true')
    expect(renderSpy).toHaveBeenCalledTimes(1)

    const css = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )
    expect(css).toMatch(/table\.mu-table\s+\.mu-math-render[\s\S]*display:\s*inline-block/)
    expect(css).toContain("table.mu-table.mu-active .mu-math[data-math-rendered='true'] > .mu-math-render")
    expect(css).toContain(".mu-active table.mu-table .mu-math[data-math-rendered='true'] > .mu-math-render")

    handle.dispose()
    container.remove()
  })

  it('prevents inline .mu-math-render from resolving percentage --editor-area-width against .mu-math (BUG-1)', () => {
    const inlineCss = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inlineSyntax.css'),
      'utf8'
    )
    const surfaceCss = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )

    // When --editor-area-width is `calc(100px + 80%)`, subtracting 100px yields
    // `max-width: 80%`, which resolves against shrink-wrapped `.mu-math` and clips
    // short inline KaTeX formulas (e.g. $E = mc^2$ shrunk from 84px to 67px).
    expect(inlineCss).not.toMatch(/\.mu-math\s*>\s*\.mu-math-render\s*\{[^}]*--editor-area-width/)
    expect(inlineCss).toMatch(/\.mu-math\s*\{[^}]*max-width:\s*100%/)
    expect(inlineCss).toMatch(/\.mu-hide\.mu-math\s*>\s*\.mu-math-render\s*\{[^}]*max-width:\s*100%/)

    // Inkivaya surface caps the inline host and rendered span to the containing block width
    // so normal formulas expand in full with no scrollbar while ultra-long ones scroll safely.
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+\.mu-math\s*\{[^}]*max-width:\s*100%/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+\.mu-math\[data-math-rendered='true'\]\s*>\s*\.mu-math-render\s*\{[^}]*max-width:\s*100%/
    )
  })

  it('styles Inkivaya links and <kbd> keycaps and forwards createElementNS for callout icons (UI-P1-1, UI-P1-2, UI-P2-1)', async() => {
    const surfaceCss = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )

    // UI-P1-1: rendered inline links must use high-contrast accent token + underline.
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+a(?:\.mu-link)?\s*\{[^}]*color:\s*var\(--color-accent-text/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+a(?:\.mu-link)?\s*\{[^}]*text-decoration:\s*underline/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+a(?:\.mu-link)?\s*\{[^}]*text-underline-offset:\s*2px/
    )

    // UI-P1-2: <kbd> must render as a visible keycap in light and dark themes.
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+kbd\s*\{[^}]*font-size:\s*0\.85em/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+kbd\s*\{[^}]*padding:\s*1px\s+5px/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+kbd\s*\{[^}]*border-radius:/
    )
    expect(surfaceCss).toMatch(
      /\[data-inkiva-kernel='inkivaya'\]\s+kbd\s*\{[^}]*box-shadow:/
    )

    // UI-P2-1: browser DOM factory must forward createElementNS so alert/callout SVG icons render
    // in the SVG namespace instead of creating invisible HTMLUnknownElement placeholders.
    const { createBrowserDomFactory } = await import('@/editor/inkivayaEngineBridge')
    const factory = createBrowserDomFactory(document)
    expect(typeof factory.createElementNS).toBe('function')
    const svg = factory.createElementNS?.('http://www.w3.org/2000/svg', 'svg') as unknown as Element
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg')
  })
})
