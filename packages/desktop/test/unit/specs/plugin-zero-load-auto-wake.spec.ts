import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  createPluginHost,
  detectDocumentSyntaxEvents,
  SYNTAX_SCAN_MAX_BYTES
} from '@/services/pluginHost/pluginHost'

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function hasTopLevelStaticValueImport(source: string, moduleFragment: string): boolean {
  const escaped = moduleFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Match each static import statement individually, ignoring `import type`
  const importRe = /^\s*import\s+(type\s+)?[^'"\r\n]*(?:\r?\n[^'"\r\n]*)*?from\s+['"]([^'"]*)['"]/gm
  let match: RegExpExecArray | null
  while ((match = importRe.exec(source)) !== null) {
    const isTypeOnly = Boolean(match[1])
    const specifier = match[2] ?? ''
    if (!isTypeOnly && new RegExp(escaped).test(specifier)) {
      return true
    }
  }
  return false
}

describe('PR-D: Full-category plugins default zero-load + auto-wake + idle disposal', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('removes top-level static value imports for the 5 heavy built-in plugins from entry files', () => {
    const appVue = readFileSync(resolve(desktopRoot, 'src/renderer/src/pages/app.vue'), 'utf8')
    const editorVue = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    const citationStore = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/store/citation.ts'),
      'utf8'
    )
    const languagetoolStore = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/store/languagetool.ts'),
      'utf8'
    )

    expect(hasTopLevelStaticValueImport(appVue, 'slideshow/slideshowPlugin')).toBe(false)
    expect(
      hasTopLevelStaticValueImport(appVue, 'frontmatterTemplates/frontmatterTemplatesPlugin')
    ).toBe(false)
    expect(hasTopLevelStaticValueImport(editorVue, 'diagramCli/diagramCliPlugin')).toBe(false)
    expect(hasTopLevelStaticValueImport(citationStore, 'plugins/bibtex/citationPlugin')).toBe(false)
    expect(hasTopLevelStaticValueImport(languagetoolStore, 'plugins/languagetool')).toBe(false)
  })

  it('keeps all plugins idle on cold start and wakes only the matching plugin per event', async() => {
    let nowMs = 0
    const host = createPluginHost({ now: () => nowMs })
    const loads = {
      slideshow: 0,
      frontmatter: 0,
      diagram: 0,
      citation: 0,
      languagetool: 0
    }
    const disposals = { diagram: 0 }

    host.register({
      id: 'builtin.slideshow',
      activationEvents: ['onCommand:slideshow.start', 'onCommand:slideshow.start-from-cursor'],
      idleDisposeMs: 120_000,
      load: async() => {
        loads.slideshow += 1
        return () => {}
      }
    })
    host.register({
      id: 'builtin.frontmatter-templates',
      activationEvents: [
        'onCommand:templates.open',
        'onCommand:frontmatter.add',
        'onDocumentSyntax:frontmatter'
      ],
      idleDisposeMs: 120_000,
      load: async() => {
        loads.frontmatter += 1
        return () => {}
      }
    })
    host.register({
      id: 'builtin.diagram-cli',
      activationEvents: [
        'onDocumentSyntax:fence:plantuml',
        'onDocumentSyntax:fence:d2',
        'onDocumentSyntax:fence:graphviz',
        'onDocumentSyntax:fence:dot'
      ],
      idleDisposeMs: 180_000,
      load: async() => {
        loads.diagram += 1
        return () => {
          disposals.diagram += 1
        }
      }
    })
    host.register({
      id: 'builtin.bibtex-citation',
      activationEvents: [
        'onDocumentSyntax:citation',
        'onFileExtension:.bib',
        'onFileExtension:.csl',
        'onCommand:citation.*'
      ],
      idleDisposeMs: 300_000,
      load: async() => {
        loads.citation += 1
        return () => {}
      }
    })
    host.register({
      id: 'builtin.languagetool',
      activationEvents: ['onCommand:languagetool.*', 'onView:languagetool-panel'],
      idleDisposeMs: 300_000,
      load: async() => {
        loads.languagetool += 1
        return () => {}
      }
    })

    // Cold start: strictly 0 active and 0 loads
    expect(host.getStats().active).toBe(0)
    expect(loads).toEqual({
      slideshow: 0,
      frontmatter: 0,
      diagram: 0,
      citation: 0,
      languagetool: 0
    })

    // Trigger command -> only slideshow wakes
    await host.activateByCommand('slideshow.start')
    expect(loads.slideshow).toBe(1)
    expect(loads.frontmatter).toBe(0)
    expect(loads.diagram).toBe(0)
    expect(loads.citation).toBe(0)
    expect(loads.languagetool).toBe(0)

    // Trigger syntax scan on a document containing plantuml fence & citation
    await host.scanAndActivateDocumentSyntax('```plantuml\n@startuml\nA->B\n@enduml\n```\n[@smith2024]')
    expect(loads.diagram).toBe(1)
    expect(loads.citation).toBe(1)
    expect(loads.frontmatter).toBe(0)
    expect(loads.languagetool).toBe(0)

    // Trigger view -> only languagetool wakes
    await host.activateByView('languagetool-panel')
    expect(loads.languagetool).toBe(1)

    // Idle disposal & seamless reload for diagram-cli
    nowMs += 181_000
    const disposed = host.sweepIdle()
    expect(disposed).toContain('builtin.diagram-cli')
    expect(disposals.diagram).toBe(1)
    expect(host.getState('builtin.diagram-cli')).toBe('idle')

    await host.scanAndActivateDocumentSyntax('```d2\nx -> y\n```')
    expect(loads.diagram).toBe(2)
    expect(host.getState('builtin.diagram-cli')).toBe('active')

    host.dispose()
  })

  it('caps document syntax scanning to first 64KB and ignores syntax strictly past the cap', () => {
    const padding = 'a'.repeat(SYNTAX_SCAN_MAX_BYTES + 1024)
    const lateDoc = `${padding}\n\`\`\`plantuml\n@startuml\n@enduml\n\`\`\`\n[@late2026]`
    expect(detectDocumentSyntaxEvents(lateDoc)).toEqual([])

    const earlyDoc = '---\ntitle: Hello\n---\n\n```d2\na -> b\n```\n\nSee [@vaswani2017].'
    const events = detectDocumentSyntaxEvents(earlyDoc)
    expect(events).toContain('onDocumentSyntax:frontmatter')
    expect(events).toContain('onDocumentSyntax:fence:d2')
    expect(events).toContain('onDocumentSyntax:citation')
  })

  it('isolates syntax activation failures per event and catches scheduled scan rejections (P2-4)', async() => {
    const reported: Array<{ context: string; message: string }> = []
    const ctx = new Context({
      onError: (err, context) => {
        reported.push({ context, message: err instanceof Error ? err.message : String(err) })
      }
    })
    const host = createPluginHost({ ctx })

    host.register({
      id: 'plugin.frontmatter-fails',
      activationEvents: ['onDocumentSyntax:frontmatter'],
      load: async() => {
        throw new Error('frontmatter load exploded')
      }
    })
    host.register({
      id: 'plugin.citation-ok',
      activationEvents: ['onDocumentSyntax:citation'],
      load: async() => () => {}
    })

    const activated = await host.scanAndActivateDocumentSyntax('---\ntitle: Test\n---\n[@doe2025]')
    expect(activated).toEqual(['plugin.citation-ok'])
    expect(reported).toHaveLength(1)
    expect(reported[0]?.message).toBe('frontmatter load exploded')

    vi.useFakeTimers()
    const scanSpy = vi
      .spyOn(host, 'scanAndActivateDocumentSyntax')
      .mockRejectedValueOnce(new Error('scheduled scan boom'))
    host.scheduleDocumentSyntaxScan('[@doe2025]')
    await vi.advanceTimersByTimeAsync(350)
    expect(scanSpy).toHaveBeenCalledTimes(1)
    expect(reported.some((entry) => entry.message === 'scheduled scan boom')).toBe(true)
    host.dispose()
  })
})
