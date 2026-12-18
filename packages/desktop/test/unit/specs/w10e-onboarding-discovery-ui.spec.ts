import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import zlib from 'node:zlib'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInlineReviewStore } from '@/store/inlineReview'
import { usePreferencesStore } from '@/store/preferences'
import { useViewMorphStore } from '@/store/viewMorph'
import type { CapabilityIntentEntry } from '@shared/types/onboardingDiscovery'

const desktopRoot = resolve(__dirname, '../../..')
const readDesktopFile = (relativePath: string): string =>
  readFileSync(resolve(desktopRoot, relativePath), 'utf8')
const loadOnboardingStore = async() => {
  const path = '@/store/' + 'onboardingDiscovery'
  return await import(/* @vite-ignore */ path)
}

describe('Wave 10E BL-132 Track B UI & Onboarding Discovery', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('BL-132a & BL-132b: manages pure in-memory 5-stage sandbox lifecycle, keeps Muya alive & enforces 32px mutex', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    const inlineReview = useInlineReviewStore()
    const viewMorph = useViewMorphStore()
    const preferences = usePreferencesStore()

    // Collapse state toggles and persists via preferences store
    const setPrefSpy = vi.spyOn(preferences, 'SET_SINGLE_PREFERENCE').mockResolvedValue({ ok: true, applied: {} })
    await onboarding.toggleWelcomeScenariosCollapsed()
    expect(setPrefSpy).toHaveBeenCalledWith({ type: 'welcomeScenarioCollapsed', value: true })

    // Simulate active inline review & view morph sticky bar before starting sandbox
    inlineReview.openReviewBar({ currentMarkdown: '# Draft' })
    viewMorph.setViewMode('kanban')
    expect(inlineReview.reviewBarOpen).toBe(true)
    expect(viewMorph.isMainCanvasMode).toBe(true)

    // Starting sandbox suspends competing sticky bars (32px hard mutual exclusion) & closes active hint
    await onboarding.startSandbox('zh-CN', 'stage-1')
    expect(onboarding.sandboxActive).toBe(true)
    expect(onboarding.sandboxSession?.zeroDiskWriteVerified).toBe(true)
    expect(onboarding.sandboxSession?.files).toHaveLength(5)
    expect(inlineReview.reviewBarOpen).toBe(false)
    expect(viewMorph.isMainCanvasMode).toBe(false)

    // Complete stage 1..5 in memory
    onboarding.completeSandboxStage('stage-1')
    onboarding.updateSandboxFile('virtual://sandbox/02-live-formula.md', '| Core | 240 | 180 |')
    onboarding.completeSandboxStage('stage-2')
    onboarding.completeSandboxStage('stage-3')
    onboarding.completeSandboxStage('stage-4')
    onboarding.completeSandboxStage('stage-5')
    expect(onboarding.sandboxSession?.completedCount).toBe(5)
    expect(onboarding.sandboxSession?.allCompleted).toBe(true)

    // Reset restores 0/5 without exiting
    onboarding.resetSandbox()
    expect(onboarding.sandboxActive).toBe(true)
    expect(onboarding.sandboxSession?.completedCount).toBe(0)

    // Exit restores suspended sticky bars, suppresses false hot-reload hint, and disposes memory session
    onboarding.exitSandbox()
    expect(onboarding.sandboxActive).toBe(false)
    expect(onboarding.sandboxSession).toBeNull()
    expect(inlineReview.reviewBarOpen).toBe(true)
    expect(onboarding.suppressAiHotReloadHint).toBe(true)
    expect(viewMorph.isMainCanvasMode).toBe(true)

    // Executing external direct capability from active sandbox exits sandbox without restoring conflicting bars
    await onboarding.startSandbox('zh-CN', 'stage-1')
    expect(inlineReview.reviewBarOpen).toBe(false)
    onboarding.executeCapability({ id: 'BL-091', engine: 3, commandId: 'capability:bl-091' })
    expect(onboarding.sandboxActive).toBe(false)
    expect(inlineReview.reviewBarOpen).toBe(false)
  })

  it('BL-132c: enforces 6s hint timer with remaining-ms hover resume, O(1) short-circuit, <=2/session & 3-min cooldown', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    const preferences = usePreferencesStore()
    vi.spyOn(preferences, 'SET_SINGLE_PREFERENCE').mockResolvedValue({ ok: true, applied: {} })

    const t0 = 1_700_000_000_000
    vi.setSystemTime(t0)

    expect(onboarding.canTriggerMarkdownHints()).toBe(true)
    expect(onboarding.triggerHint('hint-ai-hot-reload', t0)).toBe(true)
    expect(onboarding.activeHint?.id).toBe('hint-ai-hot-reload')

    // Advance 4s, then hover pauses with ~2s remaining
    vi.advanceTimersByTime(4_000)
    onboarding.setHintHoverPaused(true)
    vi.advanceTimersByTime(10_000)
    expect(onboarding.activeHint?.id).toBe('hint-ai-hot-reload')

    // Resuming hover clears using remaining ~2s (not full 6000ms)
    onboarding.setHintHoverPaused(false)
    vi.advanceTimersByTime(2_100)
    expect(onboarding.activeHint).toBeNull()

    // Within 3 minutes: blocked by cooldown
    expect(onboarding.triggerHint('hint-table-formula', t0 + 60_000)).toBe(false)
    // After 3 minutes: allowed (2nd hint in session) -> session cap reached -> O(1) short-circuit returns false
    expect(onboarding.triggerHint('hint-table-formula', t0 + 185_000)).toBe(true)
    expect(onboarding.canTriggerMarkdownHints()).toBe(false)
    expect(onboarding.triggerHint('hint-workspace-views', t0 + 400_000)).toBe(false)

    // Dismissing permanently blocks and persists, reset clears
    await onboarding.dismissActiveHint()
    expect(onboarding.activeHint).toBeNull()
    await onboarding.setContextualHintsEnabled(false)
    expect(onboarding.contextualHintsEnabled).toBe(false)
    expect(onboarding.canTriggerMarkdownHints()).toBe(false)
    await onboarding.resetAllOnboardingGuides()
    expect(onboarding.contextualHintsEnabled).toBe(true)
    expect(onboarding.canTriggerMarkdownHints()).toBe(true)
  })

  it('BL-132d: lazy-loads 78-capability index, hits Top-3 bilingual queries & falls back non-Chinese locales to en', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    await onboarding.ensureIntentDiscoveryLoaded()

    expect(onboarding.resolveLocale('zh-CN')).toBe('zh-CN')
    expect(onboarding.resolveLocale('zh-TW')).toBe('zh-CN')
    expect(onboarding.resolveLocale('en-US')).toBe('en')
    expect(onboarding.resolveLocale('ja')).toBe('en')

    const queries = [
      ['打码', 'BL-110'],
      ['AI 改了啥', 1],
      ['转看板', 'BL-090'],
      ['公式', 'BL-116'],
      ['迁入 Obsidian', 'BL-122'],
      ['redact', 'BL-110'],
      ['semantic diff', 'BL-112'],
      ['kanban', 'BL-090'],
      ['formula', 'BL-116'],
      ['tts', 'BL-125']
    ] as const

    for (const [q, expected] of queries) {
      const hits = onboarding.searchIntentCommands(q, 'zh-CN')
      const top3 = hits.slice(0, 3)
      if (typeof expected === 'number') {
        expect(top3.some((item: CapabilityIntentEntry) => item.engine === expected), q).toBe(true)
      } else {
        expect(top3.some((item: CapabilityIntentEntry) => item.id === expected), q).toBe(true)
      }
    }

    onboarding.recordRecentCapability('BL-110')
    expect(onboarding.recentCapabilityIds[0]).toBe('BL-110')
  })

  it('BL-132c/d regression guard: prevents commandPalette infinite loop on 0 intent hits & skips hints on initial doc load', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore() as ReturnType<typeof useOnboardingDiscoveryStore> & {
      intentDiscoveryLoaded: boolean
    }
    expect(onboarding.intentDiscoveryLoaded).toBe(false)
    await onboarding.ensureIntentDiscoveryLoaded()
    expect(onboarding.intentDiscoveryLoaded).toBe(true)

    const paletteVue = readDesktopFile('src/renderer/src/components/commandPalette/index.vue')
    expect(paletteVue).toContain('!onboardingStore.intentDiscoveryLoaded')
    expect(paletteVue).not.toContain('intentEntries.length === 0')

    const appVue = readDesktopFile('src/renderer/src/pages/app.vue')
    expect(appVue).toContain('detectEditedMarkdownHint')
  })

  it('BL-132c debounced baseline guard: keeps O(1) watch & detects in-tab edit only inside 900ms setTimeout', () => {
    const appVue = readDesktopFile('src/renderer/src/pages/app.vue')
    expect(appVue).toContain('baselineTabId')
    expect(appVue).toContain('baselineMarkdown')
    const watchStart = appVue.indexOf('() => [currentFile.value?.id ?? null, markdown.value]')
    expect(watchStart).toBeGreaterThan(-1)
    const watchEnd = appVue.indexOf('() => projectTree.value', watchStart)
    const watchBlock = appVue.slice(watchStart, watchEnd)
    const timeoutIdx = watchBlock.indexOf('setTimeout(')
    const detectIdx = watchBlock.indexOf('detectEditedMarkdownHint(')
    expect(timeoutIdx).toBeGreaterThan(-1)
    expect(detectIdx).toBeGreaterThan(timeoutIdx)
    expect(watchBlock.slice(timeoutIdx)).toContain('baselineMarkdown =')
  })

  it('BL-132d retry guard: clears cached intentModPromise when initial dynamic import fails so next attempt succeeds', async() => {
    vi.resetModules()
    vi.doMock('@shared/onboardingDiscovery/intentDiscoveryIndex', () => ({
      get SHORTCUT_CHEATSHEET_COLUMNS() {
        throw new Error('chunk load failed')
      }
    }))
    try {
      const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
      setActivePinia(createPinia())
      const onboarding = useOnboardingDiscoveryStore() as ReturnType<typeof useOnboardingDiscoveryStore> & {
        intentDiscoveryLoaded: boolean
      }
      await expect(onboarding.ensureIntentDiscoveryLoaded()).rejects.toThrow('chunk load failed')
      expect(onboarding.intentDiscoveryLoaded).toBe(false)

      vi.doUnmock('@shared/onboardingDiscovery/intentDiscoveryIndex')
      await onboarding.ensureIntentDiscoveryLoaded()
      expect(onboarding.intentDiscoveryLoaded).toBe(true)
      expect(onboarding.cheatsheetColumns).toHaveLength(5)
    } finally {
      vi.doUnmock('@shared/onboardingDiscovery/intentDiscoveryIndex')
      vi.resetModules()
    }
  })

  it('BL-132e: evaluates silent non-blocking What\'s New nudge, strips leading v & persists markSeen', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    const preferences = usePreferencesStore()
    const setPrefSpy = vi.spyOn(preferences, 'SET_SINGLE_PREFERENCE').mockResolvedValue({ ok: true, applied: {} })

    preferences.SET_USER_PREFERENCE({ whatsNewLastSeenVersion: '0.13.0' })
    const evalResult = onboarding.evaluateUpgradeWhatsNew('v0.14.0', true)
    expect(evalResult.shouldShowNudge).toBe(true)
    expect(evalResult.presentation).toBe('gentle-capsule')
    expect(evalResult.interruptModalAllowed).toBe(false)

    await onboarding.acknowledgeWhatsNew('0.14.0')
    expect(setPrefSpy).toHaveBeenCalledWith({ type: 'whatsNewLastSeenVersion', value: '0.14.0' })
    expect(onboarding.evaluateUpgradeWhatsNew('0.14.0', true).shouldShowNudge).toBe(false)

    // Guard against double-v prefix (`vv0.14.0`) across all What's New UI surfaces
    for (const file of [
      'src/renderer/src/components/recent/index.vue',
      'src/renderer/src/components/statusBar/EditorStatusBar.vue',
      'src/renderer/src/components/onboarding/WhatsNewModal.vue'
    ]) {
      expect(readDesktopFile(file)).toContain("replace(/^v/i, '')")
    }
  })

  it('wires BL-132a..132e components with lazy imports, Muya keep-alive, debounced watch & valid design tokens', () => {
    const appVue = readDesktopFile('src/renderer/src/pages/app.vue')
    const storeTs = readDesktopFile('src/renderer/src/store/onboardingDiscovery.ts')
    const recentVue = readDesktopFile('src/renderer/src/components/recent/index.vue')
    const paletteVue = readDesktopFile('src/renderer/src/components/commandPalette/index.vue')
    const statusBarVue = readDesktopFile('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const prefGeneralVue = readDesktopFile('src/renderer/src/prefComponents/general/index.vue')
    const schema = JSON.parse(readDesktopFile('src/main/preferences/schema.json')) as Record<string, unknown>

    // B1 + B2 + B3 architectural guards
    expect(appVue).toContain('sandbox-sticky-bar')
    expect(appVue).toContain('sandbox-playground-pane')
    expect(appVue).toContain('contextual-hint-capsule v-if="init && onboardingStore.activeHint"')
    expect(appVue).toContain('shortcut-cheatsheet-modal')
    expect(appVue).toContain('whats-new-modal')
    expect(appVue).toContain('!onboardingStore.sandboxActive')
    expect(appVue).toContain('clearMarkdownHintTimer')
    expect(appVue).toContain('canTriggerMarkdownHints')
    expect(appVue).toMatch(/handleOnboardingKeydown[\s\S]*if\s*\(\s*e\.defaultPrevented\s*\)\s*return/)
    expect(appVue).toContain('.el-dialog, .el-overlay-dialog, [role="dialog"], [aria-modal="true"]')

    // Zero top-level runtime imports of heavy Track A modules in store
    expect(storeTs).not.toMatch(/^import (?!type ).*from '@shared\/onboardingDiscovery\/sandboxWorkspace'/m)
    expect(storeTs).not.toMatch(/^import (?!type ).*from '@shared\/onboardingDiscovery\/intentDiscoveryIndex'/m)
    expect(storeTs).toContain("import('@shared/onboardingDiscovery/sandboxWorkspace')")
    expect(storeTs).toContain("import('@shared/onboardingDiscovery/intentDiscoveryIndex')")

    expect(recentVue).toContain('data-testid="welcome-scenario-section"')
    expect(recentVue).toContain('data-testid="welcome-scenario-card"')
    expect(recentVue).toContain('data-testid="welcome-sandbox-cta"')

    expect(paletteVue).toContain('data-testid="command-palette-engine-filter"')
    expect(paletteVue).toContain('data-testid="command-palette-engine-badge"')

    expect(statusBarVue).toContain('data-testid="statusbar-whats-new-capsule"')
    expect(statusBarVue).toContain('.statusbar-pill.statusbar-whats-new-capsule')

    expect(prefGeneralVue).toContain('data-testid="pref-contextual-hints-toggle"')
    expect(prefGeneralVue).toContain('data-testid="pref-reset-onboarding-btn"')

    expect(schema).toHaveProperty('welcomeScenarioCollapsed')
    expect(schema).toHaveProperty('contextualHintsState')
    expect(schema).toHaveProperty('whatsNewLastSeenVersion')
  })

  it('keeps BL-132 Track B UI + store source strictly under budget', () => {
    const trackBFiles = [
      'src/renderer/src/store/onboardingDiscovery.ts',
      'src/renderer/src/components/onboarding/onboarding.css',
      'src/renderer/src/components/onboarding/SandboxStickyBar.vue',
      'src/renderer/src/components/onboarding/SandboxPlaygroundPane.vue',
      'src/renderer/src/components/onboarding/ContextualHintCapsule.vue',
      'src/renderer/src/components/onboarding/ShortcutCheatsheetModal.vue',
      'src/renderer/src/components/onboarding/WhatsNewModal.vue'
    ]
    const trackBGzBytes = zlib.gzipSync(Buffer.from(trackBFiles.map(readDesktopFile).join('\n'), 'utf8')).byteLength
    expect(trackBGzBytes).toBeLessThan(11 * 1024)
  })
})
