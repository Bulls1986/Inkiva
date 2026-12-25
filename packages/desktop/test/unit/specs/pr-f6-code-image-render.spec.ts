import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import {
  attachInkivayaCodeHighlight,
  type InkivayaCodeHighlightHandle
} from '@/editor/inkivayaCodeHighlight'
import {
  attachInkivayaImageTools,
  resolveInkivayaImageSrc,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'

const DESKTOP_ROOT = resolve(__dirname, '../../..')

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

const createStubHost = (): EditorHostPort => ({
  kernel: 'inkivaya',
  captureSnapshot: () => ({
    docVersion: 1,
    toUtf8Chunks: function * () {},
    toMarkdownString: () => '',
    release: () => {}
  }),
  replaceContent: () => {},
  on: () => () => {}
}) as unknown as EditorHostPort

describe('PR-F6: on-demand Prism highlighting/toolbar & reliable local/remote image rendering', () => {
  let codeHandle: InkivayaCodeHighlightHandle | null = null
  let imageHandle: InkivayaImageToolsHandle | null = null

  afterEach(() => {
    codeHandle?.dispose()
    codeHandle = null
    imageHandle?.dispose()
    imageHandle = null
    document.body.innerHTML = ''
    document.getElementById('inkivaya-code-highlight-style')?.remove()
    document.getElementById('inkivaya-image-tools-style')?.remove()
    vi.restoreAllMocks()
  })

  it('loads typescript, python, and bash grammars on demand, paints .token.keyword spans, and mounts badge + copy button', async() => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const tsBlock = makeCodeBlock('typescript', 'export interface User { id: string }', 0)
    const pyBlock = makeCodeBlock('python', 'def greet(name):\n  return name', 1)
    const bashBlock = makeCodeBlock('bash', 'if [ -f a.md ]; then echo ok; fi', 2)
    container.append(tsBlock, pyBlock, bashBlock)
    document.body.appendChild(container)

    codeHandle = attachInkivayaCodeHighlight({ container })

    // Allow dynamic Prism grammar imports to resolve and re-highlight
    await vi.waitFor(() => {
      expect(tsBlock.querySelectorAll('.mu-code-highlight-overlay .token.keyword').length).toBeGreaterThan(0)
      expect(pyBlock.querySelectorAll('.mu-code-highlight-overlay .token.keyword').length).toBeGreaterThan(0)
      expect(bashBlock.querySelectorAll('.mu-code-highlight-overlay .token.keyword').length).toBeGreaterThan(0)
    }, { timeout: 3000 })

    // In-block 34px header with clickable language trigger and copy button
    const header = tsBlock.querySelector('.mu-code-header') as HTMLElement | null
    expect(header).not.toBeNull()
    expect(header?.getAttribute('contenteditable')).toBe('false')
    expect(header?.textContent).toContain('typescript')
    expect(tsBlock.querySelector('.mu-code-lang-badge')).toBeNull()

    const copyBtn = tsBlock.querySelector('.mu-code-copy') as HTMLButtonElement | null
    expect(copyBtn).not.toBeNull()
    copyBtn?.click()
    await Promise.resolve()
    expect(writeText).toHaveBeenCalledWith('export interface User { id: string }')
    expect(copyBtn?.classList.contains('is-copied')).toBe(true)
    expect(copyBtn?.textContent).toContain('已复制')
  })

  it('safely URI-encodes spaces, CJK, and # in resolveInkivayaImageSrc()', () => {
    expect(resolveInkivayaImageSrc('./sample-banner.png', '/Users/demo/docs')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/Users/demo/docs/sample-banner.png')}`
    )
    expect(resolveInkivayaImageSrc('./子目录/图 片 #1.png', '/Users/demo/文档')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/Users/demo/文档/子目录/图 片 #1.png')}`
    )
  })

  it('mounts local file:// images immediately even offscreen, configures remote IO with root+300px, and sets readable fail-text on error', () => {
    const origIO = globalThis.IntersectionObserver
    const origInnerHeight = window.innerHeight
    const origGetRect = HTMLElement.prototype.getBoundingClientRect
    const observerConfigs: Array<IntersectionObserverInit | undefined> = []

    class MockIntersectionObserver {
      constructor(_cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
        observerConfigs.push(opts)
      }

      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }

    globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    HTMLElement.prototype.getBoundingClientRect = () => ({
      top: 1200,
      bottom: 1240,
      left: 0,
      right: 400,
      width: 400,
      height: 40,
      x: 0,
      y: 1200,
      toJSON: () => ({})
    })

    try {
      const container = document.createElement('div')
      container.className = 'editor-component'
      container.setAttribute('data-inkiva-kernel', 'inkivaya')
      const localP = document.createElement('p')
      localP.className = 'mu-paragraph'
      localP.textContent = '![banner](./sample-banner.png)'
      const remoteP = document.createElement('p')
      remoteP.className = 'mu-paragraph'
      remoteP.textContent = '![remote](https://example.com/pic.png)'
      container.append(localP, remoteP)
      document.body.appendChild(container)

      imageHandle = attachInkivayaImageTools({
        container,
        host: createStubHost(),
        isReadOnly: () => false,
        getDirname: () => '/Users/demo/docs',
        isRemoteImageBlocked: () => false
      })

      // Local offscreen image MUST mount <img> immediately without data-image-lazy="pending"
      const localWrapper = localP.querySelector('[data-inkivaya-image="true"]') as HTMLElement | null
      expect(localWrapper?.getAttribute('data-image-lazy')).toBeNull()
      const localImg = localP.querySelector('img') as HTMLImageElement | null
      expect(localImg).not.toBeNull()
      expect(localImg?.getAttribute('src')).toBe(
        `inkiva-media://local?path=${encodeURIComponent('/Users/demo/docs/sample-banner.png')}`
      )

      // Load error writes readable fail-text fallback including raw path hint
      localImg?.dispatchEvent(new Event('error'))
      expect(localWrapper?.classList.contains('mu-image-fail')).toBe(true)
      expect(localWrapper?.getAttribute('data-fail-text') ?? localWrapper?.textContent ?? '').toContain('./sample-banner.png')

      // Remote offscreen image stays lazy-pending with root=container & rootMargin='300px 0px'
      const remoteWrapper = remoteP.querySelector('[data-inkivaya-image="true"]') as HTMLElement | null
      expect(remoteWrapper?.getAttribute('data-image-lazy')).toBe('pending')
      expect(observerConfigs[0]?.root).toBe(container)
      expect(observerConfigs[0]?.rootMargin).toBe('300px 0px')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect
      globalThis.IntersectionObserver = origIO
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    }
  })

  it('wires editor.vue getDirname from currentFile.pathname and refreshes inkivayaImageTools on pathname change', () => {
    const editorVue = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).not.toContain('getDirname: () => window.DIRNAME ||')
    expect(editorVue).toMatch(/getDirname:\s*\(\)\s*=>[\s\S]{0,260}currentFile\.value\?\.pathname/)
    expect(editorVue).toMatch(/watch\(\s*\(\)\s*=>\s*\[currentFile\.value\?\.id,\s*currentFile\.value\?\.pathname\][\s\S]{0,500}inkivayaImageTools\?\.refresh\(\)/)
  })
})
