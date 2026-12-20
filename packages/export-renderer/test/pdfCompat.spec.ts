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

  it('preserves safe raw HTML <img> dimensions and leaves unsafe tags/attrs escaped', async() => {
    const md = [
      '<img src="probe.png" alt="Chart" width="240" height="120">',
      '',
      '<img src="probe.png" alt="Bad" onerror="alert(1)">',
      '',
      '<img src="javascript:alert(2)" alt="Bad">',
      '',
      '![BadData](data:image/png;base64,NOT_VALID_BASE64_PAYLOAD_SECRET)'
    ].join('\n')
    const out = await renderStandaloneHtml(md)
    expect(out).toContain('<img src="probe.png" alt="Chart" width="240" height="120" />')
    expect(out).not.toMatch(/<img\b[^>]*\bonerror\s*=/i)
    expect(out).toContain('&lt;img src=&quot;probe.png&quot; alt=&quot;Bad&quot; onerror=&quot;alert(1)&quot;&gt;')
    expect(out).not.toMatch(/<img\b[^>]*javascript:/i)
    expect(out).toContain('<img src="data:image/png;base64,NOT_VALID_BASE64_PAYLOAD_SECRET" alt="BadData" />')
  })

  it('does not treat intraword underscores as emphasis so anchors like ANCHOR_BEFORE_ONE stay intact', async() => {
    const md = 'ANCHOR_BEFORE_ONE and snake__case__id with _italic_ and __bold__'
    const out = await renderStandaloneHtml(md)
    expect(out).toContain('ANCHOR_BEFORE_ONE')
    expect(out).toContain('snake__case__id')
    expect(out).not.toContain('<em>BEFORE</em>')
    expect(out).not.toContain('<strong>case</strong>')
    expect(out).toContain('<em>italic</em>')
    expect(out).toContain('<strong>bold</strong>')
  })

  it('preserves soft line breaks in exported paragraphs via white-space: pre-wrap (#3676 parity)', async() => {
    const out = await renderStandaloneHtml('Line one\nLine two')
    expect(out).toMatch(/\.markdown-body p,\s*\.markdown-body li:not\(:has\(> p\)\)\s*\{\s*white-space:\s*pre-wrap;\s*\}/)
    expect(out).toContain('<p>Line one\nLine two</p>')
  })
})
