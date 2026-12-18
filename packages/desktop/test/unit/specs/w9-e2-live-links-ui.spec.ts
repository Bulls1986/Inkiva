import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codeExecutionOutputs } from '@shared/plugins/codeRun'
import { useEditorStore } from '@/store/editor'
import { useLiveLinksStore } from '@/store/liveLinks'
import { usePreferencesStore } from '@/store/preferences'
import { usePreflightStore } from '@/store/preflight'
import { useReviewAnnotationsStore } from '@/store/reviewAnnotations'
import { scanEngine2DocumentInventory } from '@/components/liveLinks/liveLinkParsers'

const desktopRoot = resolve(__dirname, '../../..')

const setCurrentDocument = (
  markdown: string,
  options: {
    id?: string
    pathname?: string
    isReadOnly?: boolean
    isEncrypted?: boolean
  } = {}
) => {
  const editorStore = useEditorStore()
  editorStore.tabs = [
    {
      id: options.id ?? 'tab-e2',
      pathname: options.pathname ?? '/workspace/docs/spec.md',
      filename: 'spec.md',
      markdown,
      isReadOnly: options.isReadOnly ?? false,
      isEncrypted: options.isEncrypted ?? false
    } as never
  ]
  editorStore.currentFile = editorStore.tabs[0]
}

