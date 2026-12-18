import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import bus from '@/bus'
import { outlineHeatmapSignal } from './outlineStudioSignals'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import {
  countSectionWords,
  mutateChapterOutline,
  parseOutlineChapters
} from '@shared/outlineStudio/chapterTree'
import {
  analyzeOutlineDiagnostics,
  exportOutlineSummary
} from '@shared/outlineStudio/diagnosticsAndExport'
import { build12WeekHeatmapMatrix } from '@shared/outlineStudio/heatmapAndGoals'
import {
  buildBilingualSyncMap,
  mapLeftLineToRight
} from '@shared/outlineExt/bilingualSync'
import { parseDocSiteCompatPreview } from '@shared/outlineExt/docSiteCompat'
import {
  FocusCockpitStateMachine,
  validateAmbientNoiseSettings
} from '@shared/outlineExt/focusCockpit'
import {
  OUTLINE_EXT_SERVICE_NAME,
  type OutlineExtService,
  createOutlineExtPlugin
} from '@shared/plugins/outlineExt'
import {
  OUTLINE_STUDIO_SERVICE_NAME,
  type OutlineStudioService,
  createOutlineStudioPlugin
} from '@shared/plugins/outlineStudio'
import {
  OUTLINE_TTS_DEFAULT_RATE_WPM,
  OUTLINE_TTS_MAX_RATE_WPM,
  OUTLINE_TTS_MIN_RATE_WPM,
  type CompileManuscriptResult,
  type Heatmap12WeekMatrix,
  type ManuscriptChapterInput,
  type OutlineChapterNode,
  type OutlineDiagnostic,
  type OutlineMutationResult,
  type OutlineParseResult,
  type OutlineReorderRequest,
  type OutlineTtsCapabilityResult,
  type OutlineTtsSpeakResult
} from '@shared/types/outlineStudio'
import type {
  AmbientNoisePreset,
  BilingualSyncMap,
  DocSiteCompatResult,
  FocusMode,
  FocusSessionSnapshot
} from '@shared/types/outlineExt'
import type { MarkdownBacklink } from '@shared/types/documentIntelligence'
import { Context, type ForkHandle } from '@inkiva/kernel'
import { useDocumentIntelligenceStore } from './documentIntelligence'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'
import { usePreflightStore } from './preflight'
import { useReviewAnnotationsStore } from './reviewAnnotations'

export type AudienceViewMode = 'all' | 'internal' | 'external'
export type DeliveryHubTab = 'article' | 'book' | 'slides'

export interface AudienceSectionMatch {
  audience: string
  startLine: number
  endLine: number
  body: string
}

const escapeXml = (val: string): string =>
  val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const copyTextToClipboard = async(text: string): Promise<void> => {
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(text)
    return
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  }
}

const AUDIENCE_OPEN_RE = /^<!--\s*audience:\s*([a-zA-Z0-9_-]+)\s*-->$/i
const AUDIENCE_CLOSE_RE = /^<!--\s*\/audience\s*-->$/i

export function extractAudienceSections(markdown: string): AudienceSectionMatch[] {
  if (!markdown || !markdown.includes('audience:')) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const matches: AudienceSectionMatch[] = []
  let active: { audience: string; startLine: number; bodyLines: string[] } | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim()
    if (!active) {
      const open = AUDIENCE_OPEN_RE.exec(trimmed)
      if (open?.[1]) {
        active = { audience: open[1].toLowerCase(), startLine: i + 1, bodyLines: [] }
      }
      continue
    }
    if (AUDIENCE_CLOSE_RE.test(trimmed)) {
      matches.push({
        audience: active.audience,
        startLine: active.startLine,
        endLine: i + 1,
        body: active.bodyLines.join('\n').trim()
      })
      active = null
      continue
    }
    active.bodyLines.push(lines[i] ?? '')
  }

  return matches
}

