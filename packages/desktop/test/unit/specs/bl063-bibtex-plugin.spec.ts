import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

describe('BL-063: BibTeX & CSL-JSON pure-text parser + citation plugin', () => {
  it('parses BibTeX entries with nested braces, quotes, @string macros, and multi-author splitting', async() => {
    const { parseBibtex } = await import('@shared/citation/bibtexParser')

    const sampleBib = `
      @string{neurips = "Advances in Neural Information Processing Systems"}

      @inproceedings{vaswani2017attention,
        title = {{Attention} Is All You Need},
        author = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob},
        booktitle = neurips,
        year = 2017,
        doi = "https://doi.org/10.5555/3295222.3295349"
      }

      @article{kleppmann2019local,
        title = "Local-First Software: {You Own Your Data}, in spite of the Cloud",
        author = "Martin Kleppmann and Adam Wiggins and Peter van Hardenberg",
        journal = {Proceedings of Onward!},
        year = {2019}
      }
    `

    const entries = parseBibtex(sampleBib)
    expect(entries).toHaveLength(2)

    expect(entries[0]).toEqual(expect.objectContaining({
      key: 'vaswani2017attention',
      type: 'inproceedings',
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani', 'Noam Shazeer', 'Niki Parmar', 'Jakob Uszkoreit'],
      authorSummary: 'Ashish Vaswani et al.',
      year: '2017',
      venue: 'Advances in Neural Information Processing Systems',
      doi: '10.5555/3295222.3295349'
    }))

    expect(entries[1]).toEqual(expect.objectContaining({
      key: 'kleppmann2019local',
      type: 'article',
      title: 'Local-First Software: You Own Your Data, in spite of the Cloud',
      authorSummary: 'Martin Kleppmann et al.',
      year: '2019',
      venue: 'Proceedings of Onward!'
    }))
    expect(entries[1].doi).toBeUndefined()
  })

  it('parses CSL-JSON entries cleanly', async() => {
    const { parseBibliographyContent } = await import('@shared/citation/bibtexParser')

    const cslJson = JSON.stringify([
      {
        id: 'turing1950',
        type: 'article-journal',
        title: 'Computing Machinery and Intelligence',
        author: [{ family: 'Turing', given: 'Alan M.' }],
        issued: { 'date-parts': [[1950]] },
        'container-title': 'Mind',
        DOI: '10.1093/mind/LIX.236.433'
      }
    ])

    const entries = parseBibliographyContent(cslJson, '/papers/refs.json')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toEqual(expect.objectContaining({
      key: 'turing1950',
      title: 'Computing Machinery and Intelligence',
      authorSummary: 'Alan M. Turing',
      year: '1950',
      venue: 'Mind',
      doi: '10.1093/mind/LIX.236.433'
    }))
  })

  it('detects [@ triggers cleanly and ranks fuzzy search matches', async() => {
    const { detectCitationTrigger, searchCitations } = await import('@shared/citation/citationSearch')
    const { parseBibtex } = await import('@shared/citation/bibtexParser')

    expect(detectCitationTrigger('see [@vasw')).toEqual({
      query: 'vasw',
      replaceStartOffset: 4
    })
    expect(detectCitationTrigger('see [@')).toEqual({
      query: '',
      replaceStartOffset: 4
    })
    expect(detectCitationTrigger('see [@vaswani2017attention] for')).toBeNull()

    const entries = parseBibtex(`
      @article{kleppmann2019local, title={Local-First Software}, author={Kleppmann, Martin}, year={2019}}
      @inproceedings{vaswani2017attention, title={Attention Is All You Need}, author={Vaswani, Ashish}, year={2017}}
    `)

    const matched = searchCitations(entries, 'vasw')
    expect(matched.map((e) => e.key)).toEqual(['vaswani2017attention'])
    expect(searchCitations(entries, 'nonexistent-xyz')).toEqual([])
  })

  it('resolves frontmatter bibliography & csl overrides before global plugin defaults', async() => {
    const { extractFrontmatterBibPaths, resolveEffectiveBibPaths } = await import('@shared/citation/frontmatterBib')

    const md = '---\ntitle: Paper\nbibliography: "./local-refs.bib"\ncsl: \'./acm.csl\'\n---\n\n# Body\n'
    expect(extractFrontmatterBibPaths(md)).toEqual({
      bibliography: './local-refs.bib',
      csl: './acm.csl'
    })

    const resolved = resolveEffectiveBibPaths({
      markdown: md,
      documentPath: '/Users/alice/papers/draft.md',
      globalBibPath: '/Users/alice/global.bib',
      globalCslPath: '/Users/alice/apa.csl',
      homeDir: '/Users/alice'
    })
    expect(resolved).toEqual({
      bibPath: '/Users/alice/papers/local-refs.bib',
      cslPath: '/Users/alice/papers/acm.csl',
      sourceOrigin: 'frontmatter'
    })

    const fallback = resolveEffectiveBibPaths({
      markdown: '# Plain doc',
      documentPath: '/Users/alice/papers/draft.md',
      globalBibPath: '~/refs/global.bib',
      globalCslPath: '',
      homeDir: '/Users/alice'
    })
    expect(fallback).toEqual({
      bibPath: '/Users/alice/refs/global.bib',
      cslPath: null,
      sourceOrigin: 'global'
    })
  })

  it('manages kernel lifecycle with zero overhead when disabled and clean disposal', async() => {
    const { BIBTEX_CITATION_SERVICE_NAME, createBibtexCitationPlugin } = await import(
      '@shared/plugins/bibtex/citationPlugin'
    )
    const disposeSpy = vi.fn()
    const ctx = new Context()

    expect(ctx.has(BIBTEX_CITATION_SERVICE_NAME)).toBe(false)

    const handle = ctx.plugin(
      createBibtexCitationPlugin({
        onDispose: disposeSpy
      })
    )
    expect(ctx.has(BIBTEX_CITATION_SERVICE_NAME)).toBe(true)

    handle.dispose()
    expect(ctx.has(BIBTEX_CITATION_SERVICE_NAME)).toBe(false)
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })

  it('validates DOI URLs strictly to https://doi.org/', async() => {
    const { buildSafeDoiUrl } = await import('main_renderer/ipc/citation')

    expect(buildSafeDoiUrl('10.1145/3359591.3359737')).toBe('https://doi.org/10.1145/3359591.3359737')
    expect(buildSafeDoiUrl('https://doi.org/10.1093/mind/LIX.236.433')).toBe(
      'https://doi.org/10.1093/mind/LIX.236.433'
    )
    expect(buildSafeDoiUrl('javascript:alert(1)')).toBeNull()
    expect(buildSafeDoiUrl('https://evil.example/10.1000/abc')).toBeNull()
  })

  it('passes --citeproc, --bibliography, and optional --csl as safe array args only when enabled in Pandoc export', async() => {
    const { buildPandocArgs } = await import('main_renderer/export/pandocExportService')
    const { runDocumentExport, setDocumentExportCitationConfigProvider } = await import(
      'main_renderer/ipc/documentExport'
    )

    const withBib = buildPandocArgs(
      {
        format: 'docx',
        targetPath: '/tmp/out.docx',
        markdown: '# Doc\n',
        docDir: '/tmp/papers',
        bibliographyPath: '/tmp/papers/refs.bib',
        cslPath: '/tmp/papers/ieee.csl'
      },
      '/tmp/out.docx.tmp'
    )
    expect(withBib).toContain('--citeproc')
    expect(withBib).toContain('--bibliography=/tmp/papers/refs.bib')
    expect(withBib).toContain('--csl=/tmp/papers/ieee.csl')

    const withoutBib = buildPandocArgs(
      {
        format: 'odt',
        targetPath: '/tmp/out.odt',
        markdown: '# Doc\n'
      },
      '/tmp/out.odt.tmp'
    )
    expect(withoutBib).not.toContain('--citeproc')
    expect(withoutBib.some((arg) => arg.startsWith('--bibliography='))).toBe(false)

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl063-export-'))
    const bibFile = path.join(tmpDir, 'paper.bib')
    const cslFile = path.join(tmpDir, 'style.csl')
    fs.writeFileSync(bibFile, '@article{test2025, title={X}, author={Doe, Jane}, year={2025}}')
    fs.writeFileSync(cslFile, '<style/>')

    try {
      const exportPandocMock = vi.fn(async() => ({ ok: true, filePath: path.join(tmpDir, 'out.docx') }))
      const makeDeps = () => ({
        checkPandoc: async() => ({ available: true, version: '3.1' }),
        showSaveDialog: async() => ({ canceled: false, filePath: path.join(tmpDir, 'out.docx') }),
        exportPandoc: exportPandocMock,
        exportZip: vi.fn(),
        notifyProgress: vi.fn(),
        getLastTarget: () => undefined,
        setLastTarget: vi.fn(),
        getDocumentsDir: () => tmpDir
      })

      setDocumentExportCitationConfigProvider(() => ({
        enabled: false,
        globalBibPath: bibFile,
        globalCslPath: cslFile
      }))
      await runDocumentExport(
        {},
        {
          tabId: 't1',
          format: 'docx',
          markdown: '# Paper\n\n[@test2025]\n',
          pathname: path.join(tmpDir, 'doc.md')
        },
        makeDeps()
      )
      expect(exportPandocMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ bibliographyPath: undefined, cslPath: undefined })
      )

      setDocumentExportCitationConfigProvider(() => ({
        enabled: true,
        globalBibPath: '',
        globalCslPath: ''
      }))
      await runDocumentExport(
        {},
        {
          tabId: 't1',
          format: 'docx',
          markdown: '---\nbibliography: "./paper.bib"\ncsl: "./style.csl"\n---\n\n[@test2025]\n',
          pathname: path.join(tmpDir, 'doc.md')
        },
        makeDeps()
      )
      expect(exportPandocMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          bibliographyPath: bibFile,
          cslPath: cslFile
        })
      )
    } finally {
      setDocumentExportCitationConfigProvider(null)
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('keeps citation store idle when plugin is disabled and loads/updates when enabled', async() => {
    setActivePinia(createPinia())
    const loadLibraryFn = vi.fn(async() => ({
      sourcePath: '/tmp/refs.bib',
      cslPath: null,
      sourceOrigin: 'global' as const,
      entries: [
        {
          key: 'smith2024',
          type: 'article',
          title: 'Local Citations',
          authors: ['Jane Smith'],
          authorSummary: 'Jane Smith',
          year: '2024',
          venue: 'J. Softw.',
          formattedCitation: 'Jane Smith (2024) Local Citations.'
        }
      ]
    }))
    const unwatchFn = vi.fn(async() => undefined)
    let updateCallback: ((snap: unknown) => void) | null = null
    const win = window as unknown as {
      citation?: {
        loadLibrary: typeof loadLibraryFn
        unwatch: typeof unwatchFn
        onLibraryUpdated: (cb: (snap: unknown) => void) => () => void
      }
    }
    win.citation = {
      loadLibrary: loadLibraryFn,
      unwatch: unwatchFn,
      onLibraryUpdated: (cb) => {
        updateCallback = cb
        return () => {
          updateCallback = null
        }
      }
    }

    const { usePreferencesStore } = await import('@/store/preferences')
    const { useCitationStore } = await import('@/store/citation')
    const prefs = usePreferencesStore()
    const citation = useCitationStore()

    expect(prefs.bibtexPluginEnabled).toBe(false)
    expect(citation.enabled).toBe(false)
    expect(loadLibraryFn).not.toHaveBeenCalled()

    prefs.SET_USER_PREFERENCE({ bibtexPluginEnabled: true, bibtexLibraryPath: '/tmp/refs.bib' })
    await vi.waitFor(() => {
      expect(loadLibraryFn).toHaveBeenCalled()
    })
    expect(citation.search('smith')).toHaveLength(1)
    expect(typeof updateCallback).toBe('function')

    citation.disposePlugin()
    expect(unwatchFn).toHaveBeenCalled()
    expect(citation.entries).toEqual([])
  })

  it('protects active citation library from idle disposal, touches on sync queries, and allows disposal once empty or disabled', async() => {
    setActivePinia(createPinia())
    const sampleSnapshot = {
      sourcePath: '/tmp/refs.bib',
      cslPath: null,
      sourceOrigin: 'global' as const,
      entries: [
        {
          key: 'vaswani2017',
          type: 'inproceedings',
          title: 'Attention Is All You Need',
          authors: ['Ashish Vaswani'],
          authorSummary: 'Ashish Vaswani',
          year: '2017',
          venue: 'NeurIPS',
          formattedCitation: 'Ashish Vaswani (2017) Attention Is All You Need.'
        }
      ]
    }
    const loadLibraryFn = vi.fn(async() => sampleSnapshot)
    const unwatchFn = vi.fn(async() => undefined)
    const listenerBox: { cb: ((snap: unknown) => void) | null } = { cb: null }
    const win = window as unknown as {
      citation?: {
        loadLibrary: typeof loadLibraryFn
        unwatch: typeof unwatchFn
        onLibraryUpdated: (cb: (snap: unknown) => void) => () => void
      }
    }
    win.citation = {
      loadLibrary: loadLibraryFn,
      unwatch: unwatchFn,
      onLibraryUpdated: (cb) => {
        listenerBox.cb = cb
        return () => {
          listenerBox.cb = null
        }
      }
    }

    const { pluginHost } = await import('@/services/pluginHost/pluginHost')
    const { usePreferencesStore } = await import('@/store/preferences')
    const { useCitationStore } = await import('@/store/citation')
    const prefs = usePreferencesStore()
    const citation = useCitationStore()
    const touchSpy = vi.spyOn(pluginHost, 'touch')

    try {
      prefs.SET_USER_PREFERENCE({ bibtexPluginEnabled: true, bibtexLibraryPath: '/tmp/refs.bib' })
      await vi.waitFor(() => {
        expect(citation.entries).toHaveLength(1)
        expect(pluginHost.getState('builtin.bibtex-citation')).toBe('active')
      })

      // Advancing past idleDisposeMs (300_000ms) must NOT dispose while enabled with active entries
      const disposedWhileActive = pluginHost.sweepIdle(Date.now() + 600_000)
      expect(disposedWhileActive).not.toContain('builtin.bibtex-citation')
      expect(pluginHost.getState('builtin.bibtex-citation')).toBe('active')

      // Sync queries must keep working and renew idle timer via touch()
      touchSpy.mockClear()
      expect(citation.search('attention')).toHaveLength(1)
      expect(touchSpy).toHaveBeenCalledWith('builtin.bibtex-citation')

      touchSpy.mockClear()
      expect(citation.getByKey('vaswani2017')?.key).toBe('vaswani2017')
      expect(touchSpy).toHaveBeenCalledWith('builtin.bibtex-citation')

      // Once library becomes empty, idle disposal is allowed
      listenerBox.cb?.({
        sourcePath: null,
        cslPath: null,
        sourceOrigin: 'none',
        entries: []
      })
      expect(citation.entries).toHaveLength(0)
      const disposedWhenEmpty = pluginHost.sweepIdle(Date.now() + 600_000)
      expect(disposedWhenEmpty).toContain('builtin.bibtex-citation')
      expect(pluginHost.getState('builtin.bibtex-citation')).toBe('idle')
    } finally {
      touchSpy.mockRestore()
      citation.disposePlugin()
      prefs.SET_USER_PREFERENCE({ bibtexPluginEnabled: false })
    }
  })

  it('ships Light/Dark/Paper citation tokens, default-off schema, Plugins settings, and 10 locales', () => {
    const tokens = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    expect(tokens).toContain('--cite-chip-bg:')
    expect(tokens).toContain('--cite-chip-text:')

    const schema = JSON.parse(
      readFileSync(resolve(desktopRoot, 'src/main/preferences/schema.json'), 'utf8')
    ) as Record<string, { default?: unknown }>
    const staticPref = JSON.parse(
      readFileSync(resolve(desktopRoot, 'static/preference.json'), 'utf8')
    ) as Record<string, unknown>

    expect(schema.bibtexPluginEnabled?.default).toBe(false)
    expect(staticPref.bibtexPluginEnabled).toBe(false)

    const pluginsVue = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/prefComponents/plugins/index.vue'),
      'utf8'
    )
    expect(pluginsVue).toContain('bibtex-plugin-toggle')
    expect(pluginsVue).toContain('bibtex-library-input')
    expect(pluginsVue).toContain('bibtex-csl-input')

    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const lang of locales) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${lang}.json`), 'utf8')
      ) as {
        preferences?: {
          categories?: Record<string, string>
          plugins?: { citation?: Record<string, string> }
        }
        citation?: {
          suggest?: Record<string, string>
          card?: Record<string, string>
        }
      }
      expect(json.preferences?.categories?.plugins).toBeTruthy()
      expect(json.preferences?.plugins?.citation?.enableTitle).toBeTruthy()
      expect(json.preferences?.plugins?.citation?.bibPathLabel).toBeTruthy()
      expect(json.citation?.suggest?.empty).toBeTruthy()
      expect(json.citation?.card?.copy).toBeTruthy()
      expect(json.citation?.card?.openDoi).toBeTruthy()
    }
  })
})
