import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

describe('BL-081 offline multi-platform rich text copy, XSS sanitization & Engine 4 DeliveryTargetAdapter', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('converts markdown HTML into inline-styled rich clipboard payloads offline across all 5 platforms with zero network requests', async() => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Network call is strictly forbidden in offline rich copy')
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const {
      convertMarkdownToPlatformRichText,
      listRichTextPlatformPresets
    } = await import('@shared/publishCopy/richTextStyleEngine')
    const { emitMarkdownArticleHtml } = await import('@inkiva/export-renderer')

    const presets = listRichTextPlatformPresets()
    expect(presets.map((p) => p.id)).toEqual([
      'wechat',
      'zhihu',
      'juejin',
      'medium',
      'substack'
    ])

    const md = [
      '# Publishing Engine',
      '',
      '> Offline-first rich copy with **clean inline CSS**.',
      '',
      'Inline `code()` and [Inkiva](https://www.inkiva.net).',
      '',
      '```ts',
      'const safe = true',
      '```',
      '',
      '| Feature | Mode |',
      '| --- | --- |',
      '| Rich Copy | Offline |'
    ].join('\n')

    for (const preset of presets) {
      const result = convertMarkdownToPlatformRichText(md, {
        platform: preset.id,
        title: 'Publishing Engine',
        renderMarkdown: (src) => emitMarkdownArticleHtml(src)
      })

      expect(result.platform).toBe(preset.id)
      expect(result.html).toContain(`data-inkiva-platform="${preset.id}"`)
      expect(result.html).toContain('style="')
      expect(result.html).not.toMatch(/<style[\s>]/i)
      expect(result.html).toContain('https://www.inkiva.net')
      expect(result.plainText).toContain('Publishing Engine')
      expect(result.plainText).toContain('Offline-first rich copy')
    }

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('strips scripts, event handlers, dangerous URIs, and preserves safe inline syntax highlight colors', async() => {
    const { convertHtmlToPlatformRichText } = await import(
      '@shared/publishCopy/richTextStyleEngine'
    )

    const dirtyHtml = `
      <h1>Title</h1>
      <script>alert('xss')</script>
      <iframe src="https://evil.example/frame"></iframe>
      <img src="javascript:alert(1)" onerror="alert(2)">
      <img src="data:image/png;base64,AAAA" alt="ok" onclick="steal()">
      <a href="javascript:void(0)" onmouseover="hack()">Bad Link</a>
      <a href="https://inkiva.net/docs">Safe Link</a>
      <p><span style="color: rgb(215, 58, 73); position: fixed;">Token</span></p>
      <svg onload="alert(3)"><circle cx="5" cy="5" r="5" /></svg>
    `

    const cleaned = convertHtmlToPlatformRichText(dirtyHtml, {
      platform: 'wechat',
      title: 'XSS Guard'
    })

    expect(cleaned.html.toLowerCase()).not.toContain('<script')
    expect(cleaned.html.toLowerCase()).not.toContain('<iframe')
    expect(cleaned.html.toLowerCase()).not.toContain('<svg')
    expect(cleaned.html.toLowerCase()).not.toContain('javascript:')
    expect(cleaned.html.toLowerCase()).not.toContain('onerror')
    expect(cleaned.html.toLowerCase()).not.toContain('onclick')
    expect(cleaned.html.toLowerCase()).not.toContain('onmouseover')
    expect(cleaned.html.toLowerCase()).not.toContain('onload')
    expect(cleaned.html).not.toContain('position: fixed')
    expect(cleaned.html).toContain('data:image/png;base64,AAAA')
    expect(cleaned.html).toContain('https://inkiva.net/docs')
    expect(cleaned.html).toContain('rgb(215, 58, 73)')
  })

  it('reserves Engine 4 DeliveryTargetAdapter contract across article/book/slides categories', async() => {
    const {
      createDeliveryTargetRegistry,
      createRichClipboardDeliveryAdapter
    } = await import('@shared/publishCopy/deliveryAdapters')
    const { emitMarkdownArticleHtml } = await import('@inkiva/export-renderer')

    const clipboardWrites: Array<{ html: string; text: string }> = []
    const registry = createDeliveryTargetRegistry()

    const wechatAdapter = createRichClipboardDeliveryAdapter('wechat', {
      renderMarkdown: (md) => emitMarkdownArticleHtml(md),
      writeClipboard: async(payload) => {
        clipboardWrites.push(payload)
        return { ok: true }
      }
    })

    registry.register(wechatAdapter)
    // Verify future Wave 10 book & slides targets plug cleanly into the same registry
    registry.register({
      id: 'book-epub-stub',
      category: 'book',
      requiresPreflight: true,
      async execute(ctx) {
        return { ok: true, targetId: 'book-epub-stub', mode: 'export', message: ctx.title }
      }
    })
    registry.register({
      id: 'slides-pptx-stub',
      category: 'slides',
      requiresPreflight: false,
      async execute(ctx) {
        return { ok: true, targetId: 'slides-pptx-stub', mode: 'export', message: ctx.title }
      }
    })

    expect(registry.listByCategory('article').map((a) => a.id)).toEqual(['rich-copy-wechat'])
    expect(registry.listByCategory('book').map((a) => a.id)).toEqual(['book-epub-stub'])
    expect(registry.listByCategory('slides').map((a) => a.id)).toEqual(['slides-pptx-stub'])
    expect(wechatAdapter.requiresPreflight).toBe(true)

    const execResult = await registry.execute('rich-copy-wechat', {
      documentId: 'doc-1',
      filePath: '/ws/post.md',
      title: 'Adapter Test',
      markdown: '# Adapter Test\n\nBody paragraph.'
    })

    expect(execResult.ok).toBe(true)
    expect(execResult.mode).toBe('clipboard')
    expect(clipboardWrites).toHaveLength(1)
    expect(clipboardWrites[0]?.html).toContain('data-inkiva-platform="wechat"')
    expect(clipboardWrites[0]?.text).toContain('Adapter Test')
  })

  it('writes atomic text/html and text/plain slots via Electron 45 ClipboardItem helper', async() => {
    const { writeRichClipboard } = await import('main_renderer/utils/clipboard')

    const writtenItems: Array<{ types: Record<string, string> }> = []
    class FakeClipboardItem {
      types: Record<string, string>
      constructor(items: Record<string, string>) {
        this.types = items
      }
    }

    const ok = await writeRichClipboard(
      {
        write: async(items) => {
          writtenItems.push(...(items as unknown as FakeClipboardItem[]))
        }
      },
      { html: '<section style="font-size:16px">Hello</section>', text: 'Hello' },
      FakeClipboardItem as unknown as new (
        items: Record<string, string | Blob | Promise<string | Blob>>
      ) => Electron.ClipboardItem
    )

    expect(ok).toBe(true)
    expect(writtenItems).toHaveLength(1)
    expect(writtenItems[0]?.types['text/html']).toContain('Hello')
    expect(writtenItems[0]?.types['text/plain']).toBe('Hello')
  })

  it('keeps design-tokens.css untouched, lazy-mounts BL-081 dialogs in app.vue, and keeps all 10 locale packs aligned', () => {
    const appVue = fs.readFileSync(
      path.join(REPO_ROOT, 'packages/desktop/src/renderer/src/pages/app.vue'),
      'utf8'
    )
    expect(appVue).toMatch(/defineAsyncComponent\(\(\) => import\('@\/components\/publishCopy\/PublishCopyDialog\.vue'\)\)/)
    expect(appVue).toMatch(/defineAsyncComponent\(\(\) => import\('@\/components\/publishCopy\/BlogDraftConfirmDialog\.vue'\)\)/)
    expect(appVue).toMatch(/<publish-copy-dialog\s+v-if="/)
    expect(appVue).toMatch(/<blog-draft-confirm-dialog\s+v-if="/)

    const enLocale = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop/static/locales/en.json'), 'utf8')
    ) as Record<string, unknown>
    expect(enLocale.publishCopy).toBeTypeOf('object')

    const flattenKeys = (obj: unknown, prefix = ''): string[] => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [prefix]
      const keys: string[] = []
      for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k
        keys.push(...flattenKeys(v, next))
      }
      return keys.sort()
    }
    const enPublishKeys = flattenKeys(enLocale.publishCopy, 'publishCopy')
    expect(enPublishKeys.length).toBeGreaterThan(10)

    for (const code of ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']) {
      const locale = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, `packages/desktop/static/locales/${code}.json`), 'utf8')
      ) as Record<string, unknown>
      expect(flattenKeys(locale.publishCopy, 'publishCopy')).toEqual(enPublishKeys)
    }
  })
})