export function buildCitationGraphSvg(
  currentTitle: string,
  backlinks: readonly MarkdownBacklink[],
  width = 296,
  height = 170
): string {
  const safeTitle = escapeXml((currentTitle || 'Current').slice(0, 22))
  const items = backlinks.slice(0, 6)
  const cx = Math.round(width / 2)
  const cy = Math.round(height / 2)
  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeTitle}">`
  ]

  items.forEach((link, idx) => {
    const angle = (Math.PI * 2 * idx) / Math.max(1, items.length) - Math.PI / 2
    const rx = Math.round(cx + Math.cos(angle) * 96)
    const ry = Math.round(cy + Math.sin(angle) * 56)
    const label = escapeXml((link.label || link.sourcePath || 'Doc').slice(0, 14))
    lines.push(
      `<line x1="${cx}" y1="${cy}" x2="${rx}" y2="${ry}" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.2" />`
    )
    lines.push(
      `<rect x="${rx - 36}" y="${ry - 11}" width="72" height="22" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="1" />`
    )
    lines.push(
      `<text x="${rx}" y="${ry + 3}" text-anchor="middle" font-size="9.5" fill="currentColor">${label}</text>`
    )
  })

  lines.push(
    `<rect x="${cx - 44}" y="${cy - 13}" width="88" height="26" rx="13" fill="none" stroke="currentColor" stroke-width="1.5" />`
  )
  lines.push(
    `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">${safeTitle}</text>`
  )
  lines.push('</svg>')
  return lines.join('')
}

