import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import bus from '@/bus'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { annotateCodeFenceLines } from '@shared/liveLinks/codeFenceMeta'
import {
  LIVE_LINKS_SERVICE_NAME,
  liveLinksPlugin,
  type LiveLinksService
} from '@shared/liveLinks/liveLinksPlugin'
import {
  queryCsvMetric,
  queryJsonMetricSafe,
  solidifyMetricBindingsForExport
} from '@shared/liveLinks/metricBinding'
import { extractSourceLines } from '@shared/liveLinks/sourceSnippet'
import {
  aggregateTableColumns,
  generateLightweightSvgChart,
  parseCsvSafe
} from '@shared/liveLinks/tableStatsAndSvg'
import { codeExecutionOutputs } from '@shared/plugins/codeRun'
import {
  generateLlmsTxt,
  sliceDocumentChunks
} from '@shared/plugins/liveLinksExt/aiChunksAndLlmsTxt'
import { parseMediaAnchorHref } from '@shared/plugins/liveLinksExt/mediaAnchor'
import { renderPromptTemplate } from '@shared/plugins/liveLinksExt/promptRunner'
import { evaluateSpreadsheetGrid } from '@shared/plugins/liveLinksExt/tableFormula'
import { optimizeMarkdownTokenDiet } from '@shared/preflight/tokenDiet'
import {
  executeHttpLiveBlock,
  formatHttpResponseExampleBlock,
  parseHttpLiveBlock
} from '@shared/whiteboardHttp/httpLiveBlock'
import {
  WhiteboardCommandStack,
  createWhiteboardDocument,
  createWhiteboardLiveLinkAdapter,
  parseWhiteboardFromSvg,
  serializeWhiteboardToSvg
} from '@shared/whiteboardHttp/svgWhiteboard'
import type {
  CodeFenceLineAnnotation,
  ColumnAggregationResult,
  CsvTableData,
  LiveLinkReadTargetResult,
  MetricQueryResult,
  SourceLineExtractResult,
  SvgChartKind
} from '@shared/types/liveLinks'
import type {
  AiSliceChunksResult,
  LlmsTxtDocInput,
  LlmsTxtGenerateOptions,
  LlmsTxtGenerateResult,
  MediaAnchorParseResult,
  PromptRenderResult,
  SpreadsheetEvaluationResult
} from '@shared/types/liveLinksExt'
import type {
  HttpLiveBlockExecuteResult,
  HttpLiveBlockTransport,
  HttpLiveBlockTransportResponse,
  WhiteboardCommand,
  WhiteboardDocument,
  WhiteboardElementKind
} from '@shared/types/whiteboardHttp'
import { Context, type ForkHandle } from '@inkiva/kernel'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'
import { usePreflightStore } from './preflight'
import { useReviewAnnotationsStore } from './reviewAnnotations'
import {
  scanEngine2DocumentInventory,
  type ParsedEngine2DocumentInventory
} from '@/components/liveLinks/liveLinkParsers'

export type TableViewMode = 'table' | SvgChartKind

export interface CustomCliRuleConfig {
  id: string
  language: string
  command: string
  args: string[]
  outputFormat: 'svg' | 'text'
}

export interface CustomCliRunResult {
  ok: boolean
  code?: 'PLUGIN_DISABLED' | 'READONLY_GUARD' | 'ENCRYPTED_BLOCKED' | 'MISSING_RULE'
  output: string
}

export interface PdfSplitSession {
  label: string
  rawHref: string
  normalizedPath: string
  pageNumber: number
  fileUrl: string | null
  error?: string
}

export interface ResolvedSourceSnippetEntry {
  key: string
  loading: boolean
  result: SourceLineExtractResult | null
}

export interface ResolvedMetricPillEntry {
  key: string
  loading: boolean
  result: MetricQueryResult | null
}

export interface ResolvedCsvCardEntry {
  key: string
  loading: boolean
  error: string | null
  table: CsvTableData | null
  formulaEval: SpreadsheetEvaluationResult | null
  aggregations: ColumnAggregationResult[]
}

const copyTextToClipboard = async(text: string): Promise<void> => {
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(text)
    return
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  }
}

const defaultBrowserFetchTransport: HttpLiveBlockTransport = {
  async send(req): Promise<HttpLiveBlockTransportResponse> {
    const start = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), req.timeoutMs)
    try {
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.body.length > 0
      const res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        ...(hasBody ? { body: req.body } : {}),
        signal: controller.signal
      })
      const text = await res.text()
      const headers: Record<string, string> = {}
      res.headers.forEach((value, key) => {
        headers[key] = value
      })
      return {
        status: res.status,
        statusText: res.statusText,
        headers,
        body: text,
        durationMs: Math.max(1, Date.now() - start)
      }
    } finally {
      clearTimeout(timer)
    }
  }
}

const resolveAbsoluteLocalUrl = (sourceFilePath: string | null, relPosixPath: string): string | null => {
  if (!sourceFilePath) return null
  const normalizedSource = sourceFilePath.replace(/\\/g, '/')
  const lastSlash = normalizedSource.lastIndexOf('/')
  if (lastSlash < 0) return null
  const baseDir = normalizedSource.slice(0, lastSlash)
  const joined = `${baseDir}/${relPosixPath}`.replace(/\/+/g, '/')
  const normalizedUri = joined.startsWith('/') ? `file://${joined}` : `file:///${joined}`
  return normalizedUri
}

