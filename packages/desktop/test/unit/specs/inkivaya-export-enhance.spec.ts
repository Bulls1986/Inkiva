import { describe, expect, it } from 'vitest'
import {
  embedKatexFontFaces,
  encodePlantUmlSource,
  enhanceInkivayaExportHtml,
  injectInkivayaAlertStyles,
  injectInkivayaKatexStyles
} from '@/util/inkivayaExportEnhance'

describe('inkivayaExportEnhance — KaTeX woff2, Mermaid SVG, PlantUML & pagination styles', () => {
  it('encodes PlantUML source into a deterministic non-empty PlantUML deflate alphabet token', async() => {
    const encoded = await encodePlantUmlSource('Alice -> Bob: Hello')
    expect(encoded).toMatch(/^[0-9A-Za-z\-_]+$/)
    expect(encoded.length).toBeGreaterThan(8)
  })

  it('transforms math blocks into KaTeX HTML and PlantUML diagrams into plantuml.com SVG URLs while keeping Mermaid fallback safe', async() => {
    const rawArticle = [
      '<article class="markdown-body">',
      '<div class="mu-math-block" data-math-display="true"><code>E = mc^2</code></div>',
      '<span class="mu-math-inline" data-math-display="false"><code>a &lt; b</code></span>',
      '<figure class="mu-diagram-block" data-diagram-lang="plantuml"><pre class="mu-diagram-source"><code class="language-plantuml">Alice -&gt; Bob: Hello</code></pre></figure>',
      '<figure class="mu-diagram-block" data-diagram-lang="mermaid"><pre class="mu-diagram-source"><code class="language-mermaid">graph TD;\n  A--&gt;B;</code></pre></figure>',
      '</article>'
    ].join('\n')

    const enhanced = await enhanceInkivayaExportHtml(rawArticle, {
      renderMermaid: async(code) => `<svg data-test-mermaid="1"><text>${code.slice(0, 5)}</text></svg>`
    })

    expect(enhanced).toContain('class="katex"')
    expect(enhanced).toContain('katex-display')
    expect(enhanced).toContain('https://www.plantuml.com/plantuml/svg/')
    expect(enhanced).toContain('class="mermaid"')
    expect(enhanced).toContain('<svg data-test-mermaid="1">')
    expect(enhanced).not.toContain('<script')
  })

  it('embeds woff2 base64 fonts into KaTeX CSS only when math HTML is present and normalizes 400/700 weights', async() => {
    const sampleCss =
      '@font-face{font-family:KaTeX_Main;font-style:normal;font-weight:400;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2"),url(fonts/KaTeX_Main-Regular.ttf) format("truetype")}' +
      '@font-face{font-family:KaTeX_Main;font-style:normal;font-weight:700;src:url(fonts/KaTeX_Main-Bold.woff2) format("woff2")}'
    const embedded = embedKatexFontFaces(sampleCss, {
      'KaTeX_Main|normal|normal': 'data:font/woff2;base64,AAA=',
      'KaTeX_Main|bold|normal': 'data:font/woff2;base64,BBB='
    })
    expect(embedded).toContain('data:font/woff2;base64,AAA=')
    expect(embedded).toContain('data:font/woff2;base64,BBB=')
    expect(embedded).not.toContain('url(fonts/')

    const baseDoc = '<!doctype html><html><head><style>:root{}</style></head><body><article class="markdown-body"><span class="katex">x</span></article></body></html>'
    const withFonts = await injectInkivayaKatexStyles(baseDoc)
    expect(withFonts).toContain('data-inkiva-katex="true"')

    const plainDoc = '<!doctype html><html><head><style>:root{}</style></head><body><article class="markdown-body"><p>no math</p></article></body></html>'
    const untouched = await injectInkivayaKatexStyles(plainDoc)
    expect(untouched).not.toContain('data-inkiva-katex="true"')
  })

  it('preserves alert CSS variable injection without duplicating style blocks', () => {
    const doc = '<!doctype html><html><head><style>:root{}</style></head><body></body></html>'
    const once = injectInkivayaAlertStyles(doc)
    const twice = injectInkivayaAlertStyles(once)
    expect(once).toContain('--color-important')
    expect(twice).toBe(once)
  })
})
