import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  shiftMarkdownHeadings,
  shiftHeadingsInRange
} from '@shared/markdown/headingShift'
import { tokenizeSearchQuery } from '@/node/workspaceSearch'
import { lookupInlineLinkCandidates } from '@/services/inlineLinkAutocomplete'
import {
  renderEnhancedInkivayaFragment,
  enhanceInkivayaExportHtml,
  injectGithubMarkdownExportStyles
} from '@/util/inkivayaExportEnhance'
import { attachInkivayaFloatTools } from '@/editor/inkivayaFloatTools'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { createSplitSecondaryPaneController } from '@/components/editorWithTabs/splitSecondaryPaneController'

const repoRoot = resolve(__dirname, '../../../../..')
const readSrc = (rel: string): string => readFileSync(resolve(repoRoot, rel), 'utf-8')

describe('v0.17.0 hardening Stream B: headingShift & search', () => {
  it('handles UTF-8 BOM and ;;; frontmatter and does not swallow headings between two --- thematic breaks', () => {
    const bomDoc = '\uFEFF---\ntitle: Test\n---\n\n## Heading\n'
    const bomRes = shiftMarkdownHeadings(bomDoc, 'promote')
    expect(bomRes.markdown).toBe('\uFEFF---\ntitle: Test\n---\n\n# Heading\n')

    const semiDoc = ';;;\ntitle: Test\n;;;\n\n## Heading\n'
    const semiRes = shiftMarkdownHeadings(semiDoc, 'promote')
    expect(semiRes.markdown).toBe(';;;\ntitle: Test\n;;;\n\n# Heading\n')

    const hrDoc = '---\n\n## Real Heading\n\n---\n'
    const hrRes = shiftMarkdownHeadings(hrDoc, 'promote')
    expect(hrRes.markdown).toBe('---\n\n# Real Heading\n\n---\n')
  })

  it('shifts selection startOffset by deltaChars when left boundary is after # marker', () => {
    const doc = '## Hello World'
    // Select "Hello" (start=3, end=8)
    const res = shiftHeadingsInRange(doc, 3, 8, 'demote')
    expect(res.markdown).toBe('### Hello World')
    expect(res.nextStartOffset).toBe(4)
    expect(res.nextEndOffset).toBe(9)
  })

  it('deduplicates repeated tokens in tokenizeSearchQuery', () => {
    expect(tokenizeSearchQuery('meeting  meeting 2026 2026')).toEqual(['meeting', '2026'])
  })

  it('caps large workspace inline link candidates safely', async() => {
    const manyFiles = Array.from({ length: 10000 }, (_, i) => ({
      relativePath: `docs/note-${i}.md`
    }))
    const res = await lookupInlineLinkCandidates(
      {
        mode: 'file',
        query: 'note',
        sourcePath: '/ws/index.md',
        limit: 20
      },
      {
        listWorkspaceMarkdown: async() => ({
          workspaceRoot: '/ws',
          files: manyFiles
        })
      }
    )
    expect(res.length).toBeLessThanOrEqual(20)
  })
})

describe('v0.17.0 hardening Stream B: export enhance & dark/paper styles', () => {
  it('strict CommonMark callout fence rejects tab indentation and backtick info strings', async() => {
    const src = '\t```note\n> [!NOTE]\n> inside tab-indented line\n\t```\n\n```note`bad\n> [!NOTE]\n> inside backtick info\n```\n'
    const out = await renderEnhancedInkivayaFragment(src, async(md) => md)
    // Inside backtick-info-string (NOT a real fence!), the quote IS parsed as an alert;
    // ensure tab-indented fence is NOT treated as an opening code fence hiding valid alerts.
    expect(out).toContain('markdown-alert')
  })

  it('gives duplicate Mermaid diagrams unique SVG IDs and strips script tags', async() => {
    const fig = '<figure class="mu-diagram-block" data-diagram-lang="mermaid"><pre class="mu-diagram-source"><code class="language-mermaid">graph LR; A--&gt;B;</code></pre></figure>'
    const html = `${fig}\n${fig}`
    const out = await enhanceInkivayaExportHtml(html, {
      renderMermaid: async() =>
        '<svg id="m1"><defs><marker id="arr"></marker></defs><path marker-end="url(#arr)"/><script>alert(1)</script></svg>'
    })
    expect(out).not.toContain('<script')
    const idMatches = [...out.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])
    expect(idMatches.length).toBeGreaterThanOrEqual(4)
    expect(new Set(idMatches).size).toBe(idMatches.length)
  })

  it('injectGithubMarkdownExportStyles adapts styles for dark and paper appearances', async() => {
    const shell = '<html><head><title>T</title></head><body><article class="markdown-body">Hi</article></body></html>'
    const darkHtml = await injectGithubMarkdownExportStyles(shell, 'dark')
    expect(darkHtml).toContain('data-inkiva-appearance="dark"')
    const paperHtml = await injectGithubMarkdownExportStyles(shell, 'paper')
    expect(paperHtml).toContain('data-inkiva-appearance="paper"')
  })
})

