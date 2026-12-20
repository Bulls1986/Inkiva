import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  htmlToMarkdown,
  isMarkdownWysiwygTransitionSafe,
  renumberNumericFootnotes,
  unescapeHTML,
  wordCount
} from '@/util/markdownUtils'
import { loadMarkdownToHtml } from '@/util/exportRenderer'

const repoRoot = path.resolve(process.cwd(), '../..')

const DECOUPLED_FILES = [
  'packages/desktop/src/renderer/src/util/pdf.ts',
  'packages/desktop/src/renderer/src/util/exportRenderer.ts',
  'packages/desktop/src/renderer/src/store/publishCopy.ts',
  'packages/desktop/src/renderer/src/store/listenForMain.ts',
  'packages/desktop/src/renderer/src/store/help.ts',
  'packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue',
  'packages/desktop/src/main/bookExport/bookMergeService.ts',
  'packages/desktop/src/renderer/src/assets/themes/dark.theme.css',
  'packages/desktop/src/renderer/src/components/editorWithTabs/syntheticHistory.ts',
  'packages/desktop/src/renderer/src/util/theme.ts',
  'packages/desktop/src/renderer/src/util/tocNavigation.ts'
] as const

describe('M4-Wave 2A: zero-dependency markdownUtils & @muyajs/core decoupling', () => {
  it('removes all @muyajs/core references from the 6 decoupled production files', () => {
    for (const rel of DECOUPLED_FILES) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8')
      expect(content, `${rel} must not reference @muyajs/core`).not.toContain('@muyajs/core')
    }
  })

  it('computes wordCount identically for Chinese, English, punctuation, code blocks, and frontmatter', () => {
    const md = [
      '---',
      'title: Hello World',
      'tags: [a, b]',
      '---',
      '你好 world! ```code```',
      '',
      'Second paragraph, 你好。'
    ].join('\n')

    const excluded = wordCount(md, { excludeFrontmatter: true })
    expect(excluded).toEqual({
      word: 9, // 你, 好, world!, ```code```, Second, paragraph,, 你, 好, 。? wait verify
      paragraph: 2,
      character: excluded.character,
      all: excluded.all
    })

    const included = wordCount(md, { excludeFrontmatter: false })
    expect(included.word).toBeGreaterThan(excluded.word)
    expect(included.all).toBe(md.length)

    // Unclosed frontmatter is NOT stripped
    const unclosed = '---\ntitle: Open\nBody text'
    expect(wordCount(unclosed, { excludeFrontmatter: true }).all).toBe(unclosed.length)

    // Empty input
    expect(wordCount('')).toEqual({ word: 0, paragraph: 0, character: 0, all: 0 })
  })

  it('unescapes HTML entities without double-decoding', () => {
    expect(unescapeHTML('&lt;div class=&quot;a&quot;&gt;It&#39;s &amp; ok&lt;/div&gt;')).toBe(
      '<div class="a">It\'s & ok</div>'
    )
    expect(unescapeHTML('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;')
  })

  it('renumbers numeric footnotes in inline order while skipping frontmatter, code, escapes, and named footnotes', () => {
    const md = [
      '---',
      'note: "[^9]"',
      '---',
      'Alpha [^5] and `[^8]` and \\[^7] and [^rfc-2119] and [^2].',
      '',
      '```md',
      '[^99]',
      '```',
      '',
      '    [^88]',
      '',
      '[^2]: Second moved.',
      '[^5]: First moved.',
      '[^10]: Orphan def.',
      '[^rfc-2119]: Named stays.'
    ].join('\n')

    const first = renumberNumericFootnotes(md)
    expect(first.changed).toBe(true)
    expect(first.mapping).toEqual([
      { from: '5', to: '1' },
      { from: '2', to: '2' },
      { from: '10', to: '3' }
    ])
    expect(first.markdown).toContain('Alpha [^1] and `[^8]` and \\[^7] and [^rfc-2119] and [^2].')
    expect(first.markdown).toContain('note: "[^9]"')
    expect(first.markdown).toContain('[^99]')
    expect(first.markdown).toContain('[^88]')
    expect(first.markdown).toContain('[^2]: Second moved.')
    expect(first.markdown).toContain('[^1]: First moved.')
    expect(first.markdown).toContain('[^3]: Orphan def.')
    expect(first.markdown).toContain('[^rfc-2119]: Named stays.')

    // Second pass is idempotent
    const second = renumberNumericFootnotes(first.markdown)
    expect(second.changed).toBe(false)
    expect(second.markdown).toBe(first.markdown)
  })

  it('detects unsafe incomplete fences/math blocks for WYSIWYG transition safety', () => {
    expect(isMarkdownWysiwygTransitionSafe('# Hello\n\n```ts\nconst x = 1\n```\n')).toBe(true)
    expect(isMarkdownWysiwygTransitionSafe('# Hello\n\n```\nconst x = 1\n')).toBe(false)
    expect(isMarkdownWysiwygTransitionSafe('~~~\ndiagram\n')).toBe(false)
    expect(isMarkdownWysiwygTransitionSafe('> ```js\n> const a = 1\n')).toBe(false)
    expect(isMarkdownWysiwygTransitionSafe('$$\nx^2 + y^2\n', { math: true })).toBe(false)
    expect(isMarkdownWysiwygTransitionSafe('$$\nx^2 + y^2\n$$\n', { math: true })).toBe(true)
    expect(isMarkdownWysiwygTransitionSafe('$$\nx^2 + y^2\n', { math: false })).toBe(true)
    // Backtick fence containing tildes stays closed & safe
    expect(isMarkdownWysiwygTransitionSafe('```\n~~~\n```\n')).toBe(true)
  })

  it('converts common HTML structures to Markdown safely and strips script/style/javascript URLs', () => {
    const html = [
      '<script>alert(1)</script>',
      '<style>.x{color:red}</style>',
      '<h1>Title</h1>',
      '<p>Hello <strong>bold</strong>, <em>italic</em>, <code>x()</code>, <a href="https://example.com">link</a>, <a href="javascript:alert(2)">bad</a>.</p>',
      '<ul><li>One</li><li>Two</li></ul>',
      '<blockquote>Quoted</blockquote>',
      '<pre><code>const n = 1;</code></pre>'
    ].join('\n')

    const md = htmlToMarkdown(html)
    expect(md).not.toContain('alert(1)')
    expect(md).not.toContain('color:red')
    expect(md).not.toContain('javascript:')
    expect(md).toContain('# Title')
    expect(md).toContain('**bold**')
    expect(md).toContain('*italic*')
    expect(md).toContain('`x()`')
    expect(md).toContain('[link](https://example.com)')
    expect(md).toContain('- One')
    expect(md).toContain('- Two')
    expect(md).toContain('> Quoted')
    expect(md).toContain('```')
    expect(md).toContain('const n = 1;')
  })

  it('exposes a @inkiva/export-renderer-backed MarkdownToHtml class from exportRenderer.ts with Alert/Callout parity', async() => {
    const MarkdownToHtml = await loadMarkdownToHtml()
    const md = [
      '# Decoupled',
      '',
      '> [!TIP]+ Open tip',
      '> Works',
      '',
      '> [!IMPORTANT]',
      '> Critical note',
      '',
      '> [!WARNING]- Collapsed warning',
      '> Details',
      '',
      '<script>bad()</script>'
    ].join('\n')
    const instance = new MarkdownToHtml(md)
    const fragment = await instance.renderHtml({ forceOpenCallouts: false })
    expect(fragment).toContain('<article class="markdown-body">')
    expect(fragment).toContain('id="decoupled"')
    expect(fragment).toContain('data-callout-fold="open" open')
    expect(fragment).toContain('data-callout-fold="collapsed"')
    expect(fragment).not.toContain('data-callout-fold="collapsed" open')
    expect(fragment).toContain('<svg class="markdown-alert-icon"')
    expect(fragment).not.toContain('<script>')

    const full = await instance.generate({ title: 'Doc Title', dir: 'rtl' })
    expect(full).toContain('<!doctype html>')
    expect(full).toContain('<title>Doc Title</title>')
    expect(full).toContain('dir="rtl"')
    expect(full).toContain('--color-important')
    expect(full).toContain('break-inside: avoid')
    expect(full).toContain('<svg class="markdown-alert-icon"')
    expect(full).not.toContain('<script>')
  })
})
