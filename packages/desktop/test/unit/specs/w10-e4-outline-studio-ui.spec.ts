import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatUtcDateKey } from '@shared/outlineStudio/heatmapAndGoals'
import bus from '@/bus'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { useEditorStore } from '@/store/editor'
import { useOutlineStudioStore } from '@/store/outlineStudio'
import { outlineHeatmapSignal } from '@/store/outlineStudioSignals'
import { usePreferencesStore } from '@/store/preferences'
import { usePreflightStore } from '@/store/preflight'
import { useReviewAnnotationsStore } from '@/store/reviewAnnotations'

const desktopRoot = resolve(__dirname, '../../..')

const setCurrentDocument = (
  markdown: string,
  options: {
    id?: string
    pathname?: string
    filename?: string
    isReadOnly?: boolean
    isEncrypted?: boolean
  } = {}
) => {
  const editorStore = useEditorStore()
  const primary = {
    id: options.id ?? 'tab-e4',
    pathname: options.pathname ?? '/workspace/docs/manuscript.md',
    filename: options.filename ?? 'manuscript.md',
    markdown,
    isReadOnly: options.isReadOnly ?? false,
    isEncrypted: options.isEncrypted ?? false
  }
  const second = {
    id: 'tab-e4-en',
    pathname: '/workspace/docs/manuscript-en.md',
    filename: 'manuscript-en.md',
    markdown: '# Chapter 1\nEnglish intro paragraph.\n\n# Chapter 2\nDetails body.\n',
    isReadOnly: false,
    isEncrypted: false
  }
  editorStore.tabs = [primary as never, second as never]
  editorStore.currentFile = editorStore.tabs[0]
}