describe('Wave 9 Engine 2 Live Links UI & Store (BL-085..089 / 104..105 / 116..119)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    codeExecutionOutputs.clearAll()
    const win = window as unknown as {
      liveLinks?: {
        readTarget: ReturnType<typeof vi.fn>
      }
    }
    win.liveLinks = {
      readTarget: vi.fn(async({ relativePath }: { relativePath: string }) => {
        if (relativePath === './data/metrics.csv') {
          return {
            ok: true,
            realPath: '/workspace/docs/data/metrics.csv',
            content: 'Quarter,Revenue\nQ1,100\nQ2,150\n',
            byteLength: 32
          }
        }
        if (relativePath === './bench.json') {
          return {
            ok: true,
            realPath: '/workspace/docs/bench.json',
            content: JSON.stringify({ metrics: { p95_ms: 14.2 } }),
            byteLength: 28
          }
        }
        if (relativePath === './src/app.ts') {
          return {
            ok: true,
            realPath: '/workspace/docs/src/app.ts',
            content: 'line1\nconst a = 1\nconst b = 2\nline4\n',
            byteLength: 34
          }
        }
        return { ok: false, code: 'NOT_REGULAR_FILE', error: 'Not found' }
      })
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    codeExecutionOutputs.clearAll()
    vi.restoreAllMocks()
  })

  it('defaults all Engine 2 UI chrome closed (0px resting) and scans inventory cleanly without wiki syntax', () => {
    setCurrentDocument('Just plain prose without any live links.\n![[ignored-wiki-embed]]\n')
    const liveStore = useLiveLinksStore()
    liveStore.refreshDocumentInventory()

    expect(liveStore.livePanelOpen).toBe(false)
    expect(liveStore.promptRunnerOpen).toBe(false)
    expect(liveStore.pdfSplitOpen).toBe(false)
    expect(liveStore.whiteboardModalOpen).toBe(false)
    expect(liveStore.aiChunksVisible).toBe(false)
    expect(liveStore.httpPluginEnabled).toBe(false)
    expect(liveStore.customCliPluginEnabled).toBe(false)
    expect(liveStore.hasPromptVariables).toBe(false)
    expect(liveStore.hasEngine2Targets).toBe(false)
  })

  it('keeps floating Engine 2 triggers hidden (0px resting) for plain diagrams, plain code fences, and plain tables', () => {
    const plainDiagramAndTableDoc = [
      '# Diagram visual baseline',
      '',
      'The diagram block should use the same quiet editor surface as the rest of the document.',
      '',
      '| Surface | State | Token |',
      '| --- | --- | --- |',
      '| Editor | elevated | `--surface-editor` |',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Write] --> B{Review}',
      '```',
      '',
      '```ts',
      'const appearance = "paper"',
      '```'
    ].join('\n')

    setCurrentDocument(plainDiagramAndTableDoc)
    const liveStore = useLiveLinksStore()
    liveStore.refreshDocumentInventory()
    expect(liveStore.documentInventory.inlineTables).toHaveLength(1)
    expect(liveStore.documentInventory.codeFences).toHaveLength(2)
    expect(liveStore.hasEngine2Targets).toBe(false)

    setCurrentDocument('| A | B |\n| --- | --- |\n| 1 | =A1*2 |\n')
    liveStore.refreshDocumentInventory()
    expect(liveStore.hasEngine2Targets).toBe(true)

    setCurrentDocument('```ts title="app.ts"\nconst x = 1\n```\n')
    liveStore.refreshDocumentInventory()
    expect(liveStore.hasEngine2Targets).toBe(true)

    setCurrentDocument('```http\nGET https://api.example.com/health\n```\n')
    liveStore.refreshDocumentInventory()
    expect(liveStore.hasEngine2Targets).toBe(true)
  })

  it('debounces inventory scanning off editing/tab-switch hot paths, refreshes synchronously on open/refresh, and cleans timers on dispose', async() => {
    vi.useFakeTimers()
    setCurrentDocument('Initial plain document without triggers', { id: 'tab-plain' })
    const liveStore = useLiveLinksStore()
    const editorStore = useEditorStore()

    expect(liveStore.hasEngine2Targets).toBe(false)
    expect(liveStore.hasPromptVariables).toBe(false)

    // Typing formula table markdown must not synchronously scan on the input hot path
    editorStore.currentFile!.markdown = '| A | B |\n| --- | --- |\n| 1 | =A1*2 |\n'
    await nextTick()
    expect(liveStore.documentInventory.inlineTables).toHaveLength(0)
    expect(liveStore.hasEngine2Targets).toBe(false)

    vi.advanceTimersByTime(200)
    expect(liveStore.hasEngine2Targets).toBe(false)

    // Rapid consecutive edit resets debounce window
    editorStore.currentFile!.markdown = '| A | B |\n| --- | --- |\n| 2 | =A1*3 |\n'
    await nextTick()
    vi.advanceTimersByTime(200)
    expect(liveStore.hasEngine2Targets).toBe(false)

    vi.advanceTimersByTime(200)
    expect(liveStore.hasEngine2Targets).toBe(true)
    expect(liveStore.documentInventory.inlineTables).toHaveLength(1)

    // Tab switching resets stale triggers immediately without blocking on a sync scan,
    // and large documents (>= 20k chars) use a longer debounce window
    const largeDoc = `${'x'.repeat(25_000)}\n\`\`\`ts title="big.ts"\nconst a = 1\n\`\`\`\n`
    setCurrentDocument(largeDoc, { id: 'tab-large' })
    await nextTick()
    expect(liveStore.hasEngine2Targets).toBe(false)
    expect(liveStore.documentInventory.codeFences).toHaveLength(0)

    vi.advanceTimersByTime(400)
    expect(liveStore.hasEngine2Targets).toBe(false)

    vi.advanceTimersByTime(400)
    expect(liveStore.hasEngine2Targets).toBe(true)
    expect(liveStore.documentInventory.codeFences).toHaveLength(1)

    // Opening Prompt Runner or Live Panel or calling refreshDocumentInventory scans synchronously
    setCurrentDocument('Prompt for {{team:Engineering}}', { id: 'tab-prompt' })
    await nextTick()
    expect(liveStore.hasPromptVariables).toBe(false)
    liveStore.openPromptRunner()
    expect(liveStore.hasPromptVariables).toBe(true)
    expect(liveStore.promptRenderResult.renderedText).toContain('Engineering')
    liveStore.closePromptRunner()

    setCurrentDocument('```http\nGET https://api.example.com/v1\n```\n', { id: 'tab-http' })
    await nextTick()
    expect(liveStore.hasEngine2Targets).toBe(false)
    liveStore.openLivePanel()
    expect(liveStore.hasEngine2Targets).toBe(true)
    liveStore.closeLivePanel()

    setCurrentDocument('| X | Y |\n| --- | --- |\n| 10 | =A1+5 |\n', { id: 'tab-refresh' })
    await nextTick()
    expect(liveStore.hasEngine2Targets).toBe(false)
    liveStore.refreshDocumentInventory()
    expect(liveStore.hasEngine2Targets).toBe(true)

    // disposeKernelService cancels pending debounced scans so timers never leak
    setCurrentDocument('| X | Y |\n| --- | --- |\n| 20 | =A1+9 |\n', { id: 'tab-dispose' })
    await nextTick()
    expect(liveStore.hasEngine2Targets).toBe(false)
    liveStore.disposeKernelService()
    vi.advanceTimersByTime(2000)
    expect(liveStore.hasEngine2Targets).toBe(false)
  })

  it('handles BL-085 CSV/table formulas (BL-116) & lightweight SVG charts plus BL-087 source & BL-104 metrics', async() => {
    const md = [
      '# Report',
      '',
      '| Item | Amount | Formula |',
      '| --- | --- | --- |',
      '| A | 10 | =B1*2 |',
      '| B | 20 | =SUM(B1:B2) |',
      '',
      '[Sales CSV](./data/metrics.csv)',
      '[P95 Latency](./bench.json#metrics.p95_ms)',
      '[App Code](./src/app.ts#L2-L3)',
      '[Arch PDF](./.assets/arch.pdf#page=12)',
      '[System Diagram](./.assets/arch.svg)',
      '',
      '```ts {2} diff title="handler.ts" showLineNumbers',
      ' const x = 1',
      '+const y = 2',
      '```'
    ].join('\n')
    setCurrentDocument(md)
    const liveStore = useLiveLinksStore()
    liveStore.refreshDocumentInventory()

    expect(liveStore.hasEngine2Targets).toBe(true)
    const evaluated = liveStore.evaluateInlineTable(
      liveStore.documentInventory.inlineTables[0]!.headers,
      liveStore.documentInventory.inlineTables[0]!.rows
    )
    expect(evaluated.formulaEval.hasErrors).toBe(false)
    expect(evaluated.displayRows[0]![2]).toBe('20')
    expect(evaluated.displayRows[1]![2]).toBe('30')
    expect(evaluated.aggregations[1]!.sum).toBe(30)

    const svg = liveStore.buildTableSvgChart(['Item', 'Amount'], evaluated.displayRows, 'bar', 'Amounts')
    expect(svg).toContain('<svg')
    expect(svg).toContain('<rect')

    const csv = await liveStore.loadCsvCard('csv-1', './data/metrics.csv')
    expect(csv.error).toBeNull()
    expect(csv.aggregations[1]!.sum).toBe(250)

    const snippet = await liveStore.loadSourceSnippet('src-1', './src/app.ts', 2, 3)
    expect(snippet.result?.ok).toBe(true)
    if (snippet.result?.ok) {
      expect(snippet.result.text).toBe('const a = 1\nconst b = 2')
    }

    const metricOk = await liveStore.loadMetricPill('m-1', 'json', './bench.json', 'metrics.p95_ms')
    expect(metricOk.result?.ok).toBe(true)
    if (metricOk.result?.ok) {
      expect(metricOk.result.formattedValue).toBe('14.2')
    }

    const metricProto = await liveStore.loadMetricPill('m-proto', 'json', './bench.json', '__proto__')
    expect(metricProto.result?.ok).toBe(false)
    if (metricProto.result && !metricProto.result.ok) {
      expect(metricProto.result.code).toBe('FORBIDDEN_KEY')
    }

    const fenceAnn = liveStore.annotateCodeBlock(
      liveStore.documentInventory.codeFences[0]!.code,
      liveStore.documentInventory.codeFences[0]!.infoString
    )
    expect(fenceAnn[1]!.highlighted).toBe(true)
    expect(fenceAnn[1]!.diffKind).toBe('add')
  })

  it('handles BL-086 PDF #page=N split navigation, BL-088 Prompt Runner & single-slot drawer exclusivity', async() => {
    const md = 'Review for {{audience:Engineers}} using output {{block:py-1}}\n\n[Spec](./.assets/spec.pdf#page=12)'
    setCurrentDocument(md, { id: 'tab-e2' })

    codeExecutionOutputs.setRunning('tab-e2', 'py-1', 'run-1', 'python')
    codeExecutionOutputs.setOutput('tab-e2', 'py-1', {
      runId: 'run-1',
      language: 'python',
      status: 'success',
      exitCode: 0,
      stdout: '42',
      stderr: '',
      durationMs: 12,
      truncated: false,
      updatedAt: Date.now()
    })

    const liveStore = useLiveLinksStore()
    liveStore.refreshDocumentInventory()
    const preflightStore = usePreflightStore()
    const reviewStore = useReviewAnnotationsStore()

    expect(liveStore.hasPromptVariables).toBe(true)
    liveStore.openPromptRunner()
    expect(liveStore.promptRunnerOpen).toBe(true)
    expect(liveStore.promptRenderResult.renderedText).toContain('Engineers')
    expect(liveStore.promptRenderResult.renderedText).toContain('42')

    // Single-slot right drawer mutual exclusion with ReviewAnnotationPanel & PreflightDrawer
    reviewStore.openPanel()
    expect(reviewStore.panelOpen).toBe(true)
    expect(liveStore.promptRunnerOpen).toBe(false)

    liveStore.openPromptRunner()
    expect(liveStore.promptRunnerOpen).toBe(true)
    expect(reviewStore.panelOpen).toBe(false)

    preflightStore.drawerOpen = true
    await nextTick()
    expect(liveStore.promptRunnerOpen).toBe(false)

    const pdfOk = liveStore.openMediaLink('./.assets/spec.pdf#page=12', 'Spec')
    expect(pdfOk.ok).toBe(true)
    expect(liveStore.pdfSplitOpen).toBe(true)
    expect(liveStore.promptRunnerOpen).toBe(false)
    expect(liveStore.pdfSplitSession?.pageNumber).toBe(12)

    liveStore.setPdfPage(18)
    expect(liveStore.pdfSplitSession?.pageNumber).toBe(18)

    const pdfEscaped = liveStore.openMediaLink('../secret.pdf#page=1', 'Leak')
    expect(pdfEscaped.ok).toBe(false)
    expect(liveStore.pdfSplitSession?.error).toBeTruthy()
  })

  it('enforces BL-057 offline HTTP guard, BL-075 encrypted guard, BL-058 readonly guard, BL-117 whiteboard undo/redo & BL-119 llms.txt', async() => {
    const httpMd = '# API Doc\n\n```http\nGET https://api.example.com/status\n```\n'
    setCurrentDocument(httpMd, { id: 'tab-http' })
    const liveStore = useLiveLinksStore()
    const prefStore = usePreferencesStore()

    // Disabled by default
    const disabledRes = await liveStore.executeHttpBlock('fence-3', 'GET https://api.example.com/status')
    expect(disabledRes.ok).toBe(false)
    if (!disabledRes.ok) expect(disabledRes.code).toBe('PLUGIN_DISABLED')

    // Enable plugin + BL-057 offline privacy blocks network call
    liveStore.setHttpPluginEnabled(true)
    prefStore.blockRemoteImages = true
    const mockSend = vi.fn()
    const offlineRes = await liveStore.executeHttpBlock('fence-3', 'GET https://api.example.com/status', {
      transport: { send: mockSend }
    })
    expect(offlineRes.ok).toBe(false)
    if (!offlineRes.ok) expect(offlineRes.code).toBe('OFFLINE_BLOCKED')
    expect(mockSend).not.toHaveBeenCalled()

    // Online + explicit click succeeds; BL-058 readonly blocks response insert
    prefStore.blockRemoteImages = false
    mockSend.mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
      durationMs: 25
    })
    const onlineRes = await liveStore.executeHttpBlock('fence-3', 'GET https://api.example.com/status', {
      transport: { send: mockSend }
    })
    expect(onlineRes.ok).toBe(true)

    setCurrentDocument(httpMd, { id: 'tab-ro', isReadOnly: true })
    if (onlineRes.ok) {
      const insertRo = liveStore.insertHttpResponseExample('tab-ro', httpMd, 5, onlineRes.response)
      expect(insertRo.ok).toBe(false)
      if (!insertRo.ok) expect(insertRo.code).toBe('READONLY_GUARD')
    }

    // BL-117 Whiteboard add, undo, redo, export SVG & BL-075 encrypted guard
    setCurrentDocument('# Whiteboard', { id: 'tab-wb', isReadOnly: false, isEncrypted: false })
    liveStore.openWhiteboard()
    expect(liveStore.whiteboardModalOpen).toBe(true)
    expect(
      liveStore.executeWhiteboardCommand({
        type: 'add',
        element: { id: 'el-1', kind: 'rect', x: 10, y: 10, width: 100, height: 60 }
      })
    ).toBe(true)
    expect(liveStore.whiteboardDoc.elements).toHaveLength(1)
    expect(liveStore.undoWhiteboard()).toBe(true)
    expect(liveStore.whiteboardDoc.elements).toHaveLength(0)
    expect(liveStore.redoWhiteboard()).toBe(true)
    expect(liveStore.whiteboardDoc.elements).toHaveLength(1)

    const svgExport = liveStore.exportWhiteboardSvg()
    expect(svgExport.ok).toBe(true)
    if (svgExport.ok) {
      expect(svgExport.svg).toContain('<inkiva-whiteboard')
    }

    // BL-119 AI chunks & llms.txt omitting encrypted files
    setCurrentDocument('# Sec 1\nHello world\n\n# Sec 2\nSecond body', { id: 'tab-chunks' })
    liveStore.setAiChunksVisible(true)
    expect(liveStore.aiChunksResult?.ok).toBe(true)
    if (liveStore.aiChunksResult?.ok) {
      expect(liveStore.aiChunksResult.chunks.length).toBeGreaterThanOrEqual(2)
    }

    const llms = liveStore.buildLlmsTxt('Inkiva Docs', 'Summary', [
      { relativePath: 'guide.md', content: '# Guide\nPublic guide', isEncrypted: false },
      { relativePath: 'secret.md', content: 'cipher', isEncrypted: true },
      { relativePath: '../escape.md', content: '# Bad', isEncrypted: false }
    ])
    expect(llms.includedCount).toBe(1)
    expect(llms.skippedEncryptedPaths).toEqual(['secret.md'])
    expect(llms.skippedInvalidPaths).toEqual(['../escape.md'])
    expect(llms.content).toContain('[Guide](guide.md)')
  })

  it('unmounts LiveLinkCardOverlay & LiveWhiteboardModal from app.vue while keeping pure parsers and active drawers clean', () => {
    const vueFiles = [
      'src/renderer/src/components/liveLinks/PromptRunnerDrawer.vue',
      'src/renderer/src/components/liveLinks/PdfSplitPaneDrawer.vue'
    ]
    for (const rel of vueFiles) {
      const content = readFileSync(resolve(desktopRoot, rel), 'utf8')
      expect(content).not.toMatch(/[\u4e00-\u9fff]/)
      const withoutVarFallback = content.replace(/var\(--[a-zA-Z0-9-]+,\s*#(?:ffffff|000000)\)/gi, '')
      expect(withoutVarFallback).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    }

    const appVue = readFileSync(resolve(desktopRoot, 'src/renderer/src/pages/app.vue'), 'utf8')
    expect(appVue).not.toContain('LiveLinkCardOverlay')
    expect(appVue).not.toContain('live-link-card-overlay')
    expect(appVue).not.toContain('live-links:toggle-panel')
    expect(appVue).not.toContain('LiveWhiteboardModal')
    expect(appVue).not.toContain('live-whiteboard-modal')
    expect(appVue).not.toContain('live-links:open-whiteboard')

    const locales = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'tr']
    for (const code of locales) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${code}.json`), 'utf8')
      ) as {
        commands?: { view?: Record<string, string> }
        liveLinks?: Record<string, unknown>
      }
      expect(json.commands?.view?.promptRunner).toBeTruthy()
      expect(json.liveLinks).toBeTruthy()
    }

    // Also verify parser skips fenced code interiors for prose links
    const inv = scanEngine2DocumentInventory('```md\n[Fake](./src/a.ts#L1-L2)\n```\n')
    expect(inv.sourceLinks).toHaveLength(0)
  })
})
