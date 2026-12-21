import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: {
        sep: string
        join?: (...parts: string[]) => string
        resolve?: (...parts: string[]) => string
      }
      DIRNAME?: string
    }
  }
  w.window ??= {}
  w.window.path ??= {
    sep: '/',
    join: (...parts: string[]) => parts.join('/'),
    resolve: (...parts: string[]) =>
      parts.join('/').replace(/\/\.\//g, '/').replace(/\/{2,}/g, '/')
  }
  w.window.DIRNAME = '/docs'
})

import {
  getHeadlessMarkdownRenderer,
  registerHeadlessMarkdownRenderer,
  resetHeadlessMarkdownRendererRegistry,
  type HeadlessMarkdownRenderer,
  type MarkdownExportRendererPort
} from '@/util/headlessMarkdownRenderer'
import { exportStyledHTML } from '@/util/exportHtml'
import { getHtmlToc } from '@/util/pdf'

const repositoryRoot = path.resolve(process.cwd(), '../..')
const rendererSrc = path.join(repositoryRoot, 'packages/desktop/src/renderer/src')

afterEach(() => {
  resetHeadlessMarkdownRendererRegistry()
  delete process.env.INKIVA_KERNEL
  delete process.env.INKIVA_EXPORT_RENDERER
})

describe('headless markdown export decoupling (MarkdownExportRendererPort)', () => {
  it('routes default export and legacy INKIVA_KERNEL=muya requests through @inkiva/export-renderer without @muyajs/core', async() => {
    const customInkivaya: MarkdownExportRendererPort = {
      renderFragment: vi.fn(async(md: string) => `<article class="markdown-body"><p>iv:${md}</p></article>`),
      renderStandaloneDocument: vi.fn(async(md: string) => `<!doctype html><html><body><article class="markdown-body"><p>iv:${md}</p></article></body></html>`)
    }
    const customMuya: MarkdownExportRendererPort = {
      renderFragment: vi.fn(async(md: string) => `<article class="markdown-body"><p>muya:${md}</p></article>`),
      renderStandaloneDocument: vi.fn(async(md: string) => `<!doctype html><html><body><article class="markdown-body"><p>muya:${md}</p></article></body></html>`)
    }
    registerHeadlessMarkdownRenderer('inkivaya', () => customInkivaya)
    registerHeadlessMarkdownRenderer('muya', () => customMuya)

    expect(getHeadlessMarkdownRenderer()).toBe(customInkivaya)
    process.env.INKIVA_KERNEL = 'muya'
    expect(getHeadlessMarkdownRenderer()).toBe(customInkivaya)

    const source = fs.readFileSync(path.join(rendererSrc, 'util/headlessMarkdownRenderer.ts'), 'utf8')
    expect(source).not.toMatch(/import\(\s*['"]@muyajs\/core['"]\s*\)/)
  })

  it('defaults to @inkiva/export-renderer when INKIVA_KERNEL=inkivaya without any mock or Muya instance', async() => {
    process.env.INKIVA_KERNEL = 'inkivaya'

    const toc = getHtmlToc([
      { lvl: 1, content: 'Getting Started' },
      { lvl: 2, content: 'API' },
      { lvl: 2, content: 'API' }
    ], {})
    const md = [
      '# Getting Started',
      '',
      '[TOC]',
      '',
      '## API',
      '',
      '## **API**',
      '',
      '<!-- pagebreak -->',
      '',
      '![pic](./pic.png)',
      '',
      '[doc](./doc.pdf)',
      '',
      '<script>alert(1)</script>'
    ].join('\n')

    const html = await exportStyledHTML(undefined, md, {
      title: 'Inkivaya Export',
      dir: 'rtl',
      toc,
      printOptimization: true
    })

    expect(html).toContain('<html lang="en" dir="rtl">')
    expect(html).toContain('<title>Inkivaya Export</title>')
    expect(html).toContain('toc-container')
    expect(html).toContain('id="api"')
    expect(html).toContain('id="api-1"')
    expect(html).toContain('href="#api-1"')
    expect(html).toContain('class="mu-page-break"')
    expect(html).toContain('data-page-break="true"')
    expect(html).toContain('data-inkiva-page-break="true"')
    expect(html).toContain('src="file:///docs/pic.png"')
    expect(html).toContain('href="file:///docs/doc.pdf"')
    expect(html).not.toContain('<script>')
  })

  it('supports opting into @inkiva/export-renderer via INKIVA_EXPORT_RENDERER=inkivaya even on muya kernel', async() => {
    process.env.INKIVA_EXPORT_RENDERER = 'inkivaya'
    const fragment = await getHeadlessMarkdownRenderer('muya').renderFragment('# Slide\n\n> [!TIP]\n> Fast!')
    expect(fragment).toContain('<article class="markdown-body">')
    expect(fragment).toContain('id="slide"')
    expect(fragment).toContain('markdown-alert-tip')
  })

  it('routes standalone export through registered inkivaya headless renderer without a Muya instance', async() => {
    const customRenderer: MarkdownExportRendererPort = {
      renderFragment: vi.fn(async(md: string) => `<article class="markdown-body"><p>${md}</p></article>`),
      renderStandaloneDocument: vi.fn(async(md: string, opts) => {
        const dirAttr = opts?.dir && opts.dir !== 'ltr' ? ` dir="${opts.dir}"` : ''
        return `<!doctype html><html lang="en"${dirAttr}><head><style></style></head><body><article class="markdown-body"><h1 id="title">Title</h1><p>[TOC]</p><p><img src="./pic.png" alt="pic"></p><p><a href="./doc.pdf">doc</a></p><p>${md}</p></article></body></html>`
      })
    }

    registerHeadlessMarkdownRenderer('inkivaya', () => customRenderer)
    process.env.INKIVA_KERNEL = 'inkivaya'

    const active: HeadlessMarkdownRenderer = getHeadlessMarkdownRenderer()
    expect(active).toBe(customRenderer)

    const toc = getHtmlToc([
      { lvl: 1, content: 'Title' },
      { lvl: 2, content: 'Section' }
    ], {})
    const html = await exportStyledHTML(undefined, 'hello', {
      title: 'T',
      dir: 'rtl',
      toc
    })

    expect(customRenderer.renderStandaloneDocument).toHaveBeenCalledTimes(1)
    expect(html).toContain('<article class="markdown-body">')
    expect(html).toContain('toc-container')
    expect(html).toContain('src="file:///docs/pic.png"')
    expect(html).toContain('href="file:///docs/doc.pdf"')
  })

  it('removes direct @muyajs/core imports from exportHtml.ts, markdownToHtml.ts, and SlideshowOverlay.vue', () => {
    const files = [
      'util/exportHtml.ts',
      'util/markdownToHtml.ts',
      'components/slideshow/SlideshowOverlay.vue'
    ]
    for (const rel of files) {
      const content = fs.readFileSync(path.join(rendererSrc, rel), 'utf8')
      expect(content, `${rel} must not directly import @muyajs/core`).not.toMatch(
        /from\s+['"]@muyajs\/core['"]/
      )
    }
  })
})
