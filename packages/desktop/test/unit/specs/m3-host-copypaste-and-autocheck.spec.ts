import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import { runHostCopyPaste } from '@/editor/editorHostActions'

const EDITOR_VUE_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs/editor.vue'
)
const EDITOR_HOST_ACTIONS_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/editor/editorHostActions.ts'
)

function createFakeHost(markdown: string, selectedText: string) {
  return {
    kernel: 'inkivaya',
    captureSnapshot: () => ({
      docVersion: 1,
      * toUtf8Chunks() {},
      toMarkdownString: () => markdown,
      release: () => {}
    }),
    getSelectedText: () => selectedText
  } as unknown as EditorHostPort
}

describe('M3-Stream B-3p: handleCopyPaste, autoCheck passthrough & batch-replace undo safety', () => {
  it('supports copyAsMarkdown, copyAsHtml, copyAsRich, and copyAsPlainText with and without selection', () => {
    const writes: Array<Record<string, string>> = []
    const dispatch = (
      mode: 'copyAsMarkdown' | 'copyAsHtml' | 'copyAsRich' | 'copyAsPlainText',
      selected: string
    ) => {
      const captured: Record<string, string> = {}
      const host = createFakeHost('# Title\n\n**bold** <script>alert(1)</script>\n', selected)
      const ok = runHostCopyPaste(host, null, mode, (payload) => {
        captured['text/plain'] = payload.plainText
        captured['text/html'] = payload.html
      })
      expect(ok).toBe(true)
      writes.push(captured)
      return captured
    }

    // With selection
    const mdSel = dispatch('copyAsMarkdown', '**bold** word')
    expect(mdSel['text/plain']).toBe('**bold** word')
    expect(mdSel['text/html']).toBe('')

    const htmlSel = dispatch('copyAsHtml', '**bold** <script>alert(1)</script>')
    expect(htmlSel['text/plain']).toContain('<strong>bold</strong>')
    expect(htmlSel['text/plain']).not.toContain('<script')
    expect(htmlSel['text/html']).toBe('')

    const richSel = dispatch('copyAsRich', '**bold** word')
    expect(richSel['text/html']).toContain('background-color:#ffffff')
    expect(richSel['text/html']).toContain('color:#1f2328')
    expect(richSel['text/html']).toContain('<strong>bold</strong>')
    expect(richSel['text/html']).not.toMatch(/\bmu-[\w-]+/)
    expect(richSel['text/html']).not.toMatch(/--bg-[\w-]+|var\(--/)
    expect(richSel['text/plain']).toBe('**bold** word')

    const plainSel = dispatch('copyAsPlainText', '**bold** word')
    expect(plainSel['text/plain']).toBe('bold word')
    expect(plainSel['text/html']).toBe('')

    const richMdDoc = '# Rich Title\n\nThis is **bold**, *italic*, ~~strike~~, and `code` with [link](https://example.com).\n\n> Quoted line\n\n- [x] Done task\n\n```ts\nconst x = 1 * 2\n```\n'
    const plainDocCaptured: Record<string, string> = {}
    expect(
      runHostCopyPaste(createFakeHost(richMdDoc, ''), null, 'copyAsPlainText', (payload) => {
        plainDocCaptured['text/plain'] = payload.plainText
        plainDocCaptured['text/html'] = payload.html
      })
    ).toBe(true)
    expect(plainDocCaptured['text/html']).toBe('')
    expect(plainDocCaptured['text/plain']).toContain('Rich Title')
    expect(plainDocCaptured['text/plain']).not.toContain('# Rich Title')
    expect(plainDocCaptured['text/plain']).not.toContain('**bold**')
    expect(plainDocCaptured['text/plain']).not.toContain('*italic*')
    expect(plainDocCaptured['text/plain']).not.toContain('~~strike~~')
    expect(plainDocCaptured['text/plain']).not.toContain('`code`')
    expect(plainDocCaptured['text/plain']).not.toContain('https://example.com')
    expect(plainDocCaptured['text/plain']).toContain('Quoted line')
    expect(plainDocCaptured['text/plain']).not.toContain('> Quoted line')
    expect(plainDocCaptured['text/plain']).toContain('Done task')
    expect(plainDocCaptured['text/plain']).toContain('const x = 1 * 2')
    expect(plainDocCaptured['text/plain']).not.toContain('```')

    // Without selection: falls back to full document snapshot
    const mdFull = dispatch('copyAsMarkdown', '')
    expect(mdFull['text/plain']).toContain('# Title')
    expect(mdFull['text/html']).toBe('')

    // Legacy Muya instance preferred when mounted
    const legacy = { copyAsMarkdown: vi.fn() }
    const sink = vi.fn()
    expect(runHostCopyPaste(createFakeHost('x', 'x'), legacy, 'copyAsMarkdown', sink)).toBe(true)
    expect(legacy.copyAsMarkdown).toHaveBeenCalledTimes(1)
    expect(sink).not.toHaveBeenCalled()
  })

  it('InkivayaHostAdapter.setOptions forwards autoCheck optionally to underlying engine', () => {
    const engineSetOptions = vi.fn()
    const adapter = new InkivayaHostAdapter()
    ;(adapter as unknown as { editor: { setOptions?: typeof engineSetOptions } }).editor = {
      setOptions: engineSetOptions
    }

    adapter.setOptions({ autoCheck: true })
    expect(engineSetOptions).toHaveBeenCalledWith({ autoCheck: true })
    expect(adapter.getOptions().autoCheck).toBe(true)
  })

  it('editor.vue wires copy/paste bus handlers, autoCheck watcher, and batch-replace undo-safe apply', () => {
    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')

    // handleCopyPaste fallback
    const cpStart = src.indexOf('const handleCopyPaste =')
    const cpEnd = src.indexOf('const insertImage =', cpStart)
    const cpBlock = src.slice(cpStart, cpEnd)
    expect(cpBlock).toContain('runHostCopyPaste(')

    // Inkivaya bus registrations
    const mountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const mountEnd = src.indexOf('const muya = markRaw', mountStart)
    const mountBlock = src.slice(mountStart, mountEnd)
    expect(mountBlock).toContain("registerBusHandler('copyAsMarkdown', handleCopyPaste)")
    expect(mountBlock).toContain("registerBusHandler('copyAsHtml', handleCopyPaste)")
    expect(mountBlock).toContain("registerBusHandler('copyAsRich', handleCopyPaste)")
    expect(mountBlock).toContain("registerBusHandler('copyAsPlainText', handleCopyPaste)")
    expect(mountBlock).toContain('autoCheck: Boolean(options.autoCheck)')

    // watch(autoCheck) forwards to Inkivaya host
    const acStart = src.indexOf('watch(autoCheck,')
    const acEnd = src.indexOf('watch(codeFontSize,', acStart)
    const acBlock = src.slice(acStart, acEnd)
    expect(acBlock).toContain('editorHostPort.value?.setOptions({ autoCheck: value })')

    // batch-replace preserves undo stack on Inkivaya live tab
    const fcStart = src.indexOf('const handleFileChange =')
    const fcEnd = src.indexOf('closeLatexCompletion()', fcStart)
    const fcBlock = src.slice(fcStart, fcEnd)
    expect(fcBlock).toContain('isBatchReplace')
    expect(fcBlock).toMatch(/applyHostMarkdown\(\s*host,\s*null,\s*newMarkdown\b/)
  })

  it('uses @inkiva/export-renderer emitMarkdownArticleHtml without @inkiva/inkivaya renderCommonMarkToHtml and strips outer article wrapper', () => {
    const actionsSrc = readFileSync(EDITOR_HOST_ACTIONS_PATH, 'utf8')
    expect(actionsSrc).not.toContain('renderCommonMarkToHtml')
    expect(actionsSrc).not.toMatch(/from\s+['"]@inkiva\/inkivaya['"]/)
    expect(actionsSrc).toMatch(/import\s*\{[^}]*\bemitMarkdownArticleHtml\b[^}]*\}\s*from\s*['"]@inkiva\/export-renderer['"]/)

    const assertNoUnsafeDomOrWrapper = (html: string) => {
      expect(html).toContain('<strong>bold</strong>')
      expect(html).not.toContain('<article')
      expect(html).not.toContain('</article>')
      expect(html).not.toContain('<script')
      expect(html).not.toContain('<img')
      const doc = new DOMParser().parseFromString(html, 'text/html')
      expect(doc.querySelector('script, img, iframe, object, embed')).toBeNull()
      expect(doc.querySelector('[onerror]')).toBeNull()
    }

    const capturedHtml: Record<string, string> = {}
    const xssSample = '**bold** <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>'
    runHostCopyPaste(createFakeHost(xssSample, xssSample), null, 'copyAsHtml', (payload) => {
      capturedHtml.plain = payload.plainText
      capturedHtml.html = payload.html
    })
    assertNoUnsafeDomOrWrapper(capturedHtml.plain)
    expect(capturedHtml.html).toBe('')

    const capturedRich: Record<string, string> = {}
    runHostCopyPaste(createFakeHost(xssSample, xssSample), null, 'copyAsRich', (payload) => {
      capturedRich.plain = payload.plainText
      capturedRich.html = payload.html
    })
    assertNoUnsafeDomOrWrapper(capturedRich.html)
    expect(capturedRich.plain).toBe(xssSample)
  })

  it('dispatches plain-text-only paste event on Inkivaya host for pasteAsPlainText', async() => {
    const root = document.createElement('div')
    root.setAttribute('data-inkiva-editor-root', 'true')
    document.body.appendChild(root)

    let capturedPlain = ''
    let capturedHtml = 'unset'
    const onPaste = (ev: Event) => {
      const ce = ev as ClipboardEvent
      capturedPlain = ce.clipboardData?.getData('text/plain') ?? ''
      capturedHtml = ce.clipboardData?.getData('text/html') ?? ''
    }
    root.addEventListener('paste', onPaste)

    const payload = '**NOT_BOLD** <span>LITERAL_PLAIN</span>'
    const prevElectron = (window as unknown as { electron?: unknown }).electron
    ;(window as unknown as { electron?: unknown }).electron = {
      clipboard: {
        readText: vi.fn().mockResolvedValue(payload)
      }
    }

    try {
      const handled = runHostCopyPaste(createFakeHost('start', ''), null, 'pasteAsPlainText')
      expect(handled).toBe(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(capturedPlain).toBe(payload)
      expect(capturedHtml).toBe('')
    } finally {
      root.removeEventListener('paste', onPaste)
      root.remove()
      ;(window as unknown as { electron?: unknown }).electron = prevElectron
    }
  })
})
