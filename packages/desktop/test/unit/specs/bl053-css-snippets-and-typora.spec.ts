import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { sanitizeCssSnippet } from '@shared/css/cssSnippetSanitizer'
import {
  CSS_SNIPPET_MAX_BYTES,
  CSS_SNIPPET_MAX_COUNT
} from '@shared/types/cssSnippets'
import {
  CssSnippetsService,
  assertSafeSnippetFileName
} from '../../../src/main/cssSnippets/cssSnippetsService'

describe('BL-053 CSS snippet sanitizer & Typora compat', () => {
  it('scopes normal selectors to writing surface and ignores @import and global Chrome selectors', () => {
    const raw = `
      @import url("https://evil.example/a.css");
      body { background: red; }
      .sidebar { display: none; }
      .statusbar { opacity: 0; }
      p { line-height: 1.8; }
      h1, h2 { color: #0B63E5; }
    `
    const res = sanitizeCssSnippet(raw)
    expect(res.ok).toBe(true)
    expect(res.ignoredRuleCount).toBe(4)
    expect(res.sanitizedCss).not.toContain('@import')
    expect(res.sanitizedCss).not.toContain('body {')
    expect(res.sanitizedCss).not.toContain('.sidebar')
    expect(res.sanitizedCss).not.toContain('.statusbar')
    expect(res.sanitizedCss).toContain(':is(.mu-container, .markdown-body) p')
    expect(res.sanitizedCss).toContain(':is(.mu-container, .markdown-body) h1, :is(.mu-container, .markdown-body) h2')
  })

  it('translates Typora #write selectors and preserves :root custom properties only', () => {
    const raw = `
      :root { --bg-color: #fafafa; background: red; }
      #write { max-width: 820px; }
      #write h1 { font-size: 2em; }
    `
    const res = sanitizeCssSnippet(raw, { typoraCompat: true })
    expect(res.ok).toBe(true)
    expect(res.sanitizedCss).toContain('--bg-color: #fafafa;')
    expect(res.sanitizedCss).not.toContain(':root')
    expect(res.sanitizedCss).not.toContain('background: red')
    expect(res.sanitizedCss).toContain(':is(.mu-container, .markdown-body) {')
    expect(res.sanitizedCss).toContain(':is(.mu-container, .markdown-body) h1 {')
  })

  it('blocks sibling escape selectors and external http(s) URLs in @font-face and declarations', () => {
    const raw = `
      @font-face { font-family: "Leak"; src: url("https://evil.example/font.woff2"); }
      .mu-container ~ .sidebar { display: none; }
      #write ~ .statusbar { opacity: 0; }
      p { background-image: url(http://evil.example/track.png); color: #111; }
    `
    const res = sanitizeCssSnippet(raw, { typoraCompat: true })
    expect(res.ok).toBe(true)
    expect(res.ignoredRuleCount).toBe(4)
    expect(res.sanitizedCss).not.toContain('.sidebar')
    expect(res.sanitizedCss).not.toContain('.statusbar')
    expect(res.sanitizedCss).not.toContain('evil.example')
    expect(res.sanitizedCss).toContain('color: #111;')
  })

  it('rejects unbalanced braces or unclosed comments', () => {
    expect(sanitizeCssSnippet('p { color: red;').ok).toBe(false)
    expect(sanitizeCssSnippet('/* unclosed').ok).toBe(false)
  })
})

describe('BL-053 CssSnippetsService security & persistence', () => {
  it('rejects path traversal and non-css file names', () => {
    expect(() => assertSafeSnippetFileName('../evil.css')).toThrow()
    expect(() => assertSafeSnippetFileName('a/b.css')).toThrow()
    expect(() => assertSafeSnippetFileName('a\\b.css')).toThrow()
    expect(() => assertSafeSnippetFileName('note.txt')).toThrow()
    expect(assertSafeSnippetFileName('my-theme.css')).toBe('my-theme.css')
  })

  it('enforces 128 KB size limit and 32 snippet count limit', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-snippets-'))
    try {
      const svc = new CssSnippetsService(tmpDir)
      const oversized = 'p { color: red; }\n'.repeat(Math.ceil(CSS_SNIPPET_MAX_BYTES / 10))
      await expect(svc.saveSnippet({ name: 'Big', css: oversized })).rejects.toThrow(/128 KB/)

      for (let i = 0; i < CSS_SNIPPET_MAX_COUNT; i++) {
        await svc.saveSnippet({ name: `S${i}`, css: 'p { margin: 0; }' })
      }
      await expect(
        svc.saveSnippet({ name: 'Overflow', css: 'p { margin: 0; }' })
      ).rejects.toThrow(/32/)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('imports Typora .css read-only, toggles, and deletes safely', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-typora-'))
    try {
      const svc = new CssSnippetsService(tmpDir)
      const typoraPath = path.join(tmpDir, 'typora-night.css')
      await fs.writeFile(
        typoraPath,
        '@import "foo.css";\n#write { max-width: 800px; }\n.sidebar { color: red; }',
        'utf8'
      )

      const imported = await svc.importTyporaCssFile(typoraPath)
      expect(imported.error).toBeUndefined()
      expect(imported.item?.source).toBe('typora')
      expect(imported.item?.enabled).toBe(true)
      expect(imported.item?.ignoredRuleCount).toBe(2)
      expect(imported.item?.sanitizedCss).toContain(':is(.mu-container, .markdown-body)')

      const toggled = await svc.toggleSnippet(imported.item!.id, false)
      expect(toggled?.enabled).toBe(false)

      const deleted = await svc.deleteSnippet(imported.item!.id)
      expect(deleted).toBe(true)
      expect(await svc.listSnippets()).toHaveLength(0)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