describe('v0.17.0 hardening Stream B: inkivayaFloatTools', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('respects isLinkPopupHidden preference when hovering/clicking links', () => {
    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net')
    link.textContent = 'Inkiva'
    container.appendChild(link)
    document.body.appendChild(container)

    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Inkiva](https://inkiva.net)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      isLinkPopupHidden: () => true,
      getLocale: () => 'en'
    } as unknown as Parameters<typeof attachInkivayaFloatTools>[0])

    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      expect(document.querySelector('.mu-link-tools')).toBeNull()
    } finally {
      handle.dispose()
    }
  })

  it('localizes inline format toolbar & quick insert overlay in English without engineering jargon', () => {
    const src = readSrc('packages/desktop/src/renderer/src/editor/inkivayaFloatTools.ts')
    expect(src).not.toContain('+ 插件扩展位：安装图表插件后自动挂载')
    expect(src).toContain('Inline formatting')
    expect(src).toContain('Emoji picker')
    expect(src).toContain('Insert table')
    expect(src).toContain('Block actions')
  })

  it('clears copy-link timer on dispose and listens to window resize', () => {
    vi.useFakeTimers()
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const writeText = vi.fn(async() => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net')
    link.textContent = 'Inkiva'
    container.appendChild(link)
    document.body.appendChild(container)

    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Inkiva](https://inkiva.net)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      getLocale: () => 'en'
    })

    try {
      expect(addSpy.mock.calls.some(([type]) => type === 'resize')).toBe(true)

      // 1. Copy schedules 450ms auto-hide
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const copyBtn = document.querySelector('.mu-link-tools .item.copy') as HTMLElement | null
      expect(copyBtn).not.toBeNull()
      copyBtn!.click()
      expect(writeText).toHaveBeenCalledWith('https://inkiva.net')
      expect(copyBtn!.classList.contains('is-ok')).toBe(true)

      vi.advanceTimersByTime(440)
      expect(document.querySelector('.mu-link-tools')).not.toBeNull()
      vi.advanceTimersByTime(20)
      expect(document.querySelector('.mu-link-tools')).toBeNull()

      // 2. Re-hovering before 450ms cancels stale copyHide timer so popover stays open
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      ;(document.querySelector('.mu-link-tools .item.copy') as HTMLElement).click()
      vi.advanceTimersByTime(200)
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      vi.advanceTimersByTime(400)
      expect(document.querySelector('.mu-link-tools')).not.toBeNull()

      // 3. Clicking copy then disposing clears timer and detaches resize listener
      ;(document.querySelector('.mu-link-tools .item.copy') as HTMLElement).click()
      handle.dispose()
      expect(removeSpy.mock.calls.some(([type]) => type === 'resize')).toBe(true)
      vi.advanceTimersByTime(500)
      expect(document.querySelector('.mu-link-tools')).toBeNull()
    } finally {
      handle.dispose()
    }
  })

  it('does not silently rewrite the first duplicate link when commit() lacks an exact span', () => {
    const container = document.createElement('div')
    const link1 = document.createElement('a')
    link1.className = 'mu-link'
    link1.setAttribute('href', 'https://dup.example')
    link1.textContent = 'dup'
    const link2 = document.createElement('a')
    link2.className = 'mu-link'
    link2.setAttribute('href', 'https://dup.example')
    link2.textContent = 'dup'
    container.append(link1, document.createTextNode(' '), link2)
    document.body.appendChild(container)

    const applyEdit = vi.fn()
    const host = {
      captureSnapshot: () => ({
        toMarkdownString: () => '[dup](https://dup.example) [dup](https://dup.example)',
        release: () => {}
      }),
      applyGlobalEdit: applyEdit
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      getLocale: () => 'en'
    })

    try {
      link2.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const editBtn = document.querySelector('.mu-link-tools .item.edit') as HTMLElement | null
      expect(editBtn).not.toBeNull()
      editBtn!.click()

      const inputs = [...document.querySelectorAll('.mu-link-edit-panel input')] as HTMLInputElement[]
      expect(inputs.length).toBeGreaterThanOrEqual(2)
      const urlInput = inputs[1]
      urlInput.value = ''
      urlInput.dispatchEvent(new Event('input', { bubbles: true }))
      urlInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

      // Without an exact span, commit must close cleanly without mutating the document.
      expect(applyEdit).not.toHaveBeenCalled()
      expect(document.querySelector('.mu-link-edit-panel')).toBeNull()
    } finally {
      handle.dispose()
    }
  })
})

