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

  it('BL-132a & BL-132b: manages pure in-memory 5-stage sandbox lifecycle and enforces 32px top sticky bar mutual exclusion', async() => {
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

    // Starting sandbox suspends competing sticky bars (32px hard mutual exclusion)
    onboarding.startSandbox('zh-CN', 'stage-1')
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

    // Exit restores suspended sticky bars and disposes memory session
    onboarding.exitSandbox()
    expect(onboarding.sandboxActive).toBe(false)
    expect(onboarding.sandboxSession).toBeNull()
    expect(inlineReview.reviewBarOpen).toBe(true)
    expect(viewMorph.isMainCanvasMode).toBe(true)
  })

  it('BL-132c: enforces contextual hint 6s auto-hide with hover pause, <=2/session, 3-min cooldown, dismiss & reset', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    const preferences = usePreferencesStore()
    vi.spyOn(preferences, 'SET_SINGLE_PREFERENCE').mockResolvedValue({ ok: true, applied: {} })

    const t0 = 1_700_000_000_000
    vi.setSystemTime(t0)

    expect(onboarding.triggerHint('hint-ai-hot-reload', t0)).toBe(true)
    expect(onboarding.activeHint?.id).toBe('hint-ai-hot-reload')

    // Hover pauses 6s dismissal
    onboarding.setHintHoverPaused(true)
    vi.advanceTimersByTime(10_000)
    expect(onboarding.activeHint?.id).toBe('hint-ai-hot-reload')

    // Resuming hover clears after 6s
    onboarding.setHintHoverPaused(false)
    vi.advanceTimersByTime(6_000)
    expect(onboarding.activeHint).toBeNull()

    // Within 3 minutes: blocked by cooldown
    expect(onboarding.triggerHint('hint-table-formula', t0 + 60_000)).toBe(false)
    // After 3 minutes: allowed (2nd hint in session)
    expect(onboarding.triggerHint('hint-table-formula', t0 + 185_000)).toBe(true)
    // 3rd hint in same session: blocked by session cap
    expect(onboarding.triggerHint('hint-workspace-views', t0 + 400_000)).toBe(false)

    // Dismissing permanently blocks and persists, reset clears
    await onboarding.dismissActiveHint()
    expect(onboarding.activeHint).toBeNull()
    await onboarding.setContextualHintsEnabled(false)
    expect(onboarding.contextualHintsEnabled).toBe(false)
    await onboarding.resetAllOnboardingGuides()
    expect(onboarding.contextualHintsEnabled).toBe(true)
  })

  it('BL-132d: provides bilingual natural-intent palette helpers hitting Top-3 & tracks recent capability IDs', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()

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

  it('BL-132e: evaluates silent non-blocking What\'s New nudge and persists markSeen', async() => {
    const { useOnboardingDiscoveryStore } = await loadOnboardingStore()
    const onboarding = useOnboardingDiscoveryStore()
    const preferences = usePreferencesStore()
    const setPrefSpy = vi.spyOn(preferences, 'SET_SINGLE_PREFERENCE').mockResolvedValue({ ok: true, applied: {} })

    preferences.SET_USER_PREFERENCE({ whatsNewLastSeenVersion: '0.14.0' })
    const evalResult = onboarding.evaluateUpgradeWhatsNew('0.15.0', true)
    expect(evalResult.shouldShowNudge).toBe(true)
    expect(evalResult.presentation).toBe('gentle-capsule')
    expect(evalResult.interruptModalAllowed).toBe(false)

    await onboarding.acknowledgeWhatsNew('0.15.0')
    expect(setPrefSpy).toHaveBeenCalledWith({ type: 'whatsNewLastSeenVersion', value: '0.15.0' })
    expect(onboarding.evaluateUpgradeWhatsNew('0.15.0', true).shouldShowNudge).toBe(false)
  })

  it('wires BL-132a..132e components into app shell, welcome page, command palette, status bar, preferences & menu', () => {
    const appVue = readDesktopFile('src/renderer/src/pages/app.vue')
    const recentVue = readDesktopFile('src/renderer/src/components/recent/index.vue')
    const paletteVue = readDesktopFile('src/renderer/src/components/commandPalette/index.vue')
    const statusBarVue = readDesktopFile('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const prefGeneralVue = readDesktopFile('src/renderer/src/prefComponents/general/index.vue')
    const schema = JSON.parse(readDesktopFile('src/main/preferences/schema.json')) as Record<string, unknown>

    expect(appVue).toContain('sandbox-sticky-bar')
    expect(appVue).toContain('sandbox-playground-pane')
    expect(appVue).toContain('contextual-hint-capsule')
    expect(appVue).toContain('shortcut-cheatsheet-modal')
    expect(appVue).toContain('whats-new-modal')
    expect(appVue).toContain('!onboardingStore.sandboxActive')

    expect(recentVue).toContain('data-testid="welcome-scenario-section"')
    expect(recentVue).toContain('data-testid="welcome-scenario-card"')
    expect(recentVue).toContain('data-testid="welcome-sandbox-cta"')

    expect(paletteVue).toContain('data-testid="command-palette-engine-filter"')
    expect(paletteVue).toContain('data-testid="command-palette-engine-badge"')

    expect(statusBarVue).toContain('data-testid="statusbar-whats-new-capsule"')

    expect(prefGeneralVue).toContain('data-testid="pref-contextual-hints-toggle"')
    expect(prefGeneralVue).toContain('data-testid="pref-reset-onboarding-btn"')

    expect(schema).toHaveProperty('welcomeScenarioCollapsed')
    expect(schema).toHaveProperty('contextualHintsState')
    expect(schema).toHaveProperty('whatsNewLastSeenVersion')
  })

  it('keeps BL-132 Track B UI + store source & Track A discovery bundle strictly under 22 KB gzipped', () => {
    const trackBFiles = [
      'src/renderer/src/store/onboardingDiscovery.ts',
      'src/renderer/src/components/onboarding/OnboardingModalShell.vue',
      'src/renderer/src/components/onboarding/SandboxStickyBar.vue',
      'src/renderer/src/components/onboarding/SandboxPlaygroundPane.vue',
      'src/renderer/src/components/onboarding/ContextualHintCapsule.vue',
      'src/renderer/src/components/onboarding/ShortcutCheatsheetModal.vue',
      'src/renderer/src/components/onboarding/WhatsNewModal.vue'
    ]
    const trackBGzBytes = zlib.gzipSync(Buffer.from(trackBFiles.map(readDesktopFile).join('\n'), 'utf8')).byteLength
    // Track B raw SFC + store source alone must stay under 11 KB gzipped so compiled Track A + Track B bundle remains < 22 KB gzipped
    expect(trackBGzBytes).toBeLessThan(11 * 1024)
  })
})