const INVENTORY_SCAN_DEBOUNCE_MS = 350
const LARGE_DOC_SCAN_THRESHOLD_CHARS = 20_000
const LARGE_DOC_SCAN_DEBOUNCE_MS = 750
const LARGE_DOC_IDLE_TIMEOUT_MS = 1500

const EMPTY_INVENTORY: ParsedEngine2DocumentInventory = {
  csvLinks: [],
  inlineTables: [],
  codeFences: [],
  sourceLinks: [],
  metricLinks: [],
  mediaLinks: [],
  whiteboardLinks: [],
  promptVariables: []
}

const hasPotentialEngine2Syntax = (md: string): boolean =>
  Boolean(
    md &&
    (md.includes('[') ||
      md.includes('```') ||
      md.includes('~~~') ||
      md.includes('|') ||
      md.includes('{{'))
  )

const computeInventoryForMarkdown = (md: string): ParsedEngine2DocumentInventory => {
  if (!hasPotentialEngine2Syntax(md)) {
    return EMPTY_INVENTORY
  }
  return scanEngine2DocumentInventory(md)
}

export const useLiveLinksStore = defineStore('liveLinks', () => {
  const editorStore = useEditorStore()
  const preferencesStore = usePreferencesStore()
  const preflightStore = usePreflightStore()
  const reviewAnnotationsStore = useReviewAnnotationsStore()

  // Drawer & Panel UI state (all closed / zero chrome at rest)
  const livePanelOpen = ref(false)
  const promptRunnerOpen = ref(false)
  const pdfSplitOpen = ref(false)
  const pdfSplitSession = ref<PdfSplitSession | null>(null)
  const whiteboardModalOpen = ref(false)

  // BL-085 / BL-116 table view modes & summary visibility keyed by table/csv id
  const tableViewModes = ref<Record<string, TableViewMode>>({})
  const tableSummaryEnabled = ref<Record<string, boolean>>({})

  // BL-087 / BL-104 / BL-085 cached remote-free local read results
  const sourceSnippets = ref<Record<string, ResolvedSourceSnippetEntry>>({})
  const metricPills = ref<Record<string, ResolvedMetricPillEntry>>({})
  const csvCards = ref<Record<string, ResolvedCsvCardEntry>>({})

  // BL-088 Prompt Runner variables & Token-Diet toggle (BL-111)
  const promptVarValues = ref<Record<string, string>>({})
  const tokenDietEnabled = ref(true)
  const blockOutputRevision = ref(0)

  // BL-105 & BL-118 Plugins disabled by default (strictly explicit user trigger)
  const httpPluginEnabled = ref(false)
  const customCliPluginEnabled = ref(false)
  const customCliRules = ref<CustomCliRuleConfig[]>([])
  const httpBlockResults = ref<Record<string, HttpLiveBlockExecuteResult>>({})
  const httpRunningBlockId = ref<string | null>(null)
  const customCliResults = ref<Record<string, CustomCliRunResult>>({})

  // BL-117 Whiteboard interactive workbench state
  let whiteboardStack = new WhiteboardCommandStack(createWhiteboardDocument())
  const whiteboardDoc = ref<WhiteboardDocument>(whiteboardStack.getSnapshot())
  const whiteboardTool = ref<WhiteboardElementKind>('rect')
  const whiteboardCanUndo = ref(false)
  const whiteboardCanRedo = ref(false)
  const whiteboardTargetPath = ref<string | null>(null)
  const whiteboardStrippedVectors = ref<string[]>([])
  const whiteboardError = ref<string | null>(null)
  const whiteboardLastSavedSvg = ref<string>('')

  // BL-119 AI Chunk Perspective + llms.txt generator state (off at rest)
  const aiChunksVisible = ref(false)
  const aiChunkBudget = ref<512 | 1024 | 2048>(512)
  const lastLlmsTxt = ref<LlmsTxtGenerateResult | null>(null)

  // Lazy @inkiva/kernel registry mounting & debounced inventory schedule
  let kernelCtx: Context | null = null
  let kernelHandle: ForkHandle | null = null
  let disposeCodeOutputListener: (() => void) | null = null
  let inventoryDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let inventoryIdleHandle: number | null = null
  let inventoryScanVersion = 0
  let lastScannedMarkdown: string | null = null

  function clearInventorySchedule(): void {
    if (inventoryDebounceTimer !== null) {
      clearTimeout(inventoryDebounceTimer)
      inventoryDebounceTimer = null
    }
    if (
      inventoryIdleHandle !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelIdleCallback === 'function'
    ) {
      window.cancelIdleCallback(inventoryIdleHandle)
    }
    inventoryIdleHandle = null
  }

  function ensureKernelService(): LiveLinksService | null {
    if (!kernelCtx) {
      kernelCtx = new Context()
    }
    if (!kernelHandle) {
      kernelHandle = kernelCtx.plugin(liveLinksPlugin)
    }
    if (!disposeCodeOutputListener) {
      disposeCodeOutputListener = codeExecutionOutputs.onChange(() => {
        blockOutputRevision.value += 1
      })
    }
    return kernelCtx.get<LiveLinksService>(LIVE_LINKS_SERVICE_NAME) ?? null
  }

  function disposeKernelService(): void {
    clearInventorySchedule()
    inventoryScanVersion += 1
    if (disposeCodeOutputListener) {
      disposeCodeOutputListener()
      disposeCodeOutputListener = null
    }
    if (kernelHandle) {
      kernelHandle.dispose()
      kernelHandle = null
    }
  }

  onScopeDispose(() => {
    disposeKernelService()
  })

  const currentFile = computed(() => editorStore.currentFile)
  const currentDocId = computed(() => String(currentFile.value?.id ?? ''))
  const currentPathname = computed(() =>
    currentFile.value?.pathname ? String(currentFile.value.pathname) : null
  )
  const currentMarkdown = computed(() =>
    typeof currentFile.value?.markdown === 'string' ? currentFile.value.markdown : ''
  )
  const isReadOnly = computed(() => Boolean(currentFile.value?.isReadOnly))
  const isEncrypted = computed(
    () => Boolean(currentFile.value?.isEncrypted) || isEncryptedDocumentContent(currentMarkdown.value)
  )
  const isOfflineMode = computed(() => Boolean(preferencesStore.blockRemoteImages))

  const documentInventoryState = shallowRef<ParsedEngine2DocumentInventory>(EMPTY_INVENTORY)
  const documentInventory = computed<ParsedEngine2DocumentInventory>(() => documentInventoryState.value)

  function resetInventoryToEmpty(): void {
    lastScannedMarkdown = null
    if (documentInventoryState.value !== EMPTY_INVENTORY) {
      documentInventoryState.value = EMPTY_INVENTORY
    }
  }

  function refreshDocumentInventory(): ParsedEngine2DocumentInventory {
    clearInventorySchedule()
    inventoryScanVersion += 1
    const md = currentMarkdown.value
    if (md === lastScannedMarkdown) {
      return documentInventoryState.value
    }
    const next = computeInventoryForMarkdown(md)
    lastScannedMarkdown = md
    documentInventoryState.value = next
    return next
  }

  function scheduleDocumentInventoryScan(md: string): void {
    clearInventorySchedule()
    const scheduledVersion = ++inventoryScanVersion
    const isLargeDoc = md.length >= LARGE_DOC_SCAN_THRESHOLD_CHARS
    const delayMs = isLargeDoc ? LARGE_DOC_SCAN_DEBOUNCE_MS : INVENTORY_SCAN_DEBOUNCE_MS

    inventoryDebounceTimer = setTimeout(() => {
      inventoryDebounceTimer = null
      const runScan = (): void => {
        inventoryIdleHandle = null
        if (scheduledVersion !== inventoryScanVersion) return
        const latestMd = currentMarkdown.value
        if (latestMd === lastScannedMarkdown) return
        const next = computeInventoryForMarkdown(latestMd)
        lastScannedMarkdown = latestMd
        documentInventoryState.value = next
      }

      if (
        isLargeDoc &&
        typeof window !== 'undefined' &&
        typeof window.requestIdleCallback === 'function'
      ) {
        inventoryIdleHandle = window.requestIdleCallback(runScan, {
          timeout: LARGE_DOC_IDLE_TIMEOUT_MS
        })
        return
      }
      runScan()
    }, delayMs)
  }

  watch(
    [currentDocId, currentMarkdown],
    ([nextDocId, nextMd], prev) => {
      const prevDocId = prev?.[0]
      const docChanged = prev !== undefined && nextDocId !== prevDocId
      if (!hasPotentialEngine2Syntax(nextMd)) {
        clearInventorySchedule()
        inventoryScanVersion += 1
        lastScannedMarkdown = nextMd
        if (documentInventoryState.value !== EMPTY_INVENTORY) {
          documentInventoryState.value = EMPTY_INVENTORY
        }
        return
      }
      if ((livePanelOpen.value || promptRunnerOpen.value) && (docChanged || prev === undefined)) {
        refreshDocumentInventory()
        return
      }
      if (docChanged) {
        resetInventoryToEmpty()
      }
      scheduleDocumentInventoryScan(nextMd)
    },
    { immediate: true }
  )

  watch(
    [livePanelOpen, promptRunnerOpen],
    ([panelOpen, runnerOpen]) => {
      if (panelOpen || runnerOpen) {
        refreshDocumentInventory()
      }
    },
    { flush: 'sync' }
  )

  const promptVariables = computed(() => documentInventory.value.promptVariables)
  const hasPromptVariables = computed(() => promptVariables.value.length > 0)

  const hasFormulaInlineTable = (tbl: { rows: string[][] }): boolean =>
    tbl.rows.some((row) => row.some((cell) => cell.trim().startsWith('=')))

  const hasInteractiveOrEnhancedFence = (fence: {
    language: string
    meta: {
      highlightedLines: number[]
      diffMode: boolean
      title?: string
      showLineNumbers: boolean
    }
  }): boolean => {
    if (
      fence.meta.highlightedLines.length > 0 ||
      fence.meta.diffMode ||
      Boolean(fence.meta.title) ||
      fence.meta.showLineNumbers ||
      fence.language === 'http'
    ) {
      return true
    }
    return customCliRules.value.some(
      (rule) => rule.language.trim().toLowerCase() === fence.language
    )
  }

  const hasEngine2Targets = computed(() => {
    const inv = documentInventory.value
    return (
      inv.csvLinks.length > 0 ||
      inv.inlineTables.some(hasFormulaInlineTable) ||
      inv.codeFences.some(hasInteractiveOrEnhancedFence) ||
      inv.sourceLinks.length > 0 ||
      inv.metricLinks.length > 0 ||
      inv.mediaLinks.length > 0 ||
      inv.whiteboardLinks.length > 0 ||
      inv.promptVariables.length > 0
    )
  })

  const availableBlockOutputs = computed<Record<string, string>>(() => {
    // Depend on revision counter so prompt previews react cleanly when BL-072 blocks finish
    void blockOutputRevision.value
    const tabId = currentDocId.value
    const out: Record<string, string> = {}
    if (!tabId) return out
    for (const rec of codeExecutionOutputs.listRecordsForTab(tabId)) {
      if (rec.stdout.trim()) {
        out[rec.blockId] = rec.stdout.trim()
      }
    }
    return out
  })

  const promptRenderResult = computed<PromptRenderResult>(() => {
    if (!promptRunnerOpen.value && !hasPromptVariables.value) {
      return {
        renderedText: '',
        substitutedCount: 0,
        unresolvedVariables: [],
        estimatedTokens: 0
      }
    }
    return renderPromptTemplate(
      currentMarkdown.value,
      promptVarValues.value,
      availableBlockOutputs.value
    )
  })

  const promptTokenDietResult = computed(() => {
    const baseText = promptRenderResult.value.renderedText
    if (!baseText || !tokenDietEnabled.value) return null
    return optimizeMarkdownTokenDiet(baseText)
  })

  const effectivePromptText = computed(() =>
    tokenDietEnabled.value && promptTokenDietResult.value
      ? promptTokenDietResult.value.optimizedMarkdown
      : promptRenderResult.value.renderedText
  )

  const aiChunksResult = computed<AiSliceChunksResult | null>(() => {
    if (!aiChunksVisible.value) return null
    return sliceDocumentChunks(currentMarkdown.value, {
      maxTokensPerChunk: aiChunkBudget.value,
      warnTokenLimit: Math.round(aiChunkBudget.value * 0.88)
    })
  })

  // §10.1 Single-slot Right Drawer Mutual Exclusion:
  // Opening PreflightDrawer or ReviewAnnotationPanel automatically closes PromptRunnerDrawer.
  watch(
    () => [preflightStore.drawerOpen, reviewAnnotationsStore.panelOpen] as const,
    ([preflightOpen, reviewOpen]) => {
      if (preflightOpen || reviewOpen) {
        promptRunnerOpen.value = false
      }
    },
    { flush: 'sync' }
  )

  function openPromptRunner(): void {
    preflightStore.closeDrawer()
    reviewAnnotationsStore.closePanel()
    pdfSplitOpen.value = false
    refreshDocumentInventory()
    promptRunnerOpen.value = true
  }

  function closePromptRunner(): void {
    promptRunnerOpen.value = false
  }

  function togglePromptRunner(): void {
    if (promptRunnerOpen.value) {
      closePromptRunner()
    } else {
      openPromptRunner()
    }
  }

  function openLivePanel(): void {
    ensureKernelService()
    refreshDocumentInventory()
    livePanelOpen.value = true
  }

  function closeLivePanel(): void {
    livePanelOpen.value = false
  }

  function toggleLivePanel(): void {
    if (livePanelOpen.value) {
      closeLivePanel()
    } else {
      openLivePanel()
    }
  }

  function setPromptVar(name: string, value: string): void {
    promptVarValues.value = {
      ...promptVarValues.value,
      [name]: value
    }
  }

  function setTokenDietEnabled(val: boolean): void {
    tokenDietEnabled.value = Boolean(val)
  }

  async function copyRenderedPrompt(): Promise<void> {
    await copyTextToClipboard(effectivePromptText.value)
  }

  async function sendPromptToTerminal(): Promise<void> {
    const payload = effectivePromptText.value
    if (!payload) return
    await copyTextToClipboard(payload)
    bus.emit('mt::editor-edit-action', 'copyAsPlainText')
  }

  // BL-086 PDF #page=N & Media Split Pane
  function openMediaLink(rawHref: string, label = ''): MediaAnchorParseResult {
    const parsed = parseMediaAnchorHref(rawHref, label)
    if (!parsed.ok) {
      pdfSplitSession.value = {
        label: label || rawHref,
        rawHref,
        normalizedPath: '',
        pageNumber: 1,
        fileUrl: null,
        error: parsed.reason
      }
      promptRunnerOpen.value = false
      preflightStore.closeDrawer()
      reviewAnnotationsStore.closePanel()
      pdfSplitOpen.value = true
      return parsed
    }

    if (parsed.resourceType === 'pdf') {
      const pageNumber = parsed.pageNumber ?? 1
      const baseUrl = resolveAbsoluteLocalUrl(currentPathname.value, parsed.normalizedPath)
      pdfSplitSession.value = {
        label: parsed.label || parsed.normalizedPath,
        rawHref,
        normalizedPath: parsed.normalizedPath,
        pageNumber,
        fileUrl: baseUrl ? `${baseUrl}#page=${pageNumber}` : null
      }
      promptRunnerOpen.value = false
      preflightStore.closeDrawer()
      reviewAnnotationsStore.closePanel()
      pdfSplitOpen.value = true
    }
    return parsed
  }

  function setPdfPage(pageNumber: number): void {
    if (!pdfSplitSession.value) return
    const nextPage = Math.max(1, Math.trunc(pageNumber))
    const baseUrl = resolveAbsoluteLocalUrl(
      currentPathname.value,
      pdfSplitSession.value.normalizedPath
    )
    pdfSplitSession.value = {
      ...pdfSplitSession.value,
      pageNumber: nextPage,
      fileUrl: baseUrl ? `${baseUrl}#page=${nextPage}` : null
    }
  }

  function closePdfSplit(): void {
    pdfSplitOpen.value = false
  }

  async function copyPdfCitation(): Promise<string> {
    if (!pdfSplitSession.value) return ''
    const refText = `./${pdfSplitSession.value.normalizedPath}#page=${pdfSplitSession.value.pageNumber}`
    await copyTextToClipboard(refText)
    return refText
  }

  // Safe local read helper using Engine 2 preload bridge
  async function readRelativeTarget(relativePath: string): Promise<LiveLinkReadTargetResult> {
    if (isEncrypted.value) {
      return {
        ok: false,
        code: 'ENCRYPTED_BLOCKED',
        error: 'Encrypted documents cannot load external live-link targets.'
      }
    }
    const sourcePath = currentPathname.value
    if (!sourcePath) {
      return {
        ok: false,
        code: 'INVALID_PATH',
        error: 'Save or open a workspace file before loading relative live links.'
      }
    }
    if (!window.liveLinks?.readTarget) {
      return {
        ok: false,
        code: 'READ_ERROR',
        error: 'Live-links IPC bridge is unavailable.'
      }
    }
    return await window.liveLinks.readTarget({
      sourceFilePath: sourcePath,
      relativePath
    })
  }

  // BL-085 & BL-116 Table view helpers
  function setTableViewMode(tableId: string, mode: TableViewMode): void {
    tableViewModes.value = { ...tableViewModes.value, [tableId]: mode }
  }

  function getTableViewMode(tableId: string): TableViewMode {
    return tableViewModes.value[tableId] ?? 'table'
  }

  function toggleTableSummary(tableId: string): void {
    tableSummaryEnabled.value = {
      ...tableSummaryEnabled.value,
      [tableId]: !(tableSummaryEnabled.value[tableId] ?? true)
    }
  }

  function evaluateInlineTable(
    headers: readonly string[],
    rawRows: readonly (readonly string[])[]
  ): {
    formulaEval: SpreadsheetEvaluationResult
    displayRows: string[][]
    aggregations: ColumnAggregationResult[]
  } {
    const formulaEval = evaluateSpreadsheetGrid(rawRows)
    const displayRows = formulaEval.rows.map((row) =>
      row.map((cell) => (cell.ok ? cell.formatted : `#ERR:${cell.code}`))
    )
    const aggregations = aggregateTableColumns(headers, displayRows)
    return { formulaEval, displayRows, aggregations }
  }

  function buildTableSvgChart(
    headers: readonly string[],
    rows: readonly (readonly string[])[],
    kind: SvgChartKind,
    title?: string
  ): string {
    ensureKernelService()
    const aggs = aggregateTableColumns(headers, rows)
    const numericCol = aggs.find((c) => c.numericCount > 0)?.colIndex ?? (headers.length > 1 ? 1 : 0)
    const labelCol = 0
    const labels = rows.map((r, idx) => String(r[labelCol] ?? `#${idx + 1}`))
    const values = rows.map((r) => {
      const raw = String(r[numericCol] ?? '0').trim().replace(/,/g, '')
      const num = Number(raw)
      return Number.isFinite(num) ? num : 0
    })
    return generateLightweightSvgChart({
      kind,
      title,
      labels,
      values
    })
  }

  async function loadCsvCard(key: string, relativePath: string): Promise<ResolvedCsvCardEntry> {
    csvCards.value = {
      ...csvCards.value,
      [key]: { key, loading: true, error: null, table: null, formulaEval: null, aggregations: [] }
    }
    const res = await readRelativeTarget(relativePath)
    if (!res.ok) {
      const failed: ResolvedCsvCardEntry = {
        key,
        loading: false,
        error: res.error,
        table: null,
        formulaEval: null,
        aggregations: []
      }
      csvCards.value = { ...csvCards.value, [key]: failed }
      return failed
    }
    const parsed = parseCsvSafe(res.content)
    const evaluated = evaluateInlineTable(parsed.headers, parsed.rows)
    const entry: ResolvedCsvCardEntry = {
      key,
      loading: false,
      error: null,
      table: {
        ...parsed,
        rows: evaluated.displayRows
      },
      formulaEval: evaluated.formulaEval,
      aggregations: evaluated.aggregations
    }
    csvCards.value = { ...csvCards.value, [key]: entry }
    return entry
  }

  // BL-087 Source line dynamic snippet card
  async function loadSourceSnippet(
    key: string,
    relativePath: string,
    startLine: number,
    endLine: number
  ): Promise<ResolvedSourceSnippetEntry> {
    sourceSnippets.value = {
      ...sourceSnippets.value,
      [key]: { key, loading: true, result: null }
    }
    const readRes = await readRelativeTarget(relativePath)
    if (!readRes.ok) {
      const entry: ResolvedSourceSnippetEntry = {
        key,
        loading: false,
        result: {
          ok: false,
          degraded: true,
          code: readRes.code === 'PATH_ESCAPED' || readRes.code === 'SYMLINK_BLOCKED'
            ? 'PATH_ESCAPED'
            : readRes.code === 'ENCRYPTED_BLOCKED'
              ? 'ENCRYPTED_BLOCKED'
              : readRes.code === 'FILE_TOO_LARGE'
                ? 'FILE_TOO_LARGE'
                : 'FILE_MISSING',
          reason: readRes.error
        }
      }
      sourceSnippets.value = { ...sourceSnippets.value, [key]: entry }
      return entry
    }
    const extracted = extractSourceLines(readRes.content, { relativePath, startLine, endLine })
    const entry: ResolvedSourceSnippetEntry = { key, loading: false, result: extracted }
    sourceSnippets.value = { ...sourceSnippets.value, [key]: entry }
    return entry
  }

  function openSourceSnippetTarget(relativePath: string, line: number): void {
    const src = currentPathname.value
    if (!src) return
    const normalized = src.replace(/\\/g, '/')
    const dir = normalized.slice(0, normalized.lastIndexOf('/'))
    const targetPath = `${dir}/${relativePath}`.replace(/\/+/g, '/')
    bus.emit('navigate-document-line', {
      pathname: targetPath,
      documentId: '',
      line: Math.max(1, line)
    })
  }

  // BL-089 Code fence annotation helper
  function annotateCodeBlock(code: string, infoString: string): CodeFenceLineAnnotation[] {
    const inv = scanEngine2DocumentInventory(`\`\`\`${infoString}\n${code}\n\`\`\``)
    const meta = inv.codeFences[0]?.meta
    const lines = code.replace(/\r\n?/g, '\n').split('\n')
    if (!meta) return []
    return annotateCodeFenceLines(lines, meta)
  }

  // BL-104 Metric bindings
  async function loadMetricPill(
    key: string,
    kind: 'json' | 'csv',
    relativePath: string,
    pointer: string
  ): Promise<ResolvedMetricPillEntry> {
    metricPills.value = {
      ...metricPills.value,
      [key]: { key, loading: true, result: null }
    }
    const readRes = await readRelativeTarget(relativePath)
    if (!readRes.ok) {
      const failed: ResolvedMetricPillEntry = {
        key,
        loading: false,
        result: {
          ok: false,
          degraded: true,
          code: 'NOT_FOUND',
          reason: readRes.error
        }
      }
      metricPills.value = { ...metricPills.value, [key]: failed }
      return failed
    }
    const result =
      kind === 'csv'
        ? queryCsvMetric(readRes.content, pointer)
        : queryJsonMetricSafe(readRes.content, pointer)
    const entry: ResolvedMetricPillEntry = { key, loading: false, result }
    metricPills.value = { ...metricPills.value, [key]: entry }
    return entry
  }

  function solidifyCurrentMetrics(): string {
    return solidifyMetricBindingsForExport(currentMarkdown.value, (refItem) => {
      const key = `${refItem.kind}:${refItem.relativePath}#${refItem.pointer}`
      const hit = metricPills.value[key]?.result
      return hit?.ok ? hit.formattedValue : null
    })
  }

  // BL-105 Custom CLI Live Block config (disabled by default, explicit click only)
  function setCustomCliPluginEnabled(val: boolean): void {
    customCliPluginEnabled.value = Boolean(val)
  }

  function upsertCustomCliRule(rule: CustomCliRuleConfig): void {
    const cleanLang = rule.language.trim().toLowerCase()
    if (!cleanLang || !rule.command.trim()) return
    const nextRule: CustomCliRuleConfig = {
      id: rule.id || `cli-${cleanLang}`,
      language: cleanLang,
      command: rule.command.trim(),
      args: Array.isArray(rule.args) ? rule.args.map((a) => String(a)) : [],
      outputFormat: rule.outputFormat === 'svg' ? 'svg' : 'text'
    }
    const existing = customCliRules.value.filter((r) => r.id !== nextRule.id && r.language !== cleanLang)
    customCliRules.value = [...existing, nextRule]
  }

  function removeCustomCliRule(ruleId: string): void {
    customCliRules.value = customCliRules.value.filter((r) => r.id !== ruleId)
  }

  function runCustomCliBlock(blockId: string, language: string, _code: string): CustomCliRunResult {
    if (!customCliPluginEnabled.value) {
      const res: CustomCliRunResult = {
        ok: false,
        code: 'PLUGIN_DISABLED',
        output: 'Custom CLI live block plugin is disabled by default.'
      }
      customCliResults.value = { ...customCliResults.value, [blockId]: res }
      return res
    }
    if (isEncrypted.value) {
      const res: CustomCliRunResult = {
        ok: false,
        code: 'ENCRYPTED_BLOCKED',
        output: 'Encrypted documents cannot invoke external custom CLI live blocks.'
      }
      customCliResults.value = { ...customCliResults.value, [blockId]: res }
      return res
    }
    if (isReadOnly.value) {
      const res: CustomCliRunResult = {
        ok: false,
        code: 'READONLY_GUARD',
        output: 'Document is read-only; custom CLI execution disabled.'
      }
      customCliResults.value = { ...customCliResults.value, [blockId]: res }
      return res
    }
    const rule = customCliRules.value.find((r) => r.language === language.toLowerCase())
    if (!rule) {
      const res: CustomCliRunResult = {
        ok: false,
        code: 'MISSING_RULE',
        output: `No CLI rule configured for language "${language}".`
      }
      customCliResults.value = { ...customCliResults.value, [blockId]: res }
      return res
    }
    const res: CustomCliRunResult = {
      ok: true,
      output: `${rule.command} ${rule.args.join(' ')}`.trim()
    }
    customCliResults.value = { ...customCliResults.value, [blockId]: res }
    return res
  }

  // BL-117 Native SVG Whiteboard Workbench
  function syncWhiteboardRefs(strippedVectors: string[] = []): void {
    whiteboardDoc.value = whiteboardStack.getSnapshot()
    whiteboardCanUndo.value = whiteboardStack.canUndo()
    whiteboardCanRedo.value = whiteboardStack.canRedo()
    whiteboardStrippedVectors.value = strippedVectors
  }

  function openWhiteboard(options?: { svgSource?: string; targetPath?: string | null }): void {
    whiteboardError.value = null
    whiteboardTargetPath.value = options?.targetPath ?? null
    if (options?.svgSource) {
      const parsed = parseWhiteboardFromSvg(options.svgSource)
      if (!parsed.ok) {
        whiteboardStack = new WhiteboardCommandStack(createWhiteboardDocument())
        whiteboardError.value = parsed.error
        syncWhiteboardRefs(parsed.strippedVectors)
      } else {
        whiteboardStack = new WhiteboardCommandStack(parsed.document)
        syncWhiteboardRefs(parsed.strippedVectors)
      }
    } else {
      whiteboardStack = new WhiteboardCommandStack(createWhiteboardDocument())
      syncWhiteboardRefs([])
    }
    whiteboardModalOpen.value = true
  }

  function closeWhiteboard(): void {
    whiteboardModalOpen.value = false
  }

  function setWhiteboardTool(tool: WhiteboardElementKind): void {
    whiteboardTool.value = tool
  }

  function executeWhiteboardCommand(command: WhiteboardCommand): boolean {
    if (isReadOnly.value || isEncrypted.value) {
      whiteboardError.value = isEncrypted.value
        ? 'Encrypted documents cannot edit whiteboard drawings.'
        : 'Read-only documents cannot modify whiteboard drawings.'
      return false
    }
    whiteboardError.value = null
    whiteboardStack.execute(command)
    syncWhiteboardRefs(whiteboardStrippedVectors.value)
    return true
  }

  function undoWhiteboard(): boolean {
    if (isReadOnly.value || isEncrypted.value) return false
    const changed = whiteboardStack.undo()
    syncWhiteboardRefs(whiteboardStrippedVectors.value)
    return changed
  }

  function redoWhiteboard(): boolean {
    if (isReadOnly.value || isEncrypted.value) return false
    const changed = whiteboardStack.redo()
    syncWhiteboardRefs(whiteboardStrippedVectors.value)
    return changed
  }

  function toggleWhiteboardSnap(): void {
    const snap = whiteboardStack.getSnapshot()
    whiteboardStack = new WhiteboardCommandStack(
      createWhiteboardDocument({
        ...snap,
        snapToGrid: !snap.snapToGrid
      })
    )
    syncWhiteboardRefs(whiteboardStrippedVectors.value)
  }

  function exportWhiteboardSvg(): { ok: true; svg: string } | { ok: false; error: string } {
    if (isEncrypted.value) {
      return { ok: false, error: 'Encrypted documents cannot export whiteboard SVG.' }
    }
    const svg = serializeWhiteboardToSvg(whiteboardStack.getSnapshot())
    whiteboardLastSavedSvg.value = svg
    return { ok: true, svg }
  }

  function inspectSvgWhiteboardSource(svgSource: string) {
    return createWhiteboardLiveLinkAdapter().inspectSvgSource(svgSource)
  }

  // BL-118 Interactive HTTP Live Request Block (off by default, BL-057 offline & BL-075 encrypted guarded)
  function setHttpPluginEnabled(val: boolean): void {
    httpPluginEnabled.value = Boolean(val)
  }

  async function executeHttpBlock(
    blockId: string,
    source: string,
    options?: {
      env?: Record<string, string>
      allowLocalhost?: boolean
      allowedHosts?: readonly string[]
      transport?: HttpLiveBlockTransport
    }
  ): Promise<HttpLiveBlockExecuteResult> {
    httpRunningBlockId.value = blockId
    try {
      const result = await executeHttpLiveBlock({
        source,
        env: options?.env ?? {},
        offlineMode: isOfflineMode.value,
        isEncryptedDocument: isEncrypted.value,
        documentContent: currentMarkdown.value,
        pluginEnabled: httpPluginEnabled.value,
        userExplicitTrigger: true,
        allowLocalhost: options?.allowLocalhost,
        allowedHosts: options?.allowedHosts,
        transport: options?.transport ?? defaultBrowserFetchTransport
      })
      httpBlockResults.value = {
        ...httpBlockResults.value,
        [blockId]: result
      }
      return result
    } finally {
      if (httpRunningBlockId.value === blockId) {
        httpRunningBlockId.value = null
      }
    }
  }

  function insertHttpResponseExample(
    documentId: string,
    currentMd: string,
    afterLine: number,
    response: HttpLiveBlockTransportResponse
  ): { ok: true; nextMarkdown: string } | { ok: false; code: 'READONLY_GUARD' | 'ENCRYPTED_BLOCKED'; error: string } {
    if (isEncrypted.value) {
      return {
        ok: false,
        code: 'ENCRYPTED_BLOCKED',
        error: 'Encrypted documents cannot insert HTTP response blocks.'
      }
    }
    if (isReadOnly.value) {
      return {
        ok: false,
        code: 'READONLY_GUARD',
        error: 'Read-only documents cannot insert HTTP response examples.'
      }
    }
    const blockText = formatHttpResponseExampleBlock(response)
    const lines = currentMd.replace(/\r\n?/g, '\n').split('\n')
    const insertIdx = Math.max(0, Math.min(lines.length, afterLine))
    lines.splice(insertIdx, 0, '', blockText)
    const nextMarkdown = lines.join('\n')
    if (documentId) {
      bus.emit('preflight-apply-markdown', { documentId, markdown: nextMarkdown })
    }
    return { ok: true, nextMarkdown }
  }

  // BL-119 AI Chunk Perspective + llms.txt generator
  function setAiChunksVisible(val: boolean): void {
    aiChunksVisible.value = Boolean(val)
  }

  function setAiChunkBudget(budget: 512 | 1024 | 2048): void {
    aiChunkBudget.value = budget
  }

  function buildLlmsTxt(
    projectTitle: string,
    projectSummary: string,
    docs: readonly LlmsTxtDocInput[],
    options?: LlmsTxtGenerateOptions
  ): LlmsTxtGenerateResult {
    const res = generateLlmsTxt(projectTitle, projectSummary, docs, options)
    lastLlmsTxt.value = res
    return res
  }

  return {
    livePanelOpen,
    promptRunnerOpen,
    pdfSplitOpen,
    pdfSplitSession,
    whiteboardModalOpen,
    tableViewModes,
    tableSummaryEnabled,
    sourceSnippets,
    metricPills,
    csvCards,
    promptVarValues,
    tokenDietEnabled,
    httpPluginEnabled,
    customCliPluginEnabled,
    customCliRules,
    httpBlockResults,
    httpRunningBlockId,
    customCliResults,
    whiteboardDoc,
    whiteboardTool,
    whiteboardCanUndo,
    whiteboardCanRedo,
    whiteboardTargetPath,
    whiteboardStrippedVectors,
    whiteboardError,
    whiteboardLastSavedSvg,
    aiChunksVisible,
    aiChunkBudget,
    lastLlmsTxt,
    currentDocId,
    currentPathname,
    currentMarkdown,
    isReadOnly,
    isEncrypted,
    isOfflineMode,
    documentInventory,
    promptVariables,
    hasPromptVariables,
    hasEngine2Targets,
    availableBlockOutputs,
    promptRenderResult,
    promptTokenDietResult,
    effectivePromptText,
    aiChunksResult,
    ensureKernelService,
    disposeKernelService,
    refreshDocumentInventory,
    openPromptRunner,
    closePromptRunner,
    togglePromptRunner,
    openLivePanel,
    closeLivePanel,
    toggleLivePanel,
    setPromptVar,
    setTokenDietEnabled,
    copyRenderedPrompt,
    sendPromptToTerminal,
    openMediaLink,
    setPdfPage,
    closePdfSplit,
    copyPdfCitation,
    readRelativeTarget,
    setTableViewMode,
    getTableViewMode,
    toggleTableSummary,
    evaluateInlineTable,
    buildTableSvgChart,
    loadCsvCard,
    loadSourceSnippet,
    openSourceSnippetTarget,
    annotateCodeBlock,
    loadMetricPill,
    solidifyCurrentMetrics,
    setCustomCliPluginEnabled,
    upsertCustomCliRule,
    removeCustomCliRule,
    runCustomCliBlock,
    openWhiteboard,
    closeWhiteboard,
    setWhiteboardTool,
    executeWhiteboardCommand,
    undoWhiteboard,
    redoWhiteboard,
    toggleWhiteboardSnap,
    exportWhiteboardSvg,
    inspectSvgWhiteboardSource,
    setHttpPluginEnabled,
    executeHttpBlock,
    insertHttpResponseExample,
    parseHttpLiveBlock,
    setAiChunksVisible,
    setAiChunkBudget,
    buildLlmsTxt
  }
})
