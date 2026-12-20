import { describe, expect, it } from 'vitest'
import { renderStandaloneHtml } from '../src/index'

describe('@inkiva/export-renderer — PDF & asset-rewrite compatibility', () => {
  it('emits double-quoted img src and a href compatible with exportHtml rewriters', async() => {
    const md = '![Diagram](./pic.png)\n\n[Guide](./guide.pdf)\n\n[Jump](#section)'
    const out = await renderStandaloneHtml(md)

    expect(out).toMatch(/<img[^>]+src="\.\/pic\.png"/)
    expect(out).toMatch(/<a[^>]+href="\.\/guide\.pdf"/)
    expect(out).toMatch(/<a[^>]+href="#section"/)
  })

  it('emits .mu-page-break with both data-page-break and data-inkiva-page-break without trailing empty <p><br></p>', async() => {
    const md = '<!-- pagebreak -->\n\n# Lead\n\n<!-- pagebreak -->\n\nTail\n\n<!-- pagebreak -->\n'
    const out = await renderStandaloneHtml(md, { forceOpenCallouts: true })
    const article = /<article class="markdown-body">([\s\S]*)<\/article>/.exec(out)?.[1] ?? ''

    expect([...article.matchAll(/class="mu-page-break"/g)]).toHaveLength(3)
    expect([...article.matchAll(/data-page-break="true"/g)]).toHaveLength(3)
    expect([...article.matchAll(/data-inkiva-page-break="true"/g)]).toHaveLength(3)
    expect(article).not.toMatch(/<p>\s*<br\s*\/?>\s*<\/p>\s*$/)
  })
})