export const useOutlineStudioStore = defineStore('outlineStudio', () => {
  const editorStore = useEditorStore()
  const preferencesStore = usePreferencesStore()
  const docIntelStore = useDocumentIntelligenceStore()
  const preflightStore = usePreflightStore()
  const reviewAnnotationsStore = useReviewAnnotationsStore()

  // UI chrome state (all 0px / closed at rest)
  const heatmapEnabled = ref(false)
  outlineHeatmapSignal.value = false
  const corkboardOpen = ref(false)
  const multiReadOpen = ref(false)
  const intelligenceDrawerOpen = ref(false)
  const deliveryModalOpen = ref(false)

  // BL-094 / BL-096 Focus sub-doc & hovered backlink preview
  const focusedChapterId = ref<string | null>(null)
  const hoveredBacklinkPath = ref<string | null>(null)
  const lastCompiledManuscript = ref<CompileManuscriptResult | null>(null)
  const lastReorderStatus = ref<string | null>(null)

  // BL-108 Conditional audience view
  const audienceMode = ref<AudienceViewMode>('all')

  // BL-109 + BL-098 Delivery Hub state
  const deliveryTab = ref<DeliveryHubTab>('article')
  const printFontFamily = ref<'Georgia, serif' | 'system-ui, sans-serif'>('Georgia, serif')
  const printMarginPx = ref<14 | 22 | 30>(22)
  const printFontSizePt = ref<number>(11)
  const printShowCover = ref(true)
  const interactiveSiteOutline = ref(true)
  const interactiveSiteSearch = ref(true)
  const interactiveSiteThemeToggle = ref(true)

  // BL-124 Bilingual sync target tab id
  const bilingualTargetTabId = ref<string>('')
  const previousBilingualHashes = ref<Record<number, string>>({})

  // BL-125 Offline native TTS
  const ttsRateWpm = ref<number>(OUTLINE_TTS_DEFAULT_RATE_WPM)
  const ttsSpeaking = ref(false)
  const ttsCapability = ref<OutlineTtsCapabilityResult | null>(null)
  const ttsLastResult = ref<OutlineTtsSpeakResult | null>(null)

  // BL-126 Focus Cockpit & 12-week heatmap (lazy-initialized to keep store setup light)
  let cockpitMachine: FocusCockpitStateMachine | null = null
  const getCockpitMachine = (): FocusCockpitStateMachine => {
    if (!cockpitMachine) {
      cockpitMachine = new FocusCockpitStateMachine({ mode: 'pomodoro', initialWords: 0 })
    }
    return cockpitMachine
  }
  const focusMode = ref<FocusMode>('pomodoro')
  const ambientPreset = ref<AmbientNoisePreset>('none')
  const ambientVolume = ref(0.5)
  const focusSnapshot = shallowRef<FocusSessionSnapshot>({
    mode: 'pomodoro',
    state: 'idle',
    startedAtMs: null,
    lastTickMs: null,
    elapsedMs: 0,
    targetDurationMs: 25 * 60_000,
    initialWords: 0,
    currentWords: 0,
    netWords: 0,
    targetNetWords: null,
    goalProgress: null,
    ambientNoise: { preset: 'none', volume: 0.5 },
    typewriterCentered: true,
    spotlightParagraph: true
  })
  const heatmapMatrix = shallowRef<Heatmap12WeekMatrix | null>(null)
  const resolvedHeatmapMatrix = computed<Heatmap12WeekMatrix>(() => {
    if (!heatmapMatrix.value) {
      heatmapMatrix.value = build12WeekHeatmapMatrix({})
    }
    return heatmapMatrix.value
  })

  // Lazy @inkiva/kernel services
  let kernelCtx: Context | null = null
  let studioHandle: ForkHandle | null = null
  let extHandle: ForkHandle | null = null

  function ensureKernelServices(): {
    studio: OutlineStudioService | null
    ext: OutlineExtService | null
  } {
    if (!kernelCtx) {
      kernelCtx = new Context()
    }
    if (!studioHandle) {
      studioHandle = kernelCtx.plugin(
        createOutlineStudioPlugin({ initialConfig: { enabled: true } })
      )
    }
    if (!extHandle) {
      extHandle = kernelCtx.plugin(createOutlineExtPlugin({ initialConfig: { enabled: true } }))
    }
    const studio = kernelCtx.get<OutlineStudioService>(OUTLINE_STUDIO_SERVICE_NAME) ?? null
    const ext = kernelCtx.get<OutlineExtService>(OUTLINE_EXT_SERVICE_NAME) ?? null
    studio?.setEnabled(true)
    ext?.setEnabled(true)
    return { studio, ext }
  }

  function disposeKernelServices(): void {
    if (studioHandle) {
      studioHandle.dispose()
      studioHandle = null
    }
    if (extHandle) {
      extHandle.dispose()
      extHandle = null
    }
  }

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

  const outlineParse = computed<OutlineParseResult>(() =>
    parseOutlineChapters(currentMarkdown.value)
  )

  const maxChapterWords = computed(() =>
    outlineParse.value.flatChapters.reduce((m, c) => Math.max(m, c.wordCount), 1)
  )

  const chapterHeatmapPercentById = computed<Record<string, number>>(() => {
    const maxW = maxChapterWords.value
    const out: Record<string, number> = {}
    for (const ch of outlineParse.value.flatChapters) {
      out[ch.id] = Math.min(100, Math.max(6, Math.round((ch.wordCount / maxW) * 100)))
    }
    return out
  })

  const diagnostics = computed<OutlineDiagnostic[]>(() => {
    if (!intelligenceDrawerOpen.value && !corkboardOpen.value) return []
    return analyzeOutlineDiagnostics(currentMarkdown.value)
  })

  const audienceSections = computed<AudienceSectionMatch[]>(() =>
    extractAudienceSections(currentMarkdown.value)
  )

  const hiddenAudienceSections = computed(() => {
    if (audienceMode.value === 'all') return []
    return audienceSections.value.filter((s) => s.audience !== audienceMode.value)
  })

  const focusedChapterSlice = computed<{
    chapter: OutlineChapterNode | null
    markdown: string
  }>(() => {
    if (!focusedChapterId.value) return { chapter: null, markdown: '' }
    const target = outlineParse.value.flatChapters.find((c) => c.id === focusedChapterId.value)
    if (!target) return { chapter: null, markdown: '' }
    const lines = currentMarkdown.value.replace(/\r\n?/g, '\n').split('\n')
    return {
      chapter: target,
      markdown: lines.slice(target.startLine - 1, target.endLine).join('\n')
    }
  })

  const multiChapterEntries = computed(() =>
    (editorStore.tabs ?? []).map((tab) => {
      const md = String(tab.markdown ?? '')
      const metrics = countSectionWords(md)
      return {
        id: String(tab.id),
        pathname: String(tab.pathname ?? ''),
        title: String(tab.filename || tab.pathname || 'Untitled'),
        isEncrypted: Boolean(tab.isEncrypted) || isEncryptedDocumentContent(md),
        wordCount: metrics.wordCount,
        readingMinutes: metrics.readingMinutes,
        markdown: md
      }
    })
  )

  const backlinks = computed(() => docIntelStore.backlinks)
  const hoveredBacklink = computed(
    () => backlinks.value.find((b) => b.sourcePath === hoveredBacklinkPath.value) ?? null
  )

  const citationGraphSvg = computed(() =>
    buildCitationGraphSvg(
      currentFile.value?.filename || 'Document',
      backlinks.value
    )
  )

  const docSiteCompat = computed<DocSiteCompatResult>(() =>
    parseDocSiteCompatPreview(currentMarkdown.value, {
      configPaths: currentPathname.value ? [currentPathname.value] : []
    })
  )

  const bilingualMap = computed<BilingualSyncMap | null>(() => {
    if (!bilingualTargetTabId.value) return null
    const targetTab = (editorStore.tabs ?? []).find(
      (t) => String(t.id) === bilingualTargetTabId.value
    )
    if (!targetTab) return null
    return buildBilingualSyncMap(
      currentMarkdown.value,
      String(targetTab.markdown ?? ''),
      { previousLeftHashes: previousBilingualHashes.value }
    )
  })

  const compiledPrintCss = computed(() =>
    [
      '@media print {',
      '  body {',
      `    font-family: ${printFontFamily.value};`,
      `    font-size: ${printFontSizePt.value}pt;`,
      '    line-height: 1.65;',
      '  }',
      '  @page {',
      `    margin: ${printMarginPx.value}mm;`,
      '  }',
      printShowCover.value ? '  .inkiva-print-cover { display: block; page-break-after: always; }' : '  .inkiva-print-cover { display: none; }',
      '}'
    ].join('\n')
  )

  // Single-slot Right Drawer Mutual Exclusion (§10.1):
  // Closing Intelligence Drawer immediately if PreflightDrawer or ReviewAnnotationPanel opens.
  watch(
    () => [preflightStore.drawerOpen, reviewAnnotationsStore.panelOpen] as const,
    ([preflightOpen, reviewOpen]) => {
      if (intelligenceDrawerOpen.value && (preflightOpen || reviewOpen)) {
        intelligenceDrawerOpen.value = false
      }
    },
    { flush: 'sync' }
  )

  function openIntelligenceDrawer(): void {
    ensureKernelServices()
    preflightStore.closeDrawer()
    reviewAnnotationsStore.closePanel()
    intelligenceDrawerOpen.value = true
  }

  function closeIntelligenceDrawer(): void {
    intelligenceDrawerOpen.value = false
  }

  function toggleIntelligenceDrawer(): void {
    if (intelligenceDrawerOpen.value) {
      closeIntelligenceDrawer()
    } else {
      openIntelligenceDrawer()
    }
  }

  function toggleHeatmap(): void {
    heatmapEnabled.value = !heatmapEnabled.value
    outlineHeatmapSignal.value = heatmapEnabled.value
  }

  function openCorkboard(): void {
    ensureKernelServices()
    corkboardOpen.value = true
  }

  function closeCorkboard(): void {
    corkboardOpen.value = false
  }

  function toggleCorkboard(): void {
    if (corkboardOpen.value) closeCorkboard()
    else openCorkboard()
  }

  function openMultiRead(): void {
    multiReadOpen.value = true
  }

  function closeMultiRead(): void {
    multiReadOpen.value = false
  }

  function toggleMultiRead(): void {
    if (multiReadOpen.value) closeMultiRead()
    else openMultiRead()
  }

  function openDeliveryHub(tab: DeliveryHubTab = 'article'): void {
    deliveryTab.value = tab
    deliveryModalOpen.value = true
  }

  function closeDeliveryHub(): void {
    deliveryModalOpen.value = false
  }

  function setFocusChapter(chapterId: string | null): void {
    focusedChapterId.value = chapterId
  }

  function setAudienceMode(mode: AudienceViewMode): void {
    audienceMode.value = mode
  }

  function setHoveredBacklink(sourcePath: string | null): void {
    hoveredBacklinkPath.value = sourcePath
  }

  function jumpToLine(line: number): void {
    if (!currentDocId.value) return
    bus.emit('navigate-document-line', {
      pathname: currentPathname.value ?? '',
      documentId: currentDocId.value,
      line: Math.max(1, Math.trunc(line))
    })
  }

  function reorderChapter(request: OutlineReorderRequest): OutlineMutationResult {
    const res = mutateChapterOutline(currentMarkdown.value, request, {
      isReadOnly: isReadOnly.value,
      isEncryptedDocument: isEncrypted.value
    })
    lastReorderStatus.value = res.ok ? 'ok' : (res.reason ?? 'no-changes')
    if (res.ok && currentDocId.value && res.markdown !== currentMarkdown.value) {
      bus.emit('preflight-apply-markdown', {
        documentId: currentDocId.value,
        markdown: res.markdown
      })
    }
    return res
  }

  async function copyOutlineSummary(format: 'markdown' | 'text' = 'markdown'): Promise<string> {
    const text = exportOutlineSummary(currentMarkdown.value, format)
    if (text) await copyTextToClipboard(text)
    return text
  }

  async function compileSelectedManuscript(chapters: ManuscriptChapterInput[]): Promise<CompileManuscriptResult | null> {
    const { studio } = ensureKernelServices()
    if (!studio) return null
    const res = await studio.compileManuscript({ chapters })
    lastCompiledManuscript.value = res
    return res
  }

  // BL-124 Bilingual sync helpers
  function setBilingualTargetTab(tabId: string): void {
    bilingualTargetTabId.value = tabId
  }

  function mapBilingualLine(leftLine: number): number {
    if (!bilingualMap.value) return leftLine
    return mapLeftLineToRight(bilingualMap.value, leftLine)
  }

  // BL-125 Offline Native TTS
  function setTtsRateWpm(rate: number): void {
    const clamped = Math.min(OUTLINE_TTS_MAX_RATE_WPM, Math.max(OUTLINE_TTS_MIN_RATE_WPM, Math.round(rate)))
    ttsRateWpm.value = clamped
  }

  async function checkTtsCapability(): Promise<OutlineTtsCapabilityResult | null> {
    ensureKernelServices()
    if (!window.outlineStudio?.ttsCapability) return null
    const cap = await window.outlineStudio.ttsCapability()
    ttsCapability.value = cap
    return cap
  }

  async function speakCurrentDocument(textOverride?: string): Promise<OutlineTtsSpeakResult> {
    const { studio } = ensureKernelServices()
    if (!studio) {
      return { ok: false, status: 'failed', engine: 'none', durationMs: 0, message: 'Service unavailable' }
    }
    if (isEncrypted.value) {
      const blocked: OutlineTtsSpeakResult = {
        ok: false,
        status: 'encrypted-blocked',
        engine: 'none',
        durationMs: 0,
        message: 'Encrypted BL-075 documents cannot be sent to OS speech synthesis.'
      }
      ttsLastResult.value = blocked
      return blocked
    }
    ttsSpeaking.value = true
    try {
      const res = await studio.speak({
        tabId: currentDocId.value,
        documentPath: currentPathname.value,
        text: textOverride ?? currentMarkdown.value,
        rateWpm: ttsRateWpm.value,
        isEncryptedDocument: isEncrypted.value
      })
      ttsLastResult.value = res
      return res
    } finally {
      ttsSpeaking.value = false
    }
  }

  async function stopSpeaking(): Promise<boolean> {
    const { studio } = ensureKernelServices()
    ttsSpeaking.value = false
    if (!studio) return false
    return await studio.stopSpeech()
  }

  // BL-126 Focus Cockpit & 12-week heatmap
  function configureFocusCockpit(mode: FocusMode, preset: AmbientNoisePreset, volume = 0.5): void {
    focusMode.value = mode
    const validated = validateAmbientNoiseSettings({ preset, volume })
    ambientPreset.value = validated.preset
    ambientVolume.value = validated.volume
    cockpitMachine = new FocusCockpitStateMachine({
      mode,
      initialWords: countSectionWords(currentMarkdown.value).wordCount,
      ambientNoise: validated
    })
    focusSnapshot.value = cockpitMachine.getSnapshot()
  }

  function startFocusSession(nowMs = Date.now()): FocusSessionSnapshot {
    focusSnapshot.value = getCockpitMachine().start(nowMs)
    return focusSnapshot.value
  }

  function pauseFocusSession(nowMs = Date.now()): FocusSessionSnapshot {
    focusSnapshot.value = getCockpitMachine().pause(nowMs)
    return focusSnapshot.value
  }

  function resumeFocusSession(nowMs = Date.now()): FocusSessionSnapshot {
    focusSnapshot.value = getCockpitMachine().resume(nowMs)
    return focusSnapshot.value
  }

  function refreshHeatmapLocally(dailyCounts: Readonly<Record<string, number>>): Heatmap12WeekMatrix {
    const matrix = build12WeekHeatmapMatrix(dailyCounts)
    heatmapMatrix.value = matrix
    return matrix
  }

  async function loadWorkspaceHeatmap(targetDailyWords?: number): Promise<Heatmap12WeekMatrix | null> {
    const { studio } = ensureKernelServices()
    if (!studio) return null
    const matrix = await studio.getHeatmap({ targetDailyWords })
    if (matrix) heatmapMatrix.value = matrix
    return matrix
  }

  async function copyCompiledPrintCss(): Promise<string> {
    await copyTextToClipboard(compiledPrintCss.value)
    return compiledPrintCss.value
  }

  function triggerDeliveryExport(): void {
    deliveryModalOpen.value = false
    if (deliveryTab.value === 'book') {
      bus.emit('open-book-export')
      return
    }
    if (deliveryTab.value === 'slides') {
      bus.emit('view:slideshow-start', { fromCursor: false })
      return
    }
    bus.emit('showExportDialog', 'html')
  }

  return {
    heatmapEnabled,
    corkboardOpen,
    multiReadOpen,
    intelligenceDrawerOpen,
    deliveryModalOpen,
    focusedChapterId,
    hoveredBacklinkPath,
    lastCompiledManuscript,
    lastReorderStatus,
    audienceMode,
    deliveryTab,
    printFontFamily,
    printMarginPx,
    printFontSizePt,
    printShowCover,
    interactiveSiteOutline,
    interactiveSiteSearch,
    interactiveSiteThemeToggle,
    bilingualTargetTabId,
    ttsRateWpm,
    ttsSpeaking,
    ttsCapability,
    ttsLastResult,
    focusMode,
    ambientPreset,
    ambientVolume,
    focusSnapshot,
    heatmapMatrix: resolvedHeatmapMatrix,
    currentDocId,
    currentPathname,
    currentMarkdown,
    isReadOnly,
    isEncrypted,
    isOfflineMode,
    outlineParse,
    chapterHeatmapPercentById,
    diagnostics,
    audienceSections,
    hiddenAudienceSections,
    focusedChapterSlice,
    multiChapterEntries,
    backlinks,
    hoveredBacklink,
    citationGraphSvg,
    docSiteCompat,
    bilingualMap,
    compiledPrintCss,
    ensureKernelServices,
    disposeKernelServices,
    openIntelligenceDrawer,
    closeIntelligenceDrawer,
    toggleIntelligenceDrawer,
    toggleHeatmap,
    openCorkboard,
    closeCorkboard,
    toggleCorkboard,
    openMultiRead,
    closeMultiRead,
    toggleMultiRead,
    openDeliveryHub,
    closeDeliveryHub,
    setFocusChapter,
    setAudienceMode,
    setHoveredBacklink,
    jumpToLine,
    reorderChapter,
    copyOutlineSummary,
    compileSelectedManuscript,
    setBilingualTargetTab,
    mapBilingualLine,
    setTtsRateWpm,
    checkTtsCapability,
    speakCurrentDocument,
    stopSpeaking,
    configureFocusCockpit,
    startFocusSession,
    pauseFocusSession,
    resumeFocusSession,
    refreshHeatmapLocally,
    loadWorkspaceHeatmap,
    copyCompiledPrintCss,
    triggerDeliveryExport
  }
})
