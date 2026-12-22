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
})
