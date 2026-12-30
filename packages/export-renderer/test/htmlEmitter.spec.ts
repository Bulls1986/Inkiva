import { describe, expect, it } from 'vitest'
import {
  createInkivayaExportRenderer,
  renderMarkdownFragment
} from '../src/index'

describe('@inkiva/export-renderer — htmlEmitter (GFM, headings, math, diagrams, XSS)', () => {
  it('renders headings with github-compatible deduplicated slugs derived from plain text', async() => {
    const md = [
      '# Getting Started',
      '',
      '## Installation',
      '',
      '## Installation',
      '',
      '## Use **bold** and [a link](https://example.com)'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    const ids = [...html.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toEqual([
      'getting-started',
      'installation',
      'installation-1',
      'use-bold-and-a-link'
    ])
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<a href="https://example.com">a link</a>')
  })

  it('renders inline formatting: bold, italic, strike, code, links, images, autolinks', async() => {
    const md = 'Mix **bold**, *em*, ~~del~~, `code`, [site](https://a.test), ![pic](./img.png), and <https://auto.test>.'
    const html = await renderMarkdownFragment(md)

    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>em</em>')
    expect(html).toContain('<del>del</del>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<a href="https://a.test">site</a>')
    expect(html).toContain('<img src="./img.png" alt="pic" />')
    expect(html).toContain('<a href="https://auto.test">https://auto.test</a>')
  })

  it('renders GFM tables with column alignment and escapes pipe cells', async() => {
    const md = [
      '| Name | Score | Notes |',
      '| :--- | :---: | ---: |',
      '| Alice | 100 | **A+** |',
      '| Bob | 90 | a \\| b |'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('<table>')
    expect(html).toContain('<th style="text-align:left">Name</th>')
    expect(html).toContain('<th style="text-align:center">Score</th>')
    expect(html).toContain('<th style="text-align:right">Notes</th>')
    expect(html).toContain('<strong>A+</strong>')
    expect(html).toContain('a | b')
  })

  it('breaks paragraph before an immediately adjacent GFM table or safe standalone <img> without blank line, while escaping unsafe <img> (#1)', async() => {
    const md = [
      'Paragraph',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      'Intro',
      '<img src="a.png" width="200">',
      '',
      'Unsafe',
      '<img src="a.png" onerror="alert(1)">'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('<p>Paragraph</p>')
    expect(html).toContain('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>')
    expect(html).not.toContain('| A | B |')

    expect(html).toContain('<p>Intro</p>')
    expect(html).toContain('<p><img src="a.png" width="200" /></p>')

    expect(html).not.toMatch(/<img[^>]*onerror=/i)
    expect(html).toContain('&lt;img src=&quot;a.png&quot; onerror=&quot;alert(1)&quot;&gt;')
  })

  it('renders unordered, ordered, nested, and task lists', async() => {
    const md = [
      '- [x] Done',
      '- [ ] Todo',
      '  - Nested item',
      '',
      '1. First',
      '2. Second'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('class="task-list-item"')
    expect(html).toContain('checked="checked"')
    expect(html).toContain('disabled="disabled"')
    expect(html).toContain('Nested item')
    expect(html).toContain('<ol>')
    expect(html).toContain('<li>First</li>')
    expect(html).toContain('<li>Second</li>')
  })

  it('renders fenced code blocks, indented code, and safe diagram placeholders', async() => {
    const md = [
      '```ts',
      'const x = 1 < 2',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '```plantuml',
      '@startuml',
      'Alice -> Bob',
      '@enduml',
      '```'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('<pre><code class="language-ts">const x = 1 &lt; 2</code></pre>')
    expect(html).toContain('class="mu-diagram-block"')
    expect(html).toContain('data-diagram-lang="mermaid"')
    expect(html).toContain('flowchart LR')
    expect(html).toContain('data-diagram-lang="plantuml"')
    expect(html).not.toContain('<svg')
  })

  it('supports optional highlightCode and renderMath hooks with safe fallback on error', async() => {
    const renderer = createInkivayaExportRenderer({
      highlightCode: (code, lang) => `<span class="hl-${lang}">${code.toUpperCase()}</span>`,
      renderMath: (tex, displayMode) => `<span class="katex-${displayMode ? 'block' : 'inline'}">${tex}</span>`
    })

    const html = await renderer.renderFragment('```js\nlet a\n```\n\nInline $x+1$ and\n\n$$\ny=2\n$$')
    expect(html).toContain('<span class="hl-js">LET A</span>')
    expect(html).toContain('<span class="katex-inline">x+1</span>')
    expect(html).toContain('<span class="katex-block">y=2</span>')

    const failing = createInkivayaExportRenderer({
      renderMath: () => {
        throw new Error('boom')
      }
    })
    const fallback = await failing.renderFragment('$$\nx < y\n$$')
    expect(fallback).toContain('mu-math-block')
    expect(fallback).toContain('x &lt; y')
  })

  it('renders GFM alerts/callouts with semantic classes and data-callout attribute', async() => {
    const md = [
      '> [!WARNING]',
      '> Be careful with **prod**.'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('class="markdown-alert markdown-alert-warning"')
    expect(html).toContain('data-callout="warning"')
    expect(html).toContain('<strong>prod</strong>')
  })

  it('strips closed YAML frontmatter without swallowing unclosed leading ---', async() => {
    const withFrontmatter = '---\ntitle: Secret\n---\n\n# Visible'
    const out1 = await renderMarkdownFragment(withFrontmatter)
    expect(out1).not.toContain('title: Secret')
    expect(out1).toContain('<h1 id="visible">Visible</h1>')

    const unclosed = '---\n# Still Visible'
    const out2 = await renderMarkdownFragment(unclosed)
    expect(out2).toContain('<h1 id="still-visible">Still Visible</h1>')
  })

  it('blocks XSS vectors: script tags, event handlers, javascript/data URLs, and raw iframes', async() => {
    const md = [
      '<script>alert(1)</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="x" onerror="alert(2)">',
      '[click](javascript:alert(3))',
      '[encoded](&#106;avascript:alert(4))',
      '[tabbed](java\tscript:alert(5))',
      '[htmlData](data:text/html,<script>alert(6)</script>)',
      '![svgData](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
      '![okData](data:image/png;base64,iVBORw0KGgo=)'
    ].join('\n\n')

    const html = await renderMarkdownFragment(md)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<iframe')
    expect(html).not.toMatch(/<img\b[^>]*\bonerror\s*=/i)
    expect(html).toContain('&lt;img src=&quot;x&quot; onerror=&quot;alert(2)&quot;&gt;')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toContain('data:text/html')
    expect(html).not.toContain('data:image/svg+xml')
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="')
  })

  it('escapes dangerous autolink schemes instead of emitting anchors', async() => {
    const html = await renderMarkdownFragment('<javascript:alert(7)> and <data:text/html,xss> and <mailto:ok@example.com>')
    expect(html).not.toContain('href="javascript:')
    expect(html).not.toContain('href="data:')
    expect(html).toContain('&lt;javascript:alert(7)&gt;')
    expect(html).toContain('&lt;data:text/html,xss&gt;')
    expect(html).toContain('<a href="mailto:ok@example.com">mailto:ok@example.com</a>')
  })

  it('strips CommonMark angle-bracket link/image destinations, unescapes delimiters, and keeps titles (P1-2)', async() => {
    const md = [
      '![](<image(1).png>)',
      '[q](<./what?.md>)',
      '[doc](<./my doc.pdf> "Title")',
      "[esc](<./a\\<b\\>c\\\\d.md> 'Single')",
      '[evil](<javascript:alert(1)>)'
    ].join('\n\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('<img src="image(1).png" alt="" />')
    expect(html).toContain('<a href="./what?.md">q</a>')
    expect(html).toContain('<a href="./my doc.pdf" title="Title">doc</a>')
    expect(html).toContain('<a href="./a&lt;b&gt;c\\d.md" title="Single">esc</a>')
    expect(html).not.toMatch(/href="javascript:/i)
  })

  it('excludes backticks from backtick fence info strings per CommonMark §4.5 (P2-7)', async() => {
    const md = [
      '```inline```',
      '',
      '# Heading After',
      '',
      '~~~foo`bar',
      '# Hidden Inside Tilde Fence',
      '~~~'
    ].join('\n')

    const html = await renderMarkdownFragment(md)
    expect(html).toContain('<code>inline</code>')
    expect(html).toContain('<h1 id="heading-after">Heading After</h1>')
    expect(html).toContain('<pre><code class="language-foo`bar"># Hidden Inside Tilde Fence</code></pre>')
    expect(html).not.toContain('id="hidden-inside-tilde-fence"')
  })
})
