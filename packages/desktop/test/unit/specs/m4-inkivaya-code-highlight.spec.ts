import { afterEach, describe, expect, it } from 'vitest'
import {
  attachInkivayaCodeHighlight,
  type InkivayaCodeHighlightHandle
} from '@/editor/inkivayaCodeHighlight'

const makeCodeBlock = (lang: string, body: string, idx = 0): HTMLElement => {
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

describe('M4-Wave 12B: inkivayaCodeHighlight', () => {
  let handle: InkivayaCodeHighlightHandle | null = null

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
    document.getElementById('inkivaya-code-highlight-style')?.remove()
  })

  it('renders Prism span.token.keyword overlay without mutating Inkivaya contentSpan text nodes', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const block = makeCodeBlock('js', 'const answer = 42')
    container.appendChild(block)
    document.body.appendChild(container)

    const bodySpan = block.querySelector('[data-code-body="true"]')
    expect(bodySpan).not.toBeNull()
    const originalTextNode = bodySpan?.firstChild
    expect(originalTextNode).not.toBeNull()

    handle = attachInkivayaCodeHighlight({ container })

    const keyword = block.querySelector('span.token.keyword')
    expect(keyword).not.toBeNull()
    expect(keyword?.textContent).toBe('const')
    // Must not mutate the editable content span's text node
    expect(bodySpan?.firstChild).toBe(originalTextNode)
    expect(bodySpan?.textContent).toBe('const answer = 42')
    // Overlay must be aria-hidden and cleaned up on dispose
    const overlay = block.querySelector('.mu-code-highlight-overlay')
    expect(overlay?.getAttribute('aria-hidden')).toBe('true')
    handle.dispose()
    handle = null
    expect(block.querySelector('.mu-code-highlight-overlay')).toBeNull()
  })

  it('skips diagram languages (mermaid, plantuml) and empty code blocks', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const mermaid = makeCodeBlock('mermaid', 'graph TD\nA-->B', 0)
    const plantuml = makeCodeBlock('plantuml', '@startuml\nA->B\n@enduml', 1)
    const empty = makeCodeBlock('js', '', 2)
    container.append(mermaid, plantuml, empty)
    document.body.appendChild(container)

    handle = attachInkivayaCodeHighlight({ container })

    expect(mermaid.querySelector('.mu-code-highlight-overlay')).toBeNull()
    expect(plantuml.querySelector('.mu-code-highlight-overlay')).toBeNull()
    expect(empty.querySelector('.mu-code-highlight-overlay')).toBeNull()
  })

  it('registers theme-aware light keyword token styles without overriding body.dark', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    handle = attachInkivayaCodeHighlight({ container })

    const style = document.getElementById('inkivaya-code-highlight-style')
    expect(style?.textContent).toContain('body:not(.dark)')
    expect(style?.textContent).toContain('.token.keyword')
    expect(style?.textContent).toContain('var(--color-accent)')
  })

  it('defers MutationObserver highlighting while scrolling and highlights once scroll goes idle', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    handle = attachInkivayaCodeHighlight({ container })

    // Simulate active scroll followed by a newly mounted code block
    container.dispatchEvent(new Event('scroll'))
    const lateBlock = makeCodeBlock('js', 'const late = 1', 5)
    container.appendChild(lateBlock)

    // Immediately after mutation during scroll, no synchronous overlay work yet
    await Promise.resolve()
    expect(lateBlock.querySelector('.mu-code-highlight-overlay')).toBeNull()

    // Once idle timer expires, overlay is painted cleanly
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(lateBlock.querySelector('span.token.keyword')?.textContent).toBe('const')
  })

  it('clears stale data-code-highlighted overlay on no-language fenced code blocks reused from pool', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const plain = document.createElement('pre')
    plain.className = 'mu-code-block mu-fenced-code'
    plain.setAttribute('data-block-index', '3')
    // No data-code-lang attribute (plain ``` fence)
    plain.setAttribute('data-code-highlighted', 'true')
    const code = document.createElement('code')
    code.className = 'mu-code'
    const bodySpan = document.createElement('span')
    bodySpan.className = 'mu-codeblock-content'
    bodySpan.setAttribute('data-code-body', 'true')
    bodySpan.textContent = 'plain text body'
    const staleOverlay = document.createElement('span')
    staleOverlay.className = 'mu-code-highlight-overlay'
    staleOverlay.textContent = 'stale'
    code.append(bodySpan, staleOverlay)
    plain.appendChild(code)
    container.appendChild(plain)
    document.body.appendChild(container)

    handle = attachInkivayaCodeHighlight({ container })

    expect(plain.getAttribute('data-code-highlighted')).toBeNull()
    expect(plain.querySelector('.mu-code-highlight-overlay')).toBeNull()
    expect(plain.querySelector('.mu-code-header')).not.toBeNull()
    expect(plain.querySelector('.mu-code-toolbar')).toBeNull()
  })

  it('clears leftover .mu-code-toolbar on diagram blocks even when data-code-highlighted is absent', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const mermaid = makeCodeBlock('mermaid', 'graph TD\nA-->B', 4)
    const staleToolbar = document.createElement('div')
    staleToolbar.className = 'mu-code-toolbar'
    mermaid.appendChild(staleToolbar)
    container.appendChild(mermaid)
    document.body.appendChild(container)

    handle = attachInkivayaCodeHighlight({ container })

    expect(mermaid.querySelector('.mu-code-toolbar')).toBeNull()
    expect(mermaid.getAttribute('data-code-highlighted')).toBeNull()
  })

  it('localizes code block header controls and copy feedback based on getLocale', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const tsBlock = makeCodeBlock('ts', 'export const x = 1', 0)
    const emptyBlock = makeCodeBlock('', 'plain', 1)
    container.append(tsBlock, emptyBlock)
    document.body.appendChild(container)

    let currentLocale = 'en'
    handle = attachInkivayaCodeHighlight({
      container,
      getLocale: () => currentLocale
    })

    const copyBtn = tsBlock.querySelector('.mu-code-copy') as HTMLButtonElement | null
    const copyLabel = tsBlock.querySelector('.mu-code-copy-label')
    const emptyTrigger = emptyBlock.querySelector('.mu-lang-trigger')
    expect(copyBtn?.getAttribute('aria-label')).toBe('Copy code')
    expect(copyLabel?.textContent).toBe('Copy')
    expect(emptyTrigger?.getAttribute('aria-label')).toBe('Select code or diagram language')
    expect(emptyTrigger?.textContent).toContain('Select language')

    copyBtn?.click()
    expect(copyLabel?.textContent).toBe('Copied')

    // Switching locale to zh-CN updates non-copied headers on refresh
    copyBtn?.classList.remove('is-copied')
    currentLocale = 'zh-CN'
    handle.refresh()
    expect(copyLabel?.textContent).toBe('复制')
    expect(copyBtn?.getAttribute('aria-label')).toBe('复制代码')
    expect(emptyTrigger?.getAttribute('aria-label')).toBe('选择代码或图表语言')
  })
})
