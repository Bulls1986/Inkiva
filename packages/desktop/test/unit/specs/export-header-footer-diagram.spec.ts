import { describe, expect, it, vi } from 'vitest'

// #3359 — exporting with Header & Footer enabled dropped diagram (mermaid)
// content. The header/footer branch re-sanitized the WHOLE already-rendered
// article with the export DOMPurify config, which strips the <foreignObject>
// that mermaid renders its node labels into; the no-header/footer branch never
// re-sanitized, so the same document exported fine without header/footer.

const FULL_DOC =
  '<html><head></head><body>' +
  '<article class="markdown-body">' +
  '<figure class="mu-diagram-block"><svg class="mermaid"><g class="node">' +
  '<foreignObject width="80" height="20"><div xmlns="http://www.w3.org/1999/xhtml">' +
  '<span class="nodeLabel"><p>DiagramLabel</p></span></div></foreignObject>' +
  '</g></svg></figure>' +
  '</article></body></html>'

vi.mock('@muyajs/core', () => ({
  loadMarkdownToHtml: async() => class {
    async generate(): Promise<string> {
      return FULL_DOC
    }
  }
}))

vi.mock('@/util/headlessMarkdownRenderer', () => ({
  getHeadlessMarkdownRenderer: () => ({
    renderFragment: async() => FULL_DOC,
    renderStandaloneDocument: async() => FULL_DOC
  })
}))

vi.mock('@/util/resolveImageSrc', () => ({ resolveLocalImageSrc: (s: string) => s }))
vi.mock('@/util/resolveLinkHref', () => ({ resolveLocalLinkHref: (s: string) => s }))

const { exportStyledHTML } = await import('@/util/exportHtml')
const { getCssForOptions } = await import('@/util/pdf')

const fakeMuya = {} as never

describe('export with Header & Footer preserves diagram content (#3359)', () => {
  it('keeps the mermaid foreignObject label when a header is configured via Option B @page margin boxes', async() => {
    const header = { type: 1, left: '', center: 'My Title', right: '' }
    const html = await exportStyledHTML(fakeMuya, '```mermaid\ngraph LR\n```', { header })
    const css = await getCssForOptions({
      header,
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15
    })
    expect(html).toContain('DiagramLabel')
    expect(css).toContain('@top-center')
    expect(css).toContain('My Title')
  })

  it('still strips unsafe style-breakout markup from the user-supplied header text', async() => {
    const header = { type: 1, left: '', center: '</style><script>alert(1)</script>Safe', right: '' }
    const html = await exportStyledHTML(fakeMuya, 'x', { header })
    const css = await getCssForOptions({
      header,
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15
    })
    expect(css).toContain('Safe')
    expect(css).not.toContain('</style>')
    expect(html).not.toContain('<script>')
  })
})
