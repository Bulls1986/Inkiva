import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import { runStyleChecks, computeStyleLintStats } from '@shared/styleLinter/styleLinterEngine'
import {
  STYLE_LINTER_PLUGIN_ID,
  STYLE_LINTER_SERVICE_NAME,
  styleLinterPlugin,
  type StyleLinterService
} from '@shared/plugins/styleLinter'
import { createReadOnlyDecorationRegistry } from '@/services/editor/readOnlyDecorations'
import type { PreflightIssue } from '@shared/types/preflight'

describe('BL-076 100% offline style & AI-ism linter + Engine 5 preflight contract', () => {
  const desktopRoot = path.resolve(process.cwd())

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('detects English & Chinese AI-isms, long sentences, and repetition aligned to PreflightIssue[] without network', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const longEn =
      'This extraordinarily convoluted analytical paragraph continues onward with many unnecessary subordinate clauses and repetitive academic phrasing across numerous technical subtopics so that almost any human reader quickly loses track of the core thesis statement and the concrete engineering action item that the document was originally meant to communicate.'
    const md = [
      '# Draft',
      '',
      'In conclusion, we can delve into this multifaceted tapestry of features.',
      '',
      '综上所述，值得注意的是，这一闭环抓手将全面赋能我们的团队。',
      '',
      longEn,
      '',
      'The module relies on cache configuration. Using cache repeatedly makes cache behavior predictable when cache invalidation triggers.'
    ].join('\n')

    const issues: PreflightIssue[] = runStyleChecks(md)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(issues.length).toBeGreaterThanOrEqual(4)

    const aiIssues = issues.filter((i) => i.ruleId === 'style-ai-ism')
    const longIssues = issues.filter((i) => i.ruleId === 'style-long-sentence')
    const repIssues = issues.filter((i) => i.ruleId === 'style-repetition')

    expect(aiIssues.length).toBeGreaterThanOrEqual(2)
    expect(longIssues.length).toBeGreaterThanOrEqual(1)
    expect(repIssues.length).toBeGreaterThanOrEqual(1)

    for (const issue of issues) {
      expect(issue.line).toBeGreaterThan(0)
      expect(issue.severity).toBe('warning')
      expect(issue.startColumn).toBeGreaterThan(0)
      expect(issue.endColumn).toBeGreaterThan(issue.startColumn ?? 0)
      expect(issue.matchedText).toBeTruthy()
      expect(issue.message).toBeTruthy()
    }

    const stats = computeStyleLintStats(issues)
    expect(stats.total).toBe(issues.length)
    expect(stats.aiIsm).toBe(aiIssues.length)
    expect(stats.longSentence).toBe(longIssues.length)
    expect(stats.repetition).toBe(repIssues.length)
  })

  it('strictly skips YAML frontmatter, fenced code blocks, math blocks, inline code, and URLs', () => {
    const md = [
      '---',
      'title: Delve into tapestry in conclusion',
      'tags: [delve, tapestry]',
      '---',
      '',
      'Inline code `delve into tapestry` and link [guide](https://example.com/delve-tapestry) stay clean.',
      '',
      '```ts',
      '// In conclusion, delve into this tapestry inside code!',
      'const msg = "综上所述，赋能抓手闭环";',
      '```',
      '',
      '$$',
      '\\text{delve tapestry in conclusion}',
      '$$',
      '',
      'Math inline $delve + tapestry$ also ignored.',
      '',
      'Clean short prose ends right here.'
    ].join('\n')

    const issues = runStyleChecks(md)
    expect(issues).toEqual([])
  })

  it('supports ignoring individual rules or phrase keys cleanly', () => {
    const md = 'We can delve deeper. Furthermore, tapestry matters.'
    const all = runStyleChecks(md)
    expect(all.some((i) => i.matchedText?.toLowerCase() === 'delve')).toBe(true)

    const delveIssue = all.find((i) => i.matchedText?.toLowerCase() === 'delve')
    const filtered = runStyleChecks(md, {
      ignoredKeys: delveIssue?.ignoreKey ? [delveIssue.ignoreKey] : []
    })
    expect(filtered.some((i) => i.matchedText?.toLowerCase() === 'delve')).toBe(false)
    expect(filtered.length).toBeLessThan(all.length)
  })

  it('mounts @inkiva/kernel plugin on ReadOnlyDecorationPort and cleans up completely on dispose', () => {
    const decorationPort = createReadOnlyDecorationRegistry()
    const ctx = new Context()
    const handle = ctx.plugin(styleLinterPlugin, {
      decorationPort
    })

    const service = ctx.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME)
    expect(service).toBeDefined()
    expect(STYLE_LINTER_PLUGIN_ID).toBe('inkiva.style-linter')
    if (!service) {
      throw new Error('styleLinterService not registered')
    }

    const findings = service.analyzeDocument(
      'doc-1',
      'In conclusion, let us delve into this tapestry.'
    )
    expect(findings.length).toBeGreaterThanOrEqual(2)

    const decorations = decorationPort.getDecorations('doc-1')
    expect(decorations.length).toBe(findings.length)
    expect(decorations.every((d) => d.kind === 'inline-range' && d.source === STYLE_LINTER_PLUGIN_ID)).toBe(true)

    // Ignore one key updates ReadOnlyDecorationPort immediately
    const firstKey = findings[0]?.ignoreKey
    expect(firstKey).toBeTruthy()
    if (firstKey) {
      service.ignoreKey(firstKey)
    }
    expect(decorationPort.getDecorations('doc-1').length).toBeLessThan(decorations.length)

    // Disposing plugin clears all decorations and leaves zero providers
    handle.dispose()
    expect(decorationPort.getDecorations('doc-1')).toEqual([])
    expect(decorationPort.hasActiveProviders()).toBe(false)
  })

  it('satisfies preferences defaults, lazy components, zero new tokens, and 10-locale completeness', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'src/main/preferences/schema.json'), 'utf8')
    ) as Record<string, { default?: unknown }>
    const defaults = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/preference.json'), 'utf8')
    ) as Record<string, unknown>

    expect(schema.styleLinterPluginEnabled?.default).toBe(false)
    expect(defaults.styleLinterPluginEnabled).toBe(false)
    expect(schema.styleLinterIgnoredItems?.default).toEqual([])
    expect(defaults.styleLinterIgnoredItems).toEqual([])

    const editorSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).toMatch(/defineAsyncComponent\([\s\S]*import\(['"]\.\/StyleLinterOverlay\.vue['"]\)/)
    expect(editorSrc).toContain('v-if="styleLinterOverlayVisible"')

    const appSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/pages/app.vue'),
      'utf8'
    )
    expect(appSrc).not.toContain('StyleLinterDrawer')
    expect(appSrc).toContain('<preflight-drawer v-if="preflightDrawerOpen" />')
    expect(fs.existsSync(path.join(desktopRoot, 'src/renderer/src/components/styleLinter/StyleLinterDrawer.vue'))).toBe(false)

    const preflightDrawerSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/preflight/PreflightDrawer.vue'),
      'utf8'
    )
    expect(preflightDrawerSrc).toContain('preflight-style-toggle-btn')
    expect(preflightDrawerSrc).toContain('preflight-style-ignore-btn')
    expect(preflightDrawerSrc).toContain('!isReadOnly')

    const statusBarSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/statusBar/EditorStatusBar.vue'),
      'utf8'
    )
    expect(statusBarSrc).toContain('statusbar-preflight-pill')
    expect(statusBarSrc).toContain('statusbar-preflight-label')

    const localesDir = path.join(desktopRoot, 'static/locales')
    const localeFiles = fs.readdirSync(localesDir).filter((f) => f.endsWith('.json'))
    expect(localeFiles.length).toBeGreaterThanOrEqual(10)
    for (const file of localeFiles) {
      const json = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8')) as {
        styleLinter?: { offlineBadge?: string; clean?: string }
      }
      expect(json.styleLinter?.offlineBadge).toBeTruthy()
      expect(json.styleLinter?.clean).toBeTruthy()
    }
  })
})
