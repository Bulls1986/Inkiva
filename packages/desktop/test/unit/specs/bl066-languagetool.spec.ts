import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Context } from '@inkiva/kernel'
import { createReadOnlyDecorationRegistry } from '@/services/editor/readOnlyDecorations'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import {
  LANGUAGETOOL_DEFAULT_ENDPOINT,
  LANGUAGETOOL_PLUGIN_ID,
  LANGUAGETOOL_SERVICE_NAME,
  languagetoolPlugin,
  type LanguagetoolService
} from '@shared/plugins/languagetool'
import {
  applyDiagnosticReplacement,
  extractParagraphSegments,
  mapMatchesToDiagnostics,
  prepareLanguageToolDocument
} from '@shared/plugins/languagetool/markdownStripper'
import {
  checkWithLanguageTool,
  testLanguageToolConnection,
  validateLanguageToolEndpoint
} from '../../../src/main/languagetool/languagetoolClient'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useLanguagetoolStore } from '@/store/languagetool'

describe('BL-066 LanguageTool plugin', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('defaults languagetoolPluginEnabled to false across static defaults, schema, and store', () => {
    const schemaEntries = preferenceSchema as Record<string, { default?: unknown }>
    const prefs = usePreferencesStore()

    expect((staticPreferences as Record<string, unknown>).languagetoolPluginEnabled).toBe(false)
    expect((staticPreferences as Record<string, unknown>).languagetoolEndpoint).toBe(
      LANGUAGETOOL_DEFAULT_ENDPOINT
    )
    expect((staticPreferences as Record<string, unknown>).languagetoolLanguage).toBe('auto')
    expect((staticPreferences as Record<string, unknown>).languagetoolIgnoredRules).toEqual([])

    expect(schemaEntries.languagetoolPluginEnabled?.default).toBe(false)
    expect(schemaEntries.languagetoolEndpoint?.default).toBe(LANGUAGETOOL_DEFAULT_ENDPOINT)
    expect(schemaEntries.languagetoolLanguage?.default).toBe('auto')
    expect(schemaEntries.languagetoolIgnoredRules?.default).toEqual([])

    expect(prefs.languagetoolPluginEnabled).toBe(false)
    expect(prefs.languagetoolEndpoint).toBe(LANGUAGETOOL_DEFAULT_ENDPOINT)
    expect(prefs.languagetoolLanguage).toBe('auto')
    expect(prefs.languagetoolIgnoredRules).toEqual([])
  })

  it('strips YAML frontmatter, code blocks, inline code, math, and link URLs while preserving exact offsets', () => {
    const md = [
      '---',
      'title: teh frontmatter',
      '---',
      '',
      'Here is `teh_code()` and $x + teh$ inline.',
      '',
      '```ts',
      'const teh = 123',
      '```',
      '',
      '$$',
      '\\alpha + teh',
      '$$',
      '',
      'Visit [Inkiva](https://example.com/teh-bad) for teh actual typo.'
    ].join('\n')

    const prepared = prepareLanguageToolDocument(md)

    expect(prepared.plainText).not.toContain('frontmatter')
    expect(prepared.plainText).not.toContain('teh_code')
    expect(prepared.plainText).not.toContain('123')
    expect(prepared.plainText).not.toContain('\\alpha')
    expect(prepared.plainText).not.toContain('https://example.com/teh-bad')
    expect(prepared.plainText).toContain('Visit Inkiva for teh actual typo.')

    const matchIdx = prepared.plainText.indexOf('teh actual')
    expect(matchIdx).toBeGreaterThan(-1)

    const diagnostics = mapMatchesToDiagnostics(prepared, [
      {
        message: 'Possible typo: you meant "the".',
        shortMessage: 'Spelling mistake',
        offset: matchIdx,
        length: 3,
        replacements: [{ value: 'the' }, { value: 'ten' }],
        rule: {
          id: 'MORFOLOGIK_RULE_EN_US',
          category: { id: 'TYPOS', name: 'Possible Typo' },
          issueType: 'misspelling'
        }
      },
      // Any match landing inside a stripped placeholder span must be dropped safely
      {
        message: 'Masked noise',
        offset: prepared.plainText.indexOf('inline.') - 5,
        length: 3,
        replacements: [],
        rule: {
          id: 'FAKE_NOISE',
          category: { id: 'MISC', name: 'Misc' },
          issueType: 'style'
        }
      }
    ])

    expect(diagnostics).toHaveLength(1)
    const diag = diagnostics[0]!
    expect(diag.matchedText).toBe('teh')
    expect(md.slice(diag.startOffset, diag.endOffset)).toBe('teh')
    expect(diag.startLine).toBe(15)
    expect(diag.severity).toBe('warning')
    expect(diag.replacements).toEqual(['the', 'ten'])

    const replaced = applyDiagnosticReplacement(md, diag, 'the')
    expect(replaced).not.toBeNull()
    expect(replaced!).toContain('Visit [Inkiva](https://example.com/teh-bad) for the actual typo.')
    // Stale diagnostic on mutated markdown returns null safely
    expect(applyDiagnosticReplacement(replaced!, diag, 'the')).toBeNull()
  })

  it('extracts stable paragraph segments with offsets for per-paragraph debounced checks', () => {
    const md = '# Title\n\nFirst paragraph.\n\n```js\ncode()\n```\n\nSecond paragraph.'
    const segments = extractParagraphSegments(md)

    expect(segments).toHaveLength(3)
    expect(segments.map((s) => s.plainText)).toEqual(['Title', 'First paragraph.', 'Second paragraph.'])
    expect(segments[1]!.hash).not.toBe(segments[2]!.hash)
  })

  it('enforces BL-057 offline guard: allows loopback hosts and blocks external endpoints without calling fetch', async() => {
    expect(
      validateLanguageToolEndpoint('http://127.0.0.1:8081/v2/check', true)
    ).toMatchObject({ ok: true, isLoopback: true })
    expect(
      validateLanguageToolEndpoint('http://localhost:8081/v2/check', true)
    ).toMatchObject({ ok: true, isLoopback: true })
    expect(
      validateLanguageToolEndpoint('http://[::1]:8081/v2/check', true)
    ).toMatchObject({ ok: true, isLoopback: true })
    expect(
      validateLanguageToolEndpoint('file:///etc/passwd', false)
    ).toMatchObject({ ok: false, code: 'INVALID_URL' })

    const fetchSpy = vi.fn()
    const blocked = await checkWithLanguageTool(
      {
        endpoint: 'https://api.languagetool.org/v2/check',
        language: 'en-US',
        text: 'Hello wrld.'
      },
      { blockRemoteImages: true, fetchImpl: fetchSpy as unknown as typeof fetch }
    )

    expect(blocked.ok).toBe(false)
    expect(blocked.code).toBe('OFFLINE_BLOCKED')
    expect(blocked.matches).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('sends LanguageTool /v2/check POST requests and handles timeout/network errors cleanly', async() => {
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async() => ({
        matches: [
          {
            message: 'Typo',
            offset: 6,
            length: 4,
            replacements: [{ value: 'world' }],
            rule: { id: 'TYPO', issueType: 'misspelling', category: { id: 'TYPOS', name: 'Typos' } }
          }
        ]
      })
    })

    const res = await checkWithLanguageTool(
      {
        endpoint: 'http://127.0.0.1:8081/v2/check',
        language: 'en-US',
        text: 'Hello wrld'
      },
      { blockRemoteImages: true, fetchImpl: okFetch as unknown as typeof fetch }
    )

    expect(res.ok).toBe(true)
    expect(res.matches).toHaveLength(1)
    expect(okFetch).toHaveBeenCalledTimes(1)
    const [reqUrl, reqInit] = okFetch.mock.calls[0]!
    expect(reqUrl).toBe('http://127.0.0.1:8081/v2/check')
    expect(reqInit.method).toBe('POST')

    const abortFetch = vi.fn().mockRejectedValue(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
    const timedOut = await testLanguageToolConnection(
      { endpoint: 'http://127.0.0.1:8081/v2/check', language: 'auto' },
      { blockRemoteImages: false, fetchImpl: abortFetch as unknown as typeof fetch, timeoutMs: 25 }
    )
    expect(timedOut.ok).toBe(false)
    expect(timedOut.code).toBe('TIMEOUT')
  })

  it('mounts @inkiva/kernel plugin via child scope, supports rule ignore & cleanup on dispose', () => {
    const rootCtx = new Context()
    const port = createReadOnlyDecorationRegistry()
    const handle = rootCtx.plugin(languagetoolPlugin, { decorationPort: port })

    const service = rootCtx.get<LanguagetoolService>(LANGUAGETOOL_SERVICE_NAME)
    expect(service).toBeDefined()
    expect(port.hasActiveProviders()).toBe(true)

    service!.ignoreRule('WHITESPACE_RULE')
    expect(service!.getIgnoredRules()).toEqual(['WHITESPACE_RULE'])

    handle.dispose()
    expect(rootCtx.get(LANGUAGETOOL_SERVICE_NAME)).toBeUndefined()
    expect(port.hasActiveProviders()).toBe(false)
  })

  it('keeps zero timers, zero IPC calls, and zero decoration providers when disabled; debounces >=800ms when enabled', async() => {
    vi.useFakeTimers()

    const checkText = vi.fn(async(req: { endpoint: string; language: string; text: string }) => {
      expect(() => structuredClone(req)).not.toThrow()
      const offset = req.text.indexOf('teh')
      return {
        ok: true,
        latencyMs: 12,
        matches:
          offset >= 0
            ? [
              {
                message: 'Possible typo',
                offset,
                length: 3,
                replacements: [{ value: 'the' }],
                rule: {
                  id: 'EN_TYPO',
                  issueType: 'grammar',
                  category: { id: 'GRAMMAR', name: 'Grammar' }
                }
              }
            ]
            : []
      }
    })

    Object.defineProperty(window, 'languagetool', {
      configurable: true,
      value: {
        checkText,
        testConnection: vi.fn().mockResolvedValue({ ok: true, latencyMs: 5 })
      }
    })
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        ipcRenderer: {
          invoke: vi.fn().mockResolvedValue({ ok: true, applied: {} }),
          send: vi.fn(),
          on: vi.fn()
        }
      }
    })

    const editorStore = useEditorStore()
    const prefs = usePreferencesStore()
    const ltStore = useLanguagetoolStore()

    editorStore.currentFile = {
      id: 'tab-lt-1',
      filename: 'draft.md',
      pathname: '/tmp/draft.md',
      markdown: 'This is teh test.'
    } as never

    // Disabled by default: 0 IPC calls, 0 decorations, 0 providers
    ltStore.scheduleCheckForActiveDocument()
    await vi.advanceTimersByTimeAsync(2000)
    expect(checkText).not.toHaveBeenCalled()
    expect(ltStore.diagnostics).toEqual([])
    expect(ltStore.decorationPort.hasActiveProviders()).toBe(false)

    // Enable plugin -> debounces >= 800ms
    prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: true })
    await vi.advanceTimersByTimeAsync(700)
    expect(checkText).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(300)
    expect(checkText).toHaveBeenCalledTimes(1)
    expect(ltStore.diagnostics).toHaveLength(1)
    expect(ltStore.diagnostics[0]!.ruleId).toBe('EN_TYPO')
    expect(ltStore.decorationPort.getDecorations('/tmp/draft.md')).toHaveLength(1)
    expect(ltStore.decorationPort.getDecorations('/tmp/draft.md')[0]).toMatchObject({
      kind: 'inline-range',
      source: LANGUAGETOOL_PLUGIN_ID
    })

    // Ignoring a rule updates preferences cleanly and removes matching diagnostics
    await ltStore.ignoreRule('EN_TYPO')
    expect(prefs.languagetoolIgnoredRules).toEqual(['EN_TYPO'])
    expect(ltStore.diagnostics).toEqual([])
    expect(ltStore.decorationPort.getDecorations('/tmp/draft.md')).toEqual([])

    // Restoring the rule brings back active diagnostics on refresh and allows single-step replacement
    await ltStore.unignoreRule('EN_TYPO')
    await vi.advanceTimersByTimeAsync(950)
    expect(ltStore.diagnostics).toHaveLength(1)
    let updatedMarkdown = ''
    const applied = ltStore.applyReplacement(ltStore.diagnostics[0]!.id, 'the', (nextMd) => {
      updatedMarkdown = nextMd
      editorStore.currentFile!.markdown = nextMd
    })
    expect(applied).toBe(true)
    expect(updatedMarkdown).toBe('This is the test.')

    // Disabling tears down provider and clears everything cleanly
    prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: false })
    await vi.advanceTimersByTimeAsync(50)
    expect(ltStore.decorationPort.hasActiveProviders()).toBe(false)
    expect(ltStore.diagnostics).toEqual([])
  })

  it('protects active diagnostics from idle disposal so decorations stay intact until cleared or disabled', async() => {
    vi.useFakeTimers()
    const checkText = vi.fn(async(req: { endpoint: string; language: string; text: string }) => {
      const offset = req.text.indexOf('teh')
      return {
        ok: true,
        latencyMs: 5,
        matches: offset >= 0
          ? [{
            message: 'Possible typo',
            offset,
            length: 3,
            replacements: [{ value: 'the' }],
            rule: {
              id: 'EN_TYPO_IDLE',
              issueType: 'grammar',
              category: { id: 'GRAMMAR', name: 'Grammar' }
            }
          }]
          : []
      }
    })

    Object.defineProperty(window, 'languagetool', {
      configurable: true,
      value: {
        checkText,
        testConnection: vi.fn().mockResolvedValue({ ok: true, latencyMs: 5 })
      }
    })

    const { pluginHost } = await import('@/services/pluginHost/pluginHost')
    const editorStore = useEditorStore()
    const prefs = usePreferencesStore()
    const ltStore = useLanguagetoolStore()

    editorStore.currentFile = {
      id: 'tab-lt-idle-1',
      filename: 'idle-check.md',
      pathname: '/tmp/idle-check.md',
      markdown: 'Keep teh wavy underline.'
    } as never

    try {
      prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: true })
      await vi.advanceTimersByTimeAsync(1000)

      expect(ltStore.status).toBe('ready')
      expect(ltStore.diagnostics).toHaveLength(1)
      expect(ltStore.decorationPort.getDecorations('/tmp/idle-check.md')).toHaveLength(1)
      expect(pluginHost.getState('builtin.languagetool')).toBe('active')

      // Advancing past idleDisposeMs (300_000ms) must NOT dispose while active diagnostics exist
      const disposedWithDiagnostics = pluginHost.sweepIdle(Date.now() + 600_000)
      expect(disposedWithDiagnostics).not.toContain('builtin.languagetool')
      expect(pluginHost.getState('builtin.languagetool')).toBe('active')
      expect(ltStore.decorationPort.getDecorations('/tmp/idle-check.md')).toHaveLength(1)

      // Once diagnostics are cleared, idle disposal proceeds normally
      ltStore.diagnostics = []
      const disposedWhenIdle = pluginHost.sweepIdle(Date.now() + 600_000)
      expect(disposedWhenIdle).toContain('builtin.languagetool')
      expect(pluginHost.getState('builtin.languagetool')).toBe('idle')
    } finally {
      prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: false })
      await vi.advanceTimersByTimeAsync(50)
    }
  })

  it('supports request cancellation via AbortController and preserves structuredClone IPC safety', async() => {
    const controller = new AbortController()
    controller.abort()

    const abortedFetch = vi.fn().mockImplementation((_url, init) => {
      expect(init.signal?.aborted).toBe(true)
      return Promise.reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
    })

    const res = await checkWithLanguageTool(
      {
        endpoint: 'http://127.0.0.1:8081/v2/check',
        language: 'auto',
        text: 'Abort check.'
      },
      { fetchImpl: abortedFetch as unknown as typeof fetch, signal: controller.signal }
    )

    expect(res.ok).toBe(false)
    expect(res.code).toBe('TIMEOUT')
    expect(() => structuredClone(res)).not.toThrow()
  })

  it('uses redirect: manual, blocks 3xx redirects, and enforces 2 MB streaming limit without content-length (R5-1-3)', async() => {
    let seenRedirect: RequestRedirect | undefined
    const redirectFetch = vi.fn().mockImplementation((_url, init: RequestInit) => {
      seenRedirect = init.redirect
      return Promise.resolve({
        ok: false,
        status: 302,
        headers: new Headers({ location: 'https://evil.example.com/v2/check' })
      })
    })
    const redirectRes = await checkWithLanguageTool(
      { endpoint: 'http://127.0.0.1:8081/v2/check', language: 'auto', text: 'Redirect check.' },
      { blockRemoteImages: true, fetchImpl: redirectFetch as unknown as typeof fetch }
    )
    expect(seenRedirect).toBe('manual')
    expect(redirectRes.ok).toBe(false)
    expect(redirectRes.code).toBe('OFFLINE_BLOCKED')

    const cancelMock = vi.fn(async() => {})
    const bigChunk = new Uint8Array(1024 * 1024 + 1024)
    let readCount = 0
    const streamFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: {
        getReader: () => ({
          read: async() => {
            readCount += 1
            if (readCount <= 3) return { done: false, value: bigChunk }
            return { done: true, value: undefined }
          },
          cancel: cancelMock
        })
      }
    })
    const bigRes = await checkWithLanguageTool(
      { endpoint: 'http://127.0.0.1:8081/v2/check', language: 'auto', text: 'Stream cap.' },
      { fetchImpl: streamFetch as unknown as typeof fetch }
    )
    expect(bigRes.ok).toBe(false)
    expect(bigRes.code).toBe('INVALID_RESPONSE')
    expect(bigRes.error).toMatch(/2 MB/i)
    expect(cancelMock).toHaveBeenCalledTimes(1)
  })

  it('skips LanguageTool checks for encrypted tabs and encrypted envelopes (R5-1-3)', async() => {
    const checkTextSpy = vi.fn(async() => ({ ok: true, latencyMs: 1, matches: [] }))
    Object.defineProperty(window, 'languagetool', {
      configurable: true,
      value: { checkText: checkTextSpy }
    })

    const prefs = usePreferencesStore()
    const editor = useEditorStore()
    const ltStore = useLanguagetoolStore()
    prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: true })

    try {
      editor.currentFile = {
        id: 'enc-tab',
        pathname: '/tmp/secret.md',
        filename: 'secret.md',
        markdown: 'Some unlocked encrypted text with a typo.',
        isEncrypted: true
      } as never
      await ltStore.runCheckForActiveDocument()
      expect(checkTextSpy).not.toHaveBeenCalled()
      expect(ltStore.diagnostics).toEqual([])

      editor.currentFile = {
        id: 'env-tab',
        pathname: '/tmp/env.md',
        filename: 'env.md',
        markdown: '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----\nVersion: INKIVA-ENC-v1\nPayload: AAAA\n-----END INKIVA ENCRYPTED DOCUMENT-----',
        isEncrypted: false
      } as never
      await ltStore.runCheckForActiveDocument()
      expect(checkTextSpy).not.toHaveBeenCalled()
    } finally {
      prefs.SET_USER_PREFERENCE({ languagetoolPluginEnabled: false })
    }
  })
})
