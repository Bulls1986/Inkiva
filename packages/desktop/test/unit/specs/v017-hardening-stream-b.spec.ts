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
    const src = readSrc('packages/desktop/src/renderer/src/editor/inkivayaFloatTools.ts')
    expect(src).toContain("addEventListener('resize'")
    expect(src).toContain("removeEventListener('resize'")
    expect(src).toContain('copyHide')
  })

  it('does not silently fall back to findFirstMarkdownLinkSpan inside commit()', () => {
    const src = readSrc('packages/desktop/src/renderer/src/editor/inkivayaFloatTools.ts')
    const commitIdx = src.indexOf('const commit = ()')
    const commitBody = src.slice(commitIdx, commitIdx + 1200)
    expect(commitBody).not.toContain('findFirstMarkdownLinkSpan')
  })
})

describe('v0.17.0 hardening Stream B: wiring & propagation contracts', () => {
  it('SplitSecondaryPaneController exposes setOptions', () => {
    const ctrl = createSplitSecondaryPaneController({} as Parameters<typeof createSplitSecondaryPaneController>[0])
    expect(typeof (ctrl as unknown as { setOptions?: unknown }).setOptions).toBe('function')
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
  })
})