describe('v0.17.0 hardening Stream B: wiring & propagation contracts', () => {
  it('SplitSecondaryPaneController exposes setOptions', () => {
    const ctrl = createSplitSecondaryPaneController({} as Parameters<typeof createSplitSecondaryPaneController>[0])
    expect(typeof (ctrl as unknown as { setOptions?: unknown }).setOptions).toBe('function')
  })

  it('exportRenderer honors strictDoubleTildeStrikethrough for 3~5 and ~~done~~', async() => {
    const { loadMarkdownToHtml } = await import('@/util/exportRenderer')
    const { emitMarkdownArticleHtml } = await import('@inkiva/export-renderer')
    const sample = 'range 3~5 and ~single~ and ~~done~~'

    const articleStrict = emitMarkdownArticleHtml(sample, { strictDoubleTildeStrikethrough: true })
    expect(articleStrict).toContain('3~5')
    expect(articleStrict).toContain('~single~')
    expect(articleStrict).toContain('<del>done</del>')
    expect(articleStrict).not.toContain('<del>single</del>')

    const MarkdownToHtml = await loadMarkdownToHtml()
    const exporter = new MarkdownToHtml(sample)
    const rendered = await exporter.renderHtml({ strictDoubleTildeStrikethrough: true })
    expect(rendered).toContain('3~5')
    expect(rendered).toContain('~single~')
    expect(rendered).toContain('<del>done</del>')
    expect(rendered).not.toContain('<del>single</del>')

    const generated = await exporter.generate({
      title: 'Strict Tilde',
      strictDoubleTildeStrikethrough: true
    })
    expect(generated).toContain('3~5')
    expect(generated).toContain('<del>done</del>')
    expect(generated).not.toContain('<del>single</del>')
  })

  it('runHostCopyPaste suppresses single tilde strikethrough for 3~5 ~single~ ~~done~~', async() => {
    const { runHostCopyPaste } = await import('@/editor/editorHostActions')
    let capturedHtml = ''
    let capturedRichHtml = ''
    const host = {
      getSelectedText: () => '3~5 ~single~ ~~double~~',
      captureSnapshot: () => ({ toMarkdownString: () => '3~5 ~single~ ~~double~~', release: () => {} })
    } as unknown as EditorHostPort

    runHostCopyPaste(
      host,
      null,
      'copyAsHtml',
      (payload) => {
        capturedHtml = payload.plainText
      },
      { strictDoubleTildeStrikethrough: true }
    )
    expect(capturedHtml).toContain('<del>double</del>')
    expect(capturedHtml).not.toContain('<del>single</del>')
    expect(capturedHtml).toContain('3~5')
    expect(capturedHtml).toContain('~single~')

    runHostCopyPaste(
      host,
      null,
      'copyAsRich',
      (payload) => {
        capturedRichHtml = payload.html
      },
      { strictDoubleTildeStrikethrough: true }
    )
    expect(capturedRichHtml).toContain('<del>double</del>')
    expect(capturedRichHtml).not.toContain('<del>single</del>')
    expect(capturedRichHtml).toContain('3~5')
  })

  it('editor.vue wires isEncrypted to createLiveTabBridgeConsumer and hideLinkPopup to float tools', () => {
    const editorVue = readSrc('packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue')
    const bridgeIdx = editorVue.indexOf('consumerMod.createLiveTabBridgeConsumer(')
    const bridgeCall = editorVue.slice(bridgeIdx, bridgeIdx + 500)
    expect(bridgeCall).toContain('isEncrypted')

    const floatIdx = editorVue.indexOf('attachInkivayaFloatTools({')
    const floatCall = editorVue.slice(floatIdx, floatIdx + 600)
    expect(floatCall).toContain('isLinkPopupHidden')
  })

  it('BookExportDialog.vue uses semantic tokens instead of hardcoded #ffffff or --color-danger solid bg', () => {
    const src = readSrc('packages/desktop/src/renderer/src/components/bookExport/BookExportDialog.vue')
    expect(src).not.toContain('color: #ffffff;')
    expect(src).toContain('var(--color-danger-solid, #B91C1C)')
    expect(src).toContain('var(--text-on-accent)')
  })

  it('diagramNodeViewPlugin.ts observes data-inkiva-appearance attribute mutations', () => {
    const src = readSrc('packages/desktop/src/renderer/src/editor/plugins/builtin/diagramNodeViewPlugin.ts')
    expect(src).toContain('MutationObserver')
    expect(src).toContain('data-inkiva-appearance')
  })

  it('cross-entry export callers propagate strictDoubleTildeStrikethrough and appearance', () => {
    for (const rel of [
      'packages/desktop/src/renderer/src/components/batchExport/BatchExportDialog.vue',
      'packages/desktop/src/renderer/src/components/exportCenter/panes/BatchExportPane.vue',
      'packages/desktop/src/renderer/src/components/bookExport/BookExportDialog.vue',
      'packages/desktop/src/renderer/src/components/exportCenter/panes/BookExportPane.vue',
      'packages/desktop/src/renderer/src/components/slideshow/SlideshowOverlay.vue',
      'packages/desktop/src/renderer/src/components/editorWithTabs/EditorEmbedOverlay.vue',
      'packages/desktop/src/renderer/src/util/exportRenderer.ts',
      'packages/desktop/src/renderer/src/editor/editorHostActions.ts',
      'packages/desktop/src/renderer/src/store/publishCopy.ts'
    ]) {
      const src = readSrc(rel)
      expect(src, `${rel} should propagate strictDoubleTildeStrikethrough`).toContain('strictDoubleTildeStrikethrough')
    }

    for (const rel of [
      'packages/desktop/src/renderer/src/components/batchExport/BatchExportDialog.vue',
      'packages/desktop/src/renderer/src/components/exportCenter/panes/BatchExportPane.vue',
      'packages/desktop/src/renderer/src/components/slideshow/SlideshowOverlay.vue'
    ]) {
      const src = readSrc(rel)
      expect(src, `${rel} should propagate appearance`).toContain('appearance')
    }

    // Verify the 3 call sites flagged in PR #641 architecture review
    const editorVue = readSrc('packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue')
    const copyCallIdx = editorVue.indexOf('runHostCopyPaste(')
    const copyCall = editorVue.slice(copyCallIdx, copyCallIdx + 220)
    expect(copyCall).toContain('strictDoubleTildeStrikethrough')

    const publishCopy = readSrc('packages/desktop/src/renderer/src/store/publishCopy.ts')
    const publishCalls = publishCopy.match(/strictDoubleTildeStrikethrough:\s*preferencesStore\.strictDoubleTildeStrikethrough/g) ?? []
    expect(publishCalls.length).toBeGreaterThanOrEqual(2)
  })

  it('suppresses link hover micro-move right after Escape while allowing re-entry hover', () => {
    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net')
    link.textContent = 'Inkiva'
    container.appendChild(link)
    document.body.appendChild(container)

    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Inkiva](https://inkiva.net)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      getLocale: () => 'en'
    })

    try {
      container.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, clientY: 50, bubbles: true }))
      link.dispatchEvent(new MouseEvent('mouseover', { clientX: 50, clientY: 50, bubbles: true }))
      expect(document.querySelector('.mu-link-tools')).not.toBeNull()

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(document.querySelector('.mu-link-tools')).toBeNull()

      // Focus restore & micro-jitter at same coords stay dismissed
      link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      link.dispatchEvent(new MouseEvent('mouseover', { clientX: 51, clientY: 51, bubbles: true }))
      expect(document.querySelector('.mu-link-tools')).toBeNull()

      // Deliberate pointer leave + re-enter reopens popover
      link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
      link.dispatchEvent(new MouseEvent('mouseover', { clientX: 55, clientY: 55, bubbles: true }))
      expect(document.querySelector('.mu-link-tools')).not.toBeNull()
    } finally {
      handle.dispose()
    }
  })
})
