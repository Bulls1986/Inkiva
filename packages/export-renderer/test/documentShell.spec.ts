import { describe, expect, it } from 'vitest'
import {
  buildTocHtml,
  extractTocEntries,
  renderStandaloneHtml
} from '../src/index'

describe('@inkiva/export-renderer — documentShell & TOC', () => {
  it('emits self-contained HTML shell with single body/article and zero CDN links', async() => {
    const out = await renderStandaloneHtml('# Hello\n\nBody text', { title: 'My <Doc>' })

    expect(out).toContain('<!doctype html>')
    expect(out).toContain('<meta charset="UTF-8">')
    expect(out).toContain('<title>My &lt;Doc&gt;</title>')
    expect(out).toContain('<style>')
    expect(out).not.toMatch(/<link[^>]+rel="stylesheet"[^>]+href="https:\/\//)
    expect((out.match(/<body>/g) || []).length).toBe(1)
    expect((out.match(/<\/body>/g) || []).length).toBe(1)
    expect((out.match(/<article class="markdown-body">/g) || []).length).toBe(1)
    expect(out).toContain('var(--')
  })

  it('handles dir attribute accurately for rtl, auto, ltr, omitted, and invalid values', async() => {
    expect(await renderStandaloneHtml('# Hi', { dir: 'rtl' })).toContain('<html lang="en" dir="rtl">')
    expect(await renderStandaloneHtml('# Hi', { dir: 'auto' })).toContain('<html lang="en" dir="auto">')
    expect(await renderStandaloneHtml('# Hi', { dir: 'ltr' })).not.toMatch(/<html[^>]+dir=/)
    expect(await renderStandaloneHtml('# Hi', {})).not.toMatch(/<html[^>]+dir=/)
    expect(await renderStandaloneHtml('# Hi', { dir: 'rtl" onclick="x' })).not.toMatch(/onclick/i)
  })

  it('neutralizes </style> breakout inside extraCss', async() => {
    const out = await renderStandaloneHtml('# Hi', {
      extraCss: '.a{color:red}</style><script>alert(1)</script><style>'
    })

    expect(out).toContain('.a{color:red}')
    expect(out).not.toContain('</style><script>')
  })

  it('forces <details> open when forceOpenCallouts is true and leaves [TOC] marker intact', async() => {
    const md = '# Title\n\n[TOC]\n\n<details><summary>More</summary>\n\nHidden\n\n</details>'
    const closed = await renderStandaloneHtml(md, { forceOpenCallouts: false })
    const opened = await renderStandaloneHtml(md, { forceOpenCallouts: true })

    expect(closed).toContain('<p>[TOC]</p>')
    expect(closed).toContain('<details>')
    expect(opened).toContain('<details open>')
  })

  it('extracts TOC entries and generates matching deduplicated anchor HTML', () => {
    const md = '# Intro\n\n## **API**\n\n## API'
    const entries = extractTocEntries(md)
    expect(entries).toEqual([
      { lvl: 1, content: 'Intro' },
      { lvl: 2, content: 'API' },
      { lvl: 2, content: 'API' }
    ])
    const tocHtml = buildTocHtml(entries)
    expect(tocHtml).toContain('href="#intro"')
    expect(tocHtml).toContain('href="#api"')
    expect(tocHtml).toContain('href="#api-1"')
  })

  it('does not let inline triple-backtick spans swallow subsequent TOC headings (P2-7)', () => {
    const md = [
      '```inline```',
      '',
      '# Visible Heading',
      '',
      '~~~foo`bar',
      '# Hidden Heading',
      '~~~'
    ].join('\n')

    expect(extractTocEntries(md)).toEqual([{ lvl: 1, content: 'Visible Heading' }])
  })
})
