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
})

describe('headless markdown export decoupling (MarkdownExportRendererPort)', () => {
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