describe('Wave 10 Engine 4 Outline Studio & Intelligence UI (BL-094..098 / 108..109 / 124..127)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const fixedNowMs = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(fixedNowMs)
    const todayUtcKey = formatUtcDateKey(fixedNowMs)
    const win = window as unknown as {
      outlineStudio?: {
        compileManuscript: ReturnType<typeof vi.fn>
        recordWritingDelta: ReturnType<typeof vi.fn>
        getHeatmap: ReturnType<typeof vi.fn>
        ttsSpeak: ReturnType<typeof vi.fn>
        ttsStop: ReturnType<typeof vi.fn>
        ttsCapability: ReturnType<typeof vi.fn>
      }
    }
    win.outlineStudio = {
      compileManuscript: vi.fn(async(req) => ({
        workspaceRoot: '/workspace/docs',
        totalWords: 120,
        totalReadingMinutes: 1,
        chapters: req.chapters.map((c: { relativePath: string; titleOverride?: string }) => ({
          relativePath: c.relativePath,
          title: c.titleOverride ?? 'Chapter',
          wordCount: 60,
          readingMinutes: 1
        })),
        skippedEncryptedPaths: [],
        blockedEscapePaths: [],
        missingPaths: [],
        mergedMarkdown: '# Merged\n'
      })),
      recordWritingDelta: vi.fn(async() => ({ [todayUtcKey]: 150 })),
      getHeatmap: vi.fn(async() => ({
        weeks: [],
        totalWords: 150,
        activeDays: 1,
        streakDays: 1,
        todayWords: 150,
        goalProgress: null
      })),
      ttsSpeak: vi.fn(async() => ({
        ok: true,
        status: 'ok',
        engine: 'macos-say',
        durationMs: 18
      })),
      ttsStop: vi.fn(async() => true),
      ttsCapability: vi.fn(async() => ({
        supported: true,
        engine: 'macos-say',
        available: true
      }))
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps all Engine 4 overlays, heatmap, corkboard, drawer, and modal closed at rest (0px chrome)', () => {
    setCurrentDocument('# Title\nBody.\n')
    const studioStore = useOutlineStudioStore()

    expect(studioStore.heatmapEnabled).toBe(false)
    expect(studioStore.corkboardOpen).toBe(false)
    expect(studioStore.multiReadOpen).toBe(false)
    expect(studioStore.intelligenceDrawerOpen).toBe(false)
    expect(studioStore.deliveryModalOpen).toBe(false)
    expect(studioStore.focusedChapterId).toBeNull()
    expect(studioStore.audienceMode).toBe('all')
  })

  it('supports BL-094..097 chapter reorder with BL-058/BL-075 guards, focus slice, corkboard heatmap & manuscript compile', async() => {
    const md = [
      '# 第一章',
      '正文介绍部分。',
      '',
      '## 第二节',
      '子节正文内容非常丰富，包含很多字数用于测试比例计算。'
    ].join('\n')
    setCurrentDocument(md, { id: 'tab-e4' })
    const studioStore = useOutlineStudioStore()

    expect(studioStore.outlineParse.flatChapters).toHaveLength(2)
    const ch2 = studioStore.outlineParse.flatChapters[1]
    expect(ch2).toBeTruthy()
    if (!ch2) return

    studioStore.toggleHeatmap()
    expect(studioStore.heatmapEnabled).toBe(true)
    expect(outlineHeatmapSignal.value).toBe(true)
    expect(studioStore.chapterHeatmapPercentById[ch2.id]).toBeGreaterThan(0)

    studioStore.setFocusChapter(ch2.id)
    expect(studioStore.focusedChapterSlice.chapter?.title).toBe('第二节')
    expect(studioStore.focusedChapterSlice.markdown).toContain('子节正文内容')

    const emitted: string[] = []
    const onApply = (p: { markdown: string }) => emitted.push(p.markdown)
    bus.on('preflight-apply-markdown', onApply)

    // Promote H2 -> H1
    const okRes = studioStore.reorderChapter({ action: 'promote', chapterId: ch2.id })
    expect(okRes.ok).toBe(true)
    expect(okRes.markdown).toContain('# 第二节')
    expect(emitted).toHaveLength(1)

    // BL-058 Read-only blocks reorder
    setCurrentDocument(md, { id: 'tab-ro', isReadOnly: true })
    const roRes = studioStore.reorderChapter({ action: 'promote', chapterId: ch2.id })
    expect(roRes.ok).toBe(false)
    expect(roRes.reason).toBe('read-only')
    expect(emitted).toHaveLength(1)

    // BL-075 Encrypted blocks reorder
    setCurrentDocument(md, { id: 'tab-enc', isEncrypted: true })
    const encRes = studioStore.reorderChapter({ action: 'promote', chapterId: ch2.id })
    expect(encRes.ok).toBe(false)
    expect(encRes.reason).toBe('encrypted-blocked')
    expect(emitted).toHaveLength(1)
    bus.off('preflight-apply-markdown', onApply)

    // Compile manuscript
    setCurrentDocument(md, { id: 'tab-e4' })
    const compiled = await studioStore.compileSelectedManuscript([
      { relativePath: '/workspace/docs/manuscript.md', titleOverride: 'Chapter 1' }
    ])
    expect(compiled?.chapters).toHaveLength(1)
  })

  it('enforces single-slot drawer exclusivity, backlink hover/SVG graph, audience filtering (BL-108), diagnostics & line jump', () => {
    const md = [
      '# Intro',
      'Public overview.',
      '<!-- audience: internal -->',
      'Internal benchmark notes[^missing].',
      '<!-- /audience -->',
      '### Skipped Heading'
    ].join('\n')
    setCurrentDocument(md, { id: 'tab-intel' })

    const studioStore = useOutlineStudioStore()
    const docIntelStore = useDocumentIntelligenceStore()
    const preflightStore = usePreflightStore()
    const reviewStore = useReviewAnnotationsStore()

    docIntelStore.backlinks = [
      {
        sourcePath: '/workspace/docs/notes.md',
        label: 'Architecture Notes',
        destination: 'manuscript.md',
        fragment: '',
        line: 14,
        start: 0,
        end: 20
      }
    ]

    studioStore.openIntelligenceDrawer()
    expect(studioStore.intelligenceDrawerOpen).toBe(true)
    expect(studioStore.diagnostics.length).toBeGreaterThanOrEqual(2)

    studioStore.setHoveredBacklink('/workspace/docs/notes.md')
    expect(studioStore.hoveredBacklink?.label).toBe('Architecture Notes')
    expect(studioStore.citationGraphSvg).toContain('<svg')
    expect(studioStore.citationGraphSvg).toContain('Architecture N')

    studioStore.setAudienceMode('external')
    expect(studioStore.hiddenAudienceSections).toHaveLength(1)

    const jumped: number[] = []
    const onJump = (p: { line: number }) => jumped.push(p.line)
    bus.on('navigate-document-line', onJump)
    studioStore.jumpToLine(6)
    expect(jumped).toEqual([6])
    bus.off('navigate-document-line', onJump)

    // Synchronous right-drawer single-slot mutual exclusion
    reviewStore.openPanel()
    expect(reviewStore.panelOpen).toBe(true)
    expect(studioStore.intelligenceDrawerOpen).toBe(false)

    studioStore.openIntelligenceDrawer()
    expect(studioStore.intelligenceDrawerOpen).toBe(true)
    expect(reviewStore.panelOpen).toBe(false)

    preflightStore.drawerOpen = true
    expect(studioStore.intelligenceDrawerOpen).toBe(false)
  })

  it('drives BL-124 bilingual sync, BL-125 encrypted-guarded offline TTS, BL-126 cockpit, BL-127 doc-site & BL-109 delivery hub', async() => {
    const md = [
      '::: tip VitePress',
      'Safe read-only container <script>alert(1)</script>',
      ':::',
      '# Chapter 1',
      '中文引言段落。',
      '',
      '# Chapter 2',
      '正文细节。'
    ].join('\n')
    setCurrentDocument(md, { id: 'tab-e4' })
    const studioStore = useOutlineStudioStore()
    const prefStore = usePreferencesStore()

    // BL-124 Bilingual sync
    studioStore.setBilingualTargetTab('tab-e4-en')
    expect(studioStore.bilingualMap?.alignedCount).toBeGreaterThanOrEqual(2)
    expect(studioStore.mapBilingualLine(4)).toBeGreaterThanOrEqual(1)

    // BL-127 Docs-site compat & XSS counter
    expect(studioStore.docSiteCompat.framework).toBe('vitepress')
    expect(studioStore.docSiteCompat.directives).toHaveLength(1)
    expect(studioStore.docSiteCompat.blockedXssCount).toBe(1)

    // BL-125 Offline TTS WPM clamp & encrypted guard
    studioStore.setTtsRateWpm(999)
    expect(studioStore.ttsRateWpm).toBe(400)
    const cap = await studioStore.checkTtsCapability()
    expect(cap?.available).toBe(true)
    const spoke = await studioStore.speakCurrentDocument('Hello Inkiva')
    expect(spoke.ok).toBe(true)

    setCurrentDocument(md, { id: 'tab-enc-tts', isEncrypted: true })
    const encTts = await studioStore.speakCurrentDocument('Secret')
    expect(encTts.ok).toBe(false)
    expect(encTts.status).toBe('encrypted-blocked')

    // BL-126 Focus cockpit & heatmap
    setCurrentDocument(md, { id: 'tab-e4' })
    studioStore.configureFocusCockpit('pomodoro', 'rain', 0.4)
    expect(studioStore.startFocusSession(1000).state).toBe('running')
    expect(studioStore.pauseFocusSession(5000).elapsedMs).toBe(4000)
    const todayUtcKey = formatUtcDateKey(Date.now())
    expect(studioStore.refreshHeatmapLocally({ [todayUtcKey]: 600 }).todayWords).toBe(600)

    // BL-109 + BL-098 Delivery Hub CSS compilation & BL-057 offline awareness
    prefStore.blockRemoteImages = true
    studioStore.openDeliveryHub('article')
    studioStore.printFontSizePt = 12
    studioStore.printMarginPx = 30
    expect(studioStore.isOfflineMode).toBe(true)
    expect(studioStore.compiledPrintCss).toContain('font-size: 12pt')
    expect(studioStore.compiledPrintCss).toContain('margin: 30mm')
  })

  it('unmounts DeliveryHubModal & OutlineIntelligenceDrawer from app.vue and keeps remaining Outline Studio Vue files clean', () => {
    const vueFiles = [
      'src/renderer/src/components/outlineStudio/MultiChapterReadBar.vue',
      'src/renderer/src/components/outlineStudio/OutlineCorkboardModal.vue'
    ]
    for (const rel of vueFiles) {
      const content = readFileSync(resolve(desktopRoot, rel), 'utf8')
      const withoutVarFallback = content.replace(/var\(--[a-z0-9-]+,\s*#(?:ffffff|000000)\)/gi, 'var(...)')
      expect(withoutVarFallback).not.toMatch(/[\u4e00-\u9fff]/)
      expect(withoutVarFallback).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    }

    const appVue = readFileSync(resolve(desktopRoot, 'src/renderer/src/pages/app.vue'), 'utf8')
    expect(appVue).not.toContain('DeliveryHubModal')
    expect(appVue).not.toContain('delivery-hub-modal')
    expect(appVue).not.toContain('outline-studio:open-delivery-hub')
    expect(appVue).not.toContain('OutlineIntelligenceDrawer')
    expect(appVue).not.toContain('outline-intelligence-drawer')
    expect(appVue).not.toContain('outline-studio:toggle-intelligence')

    const locales = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'tr']
    for (const code of locales) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${code}.json`), 'utf8')
      ) as {
        commands?: {
          file?: Record<string, string>
          view?: Record<string, string>
        }
        outlineStudio?: Record<string, unknown>
      }
      expect(json.commands?.view?.outlineCorkboard).toBeTruthy()
      expect(json.commands?.view?.multiChapterRead).toBeTruthy()
      expect(json.outlineStudio).toBeTruthy()
    }
  })

  it('preserves 0px resting TOC chrome (no permanent toolbar buttons, lazy store import) and 1-hop V06-09 Tab -> tree order', () => {
    const tocVue = readFileSync(resolve(desktopRoot, 'src/renderer/src/components/sideBar/toc.vue'), 'utf8')
    const appVue = readFileSync(resolve(desktopRoot, 'src/renderer/src/pages/app.vue'), 'utf8')
    const toolbarMatch = tocVue.match(/<div class="toc-toolbar-actions">([\s\S]*?)<\/div>\s*<\/div>/)
    expect(toolbarMatch).toBeTruthy()
    const toolbarHtml = toolbarMatch?.[1] ?? ''

    // Zero permanent Outline Studio buttons in TOC toolbar at rest (entries live in Command Palette)
    expect(toolbarHtml).not.toContain('data-testid="toc-corkboard-btn"')
    expect(toolbarHtml).not.toContain('data-testid="toc-intelligence-btn"')

    const expandIdx = toolbarHtml.indexOf('data-testid="toc-expand-all"')
    const collapseIdx = toolbarHtml.indexOf('data-testid="toc-collapse-all"')
    expect(expandIdx).toBeGreaterThan(-1)
    expect(collapseIdx).toBeGreaterThan(expandIdx)
    expect(toolbarHtml.slice(collapseIdx)).not.toContain('<button')

    // Neither toc.vue nor app.vue may eagerly import @/store/outlineStudio on the resting hot path
    expect(tocVue).not.toMatch(/from\s+['"]@\/store\/outlineStudio['"]/)
    expect(appVue).not.toMatch(/from\s+['"]@\/store\/outlineStudio['"]/)
    expect(appVue).toMatch(/import\(['"]@\/store\/outlineStudio['"]\)/)
  })

  it('skips expensive diagnostics parsing when intelligence drawer and corkboard are closed', () => {
    const bigMarkdown = Array.from({ length: 400 }, (_, i) => `# Heading ${i}\n\nParagraph ${i} content.`).join('\n\n')
    setCurrentDocument(bigMarkdown, { id: 'tab-perf-guard' })
    const studioStore = useOutlineStudioStore()

    expect(outlineHeatmapSignal.value).toBe(false)
    expect(studioStore.intelligenceDrawerOpen).toBe(false)
    expect(studioStore.corkboardOpen).toBe(false)
    expect(studioStore.diagnostics).toEqual([])
  })
})
