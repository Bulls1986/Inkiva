import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { defineStore, getActivePinia } from 'pinia'
import bus from '@/bus'
import { i18n } from '@/i18n'
import { useInlineReviewStore } from './inlineReview'
import { usePreferencesStore } from './preferences'
import { useViewMorphStore } from './viewMorph'
import type { WorkspaceViewMode } from '@shared/types/workspaceExt'
import {
  createInitialContextualHintState,
  deserializeContextualHintState,
  dismissContextualHint,
  resetAllContextualHints,
  serializeContextualHintState,
  setContextualHintsGlobalEnabled,
  tryTriggerContextualHint
} from '@shared/onboardingDiscovery/contextualHintEngine'
import { evaluateWhatsNewState, markWhatsNewSeen } from '@shared/onboardingDiscovery/whatsNewState'
import type * as SandboxWorkspaceNs from '@shared/onboardingDiscovery/sandboxWorkspace'
import type * as IntentDiscoveryNs from '@shared/onboardingDiscovery/intentDiscoveryIndex'
import type {
  CapabilityIntentEntry,
  ContextualHintEntry,
  ContextualHintId,
  ContextualHintPersistedState,
  FusionEngineNumber,
  OnboardingLocale,
  SandboxSessionState,
  SandboxStageId,
  ShortcutCheatsheetColumn,
  WhatsNewEvaluateResult
} from '@shared/types/onboardingDiscovery'

const HINT_AUTO_DISMISS_MS = 6000
const CONTEXTUAL_HINT_MAX_PER_SESSION = 2

type SandboxWorkspaceMod = typeof SandboxWorkspaceNs
type IntentDiscoveryMod = typeof IntentDiscoveryNs

interface SuspendedStickyBars {
  inlineReviewOpen: boolean
  viewMorphMode: WorkspaceViewMode | null
  outlineMultiRead: boolean
}

export const useOnboardingDiscoveryStore = defineStore('onboardingDiscovery', () => {
  const preferencesStore = usePreferencesStore()

  // Lazy-loaded Track A modules so appEntry never bundles sandbox templates or 78-item index eagerly.
  let sandboxMod: SandboxWorkspaceMod | null = null
  let sandboxModPromise: Promise<SandboxWorkspaceMod> | null = null
  async function loadSandboxMod(): Promise<SandboxWorkspaceMod> {
    if (sandboxMod) return sandboxMod
    if (!sandboxModPromise) {
      sandboxModPromise = import('@shared/onboardingDiscovery/sandboxWorkspace').then((mod) => {
        sandboxMod = mod
        return mod
      })
    }
    return sandboxModPromise
  }

  let intentMod: IntentDiscoveryMod | null = null
  let intentModPromise: Promise<IntentDiscoveryMod> | null = null
  const intentDiscoveryLoaded = ref(false)
  const cheatsheetColumns = ref<readonly ShortcutCheatsheetColumn[]>([])

  async function ensureIntentDiscoveryLoaded(): Promise<IntentDiscoveryMod> {
    if (intentMod) return intentMod
    if (!intentModPromise) {
      intentModPromise = import('@shared/onboardingDiscovery/intentDiscoveryIndex')
        .then((mod) => {
          cheatsheetColumns.value = mod.SHORTCUT_CHEATSHEET_COLUMNS
          intentMod = mod
          intentDiscoveryLoaded.value = true
          return mod
        })
        .catch((err) => {
          intentModPromise = null
          throw err
        })
    }
    return intentModPromise
  }

  // ---- BL-132a Welcome Scenario Starters ----
  const welcomeScenarioCollapsed = computed(() => Boolean(preferencesStore.welcomeScenarioCollapsed))

  async function toggleWelcomeScenariosCollapsed(): Promise<void> {
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'welcomeScenarioCollapsed',
      value: !welcomeScenarioCollapsed.value
    })
  }

  // ---- BL-132b Pure In-Memory 60s Sandbox & 32px Slot Arbitration ----
  const sandboxSession = ref<SandboxSessionState | null>(null)
  const sandboxActive = computed(() => Boolean(sandboxSession.value?.active))
  const suspendedBars = ref<SuspendedStickyBars | null>(null)
  const suppressAiHotReloadHint = ref(false)

  const activeStage = computed(() => {
    const session = sandboxSession.value
    if (!session) return null
    return session.stages.find((s) => s.id === session.activeStageId) ?? session.stages[0] ?? null
  })

  function getLoadedOutlineStore(): { multiReadOpen?: boolean; openMultiRead?: () => void; closeMultiRead?: () => void } | null {
    const pinia = getActivePinia() as unknown as { _s?: Map<string, unknown> } | undefined
    return (pinia?._s?.get('outlineStudio') as { multiReadOpen?: boolean; openMultiRead?: () => void; closeMultiRead?: () => void } | undefined) ?? null
  }

  function suspendCompetingStickyBars(): void {
    if (suspendedBars.value) return
    const inlineReview = useInlineReviewStore()
    const viewMorph = useViewMorphStore()
    const outline = getLoadedOutlineStore()
    const snapshot: SuspendedStickyBars = {
      inlineReviewOpen: inlineReview.reviewBarOpen,
      viewMorphMode: viewMorph.isMainCanvasMode ? viewMorph.viewMode : null,
      outlineMultiRead: Boolean(outline?.multiReadOpen)
    }
    if (inlineReview.reviewBarOpen) inlineReview.closeReviewBar()
    if (viewMorph.isMainCanvasMode) viewMorph.returnToEditor()
    if (outline?.multiReadOpen) outline.closeMultiRead?.()
    suspendedBars.value = snapshot
  }

  function restoreCompetingStickyBars(): void {
    const snapshot = suspendedBars.value
    suspendedBars.value = null
    if (!snapshot) return
    if (snapshot.inlineReviewOpen) {
      suppressAiHotReloadHint.value = true
      useInlineReviewStore().openReviewBar()
      nextTick(() => {
        suppressAiHotReloadHint.value = false
      }).catch(() => {
        suppressAiHotReloadHint.value = false
      })
    }
    if (snapshot.viewMorphMode && snapshot.viewMorphMode !== 'tree') {
      useViewMorphStore().setViewMode(snapshot.viewMorphMode)
    }
    if (snapshot.outlineMultiRead) {
      getLoadedOutlineStore()?.openMultiRead?.()
    }
  }

  function resolveLocale(raw?: OnboardingLocale | string): OnboardingLocale {
    const activeI18n = String((i18n.global as unknown as { locale?: { value?: string } })?.locale?.value ?? '')
    const candidate = raw ?? (activeI18n || preferencesStore.language || 'en')
    return String(candidate).toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
  }

  async function startSandbox(locale?: OnboardingLocale, stageId?: SandboxStageId): Promise<void> {
    closeActiveHint()
    suspendCompetingStickyBars()
    const mod = await loadSandboxMod()
    const session = mod.createSandboxSession(resolveLocale(locale))
    if (stageId) session.activeStageId = stageId
    sandboxSession.value = session
  }

  function selectSandboxStage(stageId: SandboxStageId): void {
    if (!sandboxSession.value) return
    sandboxSession.value = { ...sandboxSession.value, activeStageId: stageId }
  }

  function updateSandboxFile(virtualPath: string, nextContent: string): void {
    if (!sandboxSession.value || !sandboxMod) return
    sandboxSession.value = sandboxMod.updateSandboxVirtualFile(sandboxSession.value, virtualPath, nextContent)
  }

  function completeSandboxStage(stageId: SandboxStageId): void {
    if (!sandboxSession.value || !sandboxMod) return
    const currentActive = sandboxSession.value.activeStageId
    const next = sandboxMod.completeSandboxStage(sandboxSession.value, stageId)
    sandboxSession.value = { ...next, activeStageId: currentActive }
  }

  function resetSandbox(): void {
    if (!sandboxSession.value || !sandboxMod) return
    sandboxSession.value = sandboxMod.resetSandboxSession(sandboxSession.value)
  }

  function exitSandbox(options: { restoreSuspended?: boolean } = {}): void {
    if (sandboxSession.value) {
      sandboxSession.value = sandboxMod
        ? sandboxMod.exitSandboxSession(sandboxSession.value)
        : { ...sandboxSession.value, active: false, files: [], stages: [] }
      sandboxSession.value = null
    }
    if (options.restoreSuspended === false) {
      suspendedBars.value = null
      return
    }
    restoreCompetingStickyBars()
  }

  // ---- BL-132c Contextual One-Shot Micro-Hints ----
  const hintState = ref<ContextualHintPersistedState>(
    preferencesStore.contextualHintsState
      ? deserializeContextualHintState(preferencesStore.contextualHintsState)
      : createInitialContextualHintState()
  )
  const activeHint = ref<ContextualHintEntry | null>(null)
  const hintHoverPaused = ref(false)
  let hintTimer: ReturnType<typeof setTimeout> | null = null
  let hintRemainingMs = HINT_AUTO_DISMISS_MS
  let hintTimerStartedAt = 0

  watch(
    () => preferencesStore.contextualHintsState,
    (raw) => {
      if (typeof raw !== 'string' || !raw.trim()) return
      const parsed = deserializeContextualHintState(raw)
      hintState.value = {
        ...parsed,
        sessionShownCount: hintState.value.sessionShownCount
      }
    }
  )

  const contextualHintsEnabled = computed(() => hintState.value.globalEnabled)

  function clearHintTimer(): void {
    if (hintTimer) {
      clearTimeout(hintTimer)
      hintTimer = null
    }
  }

  onScopeDispose(() => {
    clearHintTimer()
  })

  function scheduleHintDismiss(delayMs: number): void {
    clearHintTimer()
    hintRemainingMs = Math.max(0, delayMs)
    hintTimerStartedAt = Date.now()
    hintTimer = setTimeout(() => {
      hintTimer = null
      activeHint.value = null
    }, hintRemainingMs)
  }

  function setHintHoverPaused(paused: boolean): void {
    hintHoverPaused.value = paused
    if (!activeHint.value) return
    if (paused) {
      const elapsed = Date.now() - hintTimerStartedAt
      hintRemainingMs = Math.max(200, hintRemainingMs - elapsed)
      clearHintTimer()
    } else {
      scheduleHintDismiss(hintRemainingMs)
    }
  }

  function canTriggerHint(hintId: ContextualHintId): boolean {
    if (!hintState.value.globalEnabled) return false
    if (cheatsheetOpen.value || whatsNewOpen.value || sandboxActive.value) return false
    if (hintState.value.sessionShownCount >= CONTEXTUAL_HINT_MAX_PER_SESSION) return false
    if (hintState.value.seenHintIds.includes(hintId)) return false
    if (hintState.value.dismissedHintIds.includes(hintId)) return false
    return true
  }

  function canTriggerMarkdownHints(): boolean {
    return canTriggerHint('hint-table-formula') || canTriggerHint('hint-wikilink-migrate')
  }

  function persistHintState(next: ContextualHintPersistedState): void {
    hintState.value = next
    preferencesStore
      .SET_SINGLE_PREFERENCE({
        type: 'contextualHintsState',
        value: serializeContextualHintState(next)
      })
      .catch(() => undefined)
  }

  function triggerHint(hintId: ContextualHintId, nowMs?: number): boolean {
    const isModalOpen = cheatsheetOpen.value || whatsNewOpen.value || sandboxActive.value
    const res = tryTriggerContextualHint(hintState.value, hintId, { nowMs, isModalOpen })
    if (!res.shown || !res.hint) return false
    persistHintState(res.nextState)
    activeHint.value = res.hint
    hintHoverPaused.value = false
    scheduleHintDismiss(HINT_AUTO_DISMISS_MS)
    return true
  }

  function closeActiveHint(): void {
    clearHintTimer()
    activeHint.value = null
    hintHoverPaused.value = false
  }

  async function dismissActiveHint(): Promise<void> {
    const current = activeHint.value
    closeActiveHint()
    if (!current) return
    const next = dismissContextualHint(hintState.value, current.id)
    hintState.value = next
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'contextualHintsState',
      value: serializeContextualHintState(next)
    })
  }

  async function setContextualHintsEnabled(enabled: boolean): Promise<void> {
    if (!enabled) closeActiveHint()
    const next = setContextualHintsGlobalEnabled(hintState.value, enabled)
    hintState.value = next
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'contextualHintsState',
      value: serializeContextualHintState(next)
    })
  }

  async function resetAllOnboardingGuides(): Promise<void> {
    closeActiveHint()
    const next = resetAllContextualHints(hintState.value)
    hintState.value = next
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'contextualHintsState',
      value: serializeContextualHintState(next)
    })
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'welcomeScenarioCollapsed',
      value: false
    })
  }

  function runActiveHintAction(): void {
    const current = activeHint.value
    closeActiveHint()
    if (!current) return
    const stageMap: Record<ContextualHintId, SandboxStageId> = {
      'hint-ai-hot-reload': 'stage-1',
      'hint-table-formula': 'stage-2',
      'hint-workspace-views': 'stage-3',
      'hint-image-redact-ocr': 'stage-5',
      'hint-wikilink-migrate': 'stage-3'
    }
    if (current.id === 'hint-ai-hot-reload') {
      bus.emit('inline-review:toggle')
    } else if (current.id === 'hint-workspace-views') {
      bus.emit('viewMorph:focus-filter')
    } else {
      startSandbox(undefined, stageMap[current.id]).catch(() => undefined)
    }
  }

  // ---- BL-132d Bilingual Intent Search & 5-Engine Cheatsheet ----
  const recentCapabilityIds = ref<string[]>([])
  const cheatsheetOpen = ref(false)

  function recordRecentCapability(id: string): void {
    recentCapabilityIds.value = [id, ...recentCapabilityIds.value.filter((item) => item !== id)].slice(0, 8)
  }

  function searchIntentCommands(
    query: string,
    _locale?: OnboardingLocale | string,
    options: { engine?: FusionEngineNumber; limit?: number } = {}
  ): CapabilityIntentEntry[] {
    if (!intentMod) return []
    return intentMod.searchCapabilitiesByIntent(query, {
      ...options,
      recentIds: recentCapabilityIds.value
    })
  }

  function executeCapability(entry: Pick<CapabilityIntentEntry, 'id' | 'engine' | 'commandId'>): void {
    recordRecentCapability(entry.id)
    const directBusMap: Record<string, () => void> = {
      'BL-067': () => bus.emit('inline-review:toggle'),
      'BL-082': () => bus.emit('inline-review:toggle'),
      'BL-112': () => bus.emit('inline-review:toggle'),
      'BL-091': () => bus.emit('viewMorph:focus-filter'),
      'BL-123': () => bus.emit('viewMorph:open-switcher'),
      'BL-094': () => bus.emit('outline-studio:toggle-multi-read'),
      'BL-095': () => bus.emit('outline-studio:open-delivery-hub'),
      'BL-099': () => bus.emit('open-preflight'),
      'BL-076': () => bus.emit('open-style-linter'),
      'BL-117': () => bus.emit('live-links:open-whiteboard'),
      'BL-088': () => bus.emit('live-links:toggle-prompt-runner'),
      'BL-132': () => {
        startSandbox().catch(() => undefined)
      }
    }
    const runner = directBusMap[entry.id]
    if (runner) {
      if (entry.id !== 'BL-132' && sandboxActive.value) {
        exitSandbox({ restoreSuspended: false })
      }
      runner()
      return
    }
    const engineStages: Record<FusionEngineNumber, SandboxStageId> = {
      1: 'stage-1',
      2: 'stage-2',
      3: 'stage-3',
      4: 'stage-4',
      5: 'stage-5'
    }
    startSandbox(undefined, engineStages[entry.engine]).catch(() => undefined)
  }

  function openCheatsheet(): void {
    closeActiveHint()
    whatsNewOpen.value = false
    ensureIntentDiscoveryLoaded().catch(() => undefined)
    cheatsheetOpen.value = true
    bus.emit('editor-blur')
  }

  function closeCheatsheet(): void {
    cheatsheetOpen.value = false
  }

  // ---- BL-132e Silent Upgrade What's New ----
  const whatsNewOpen = ref(false)

  function evaluateUpgradeWhatsNew(currentVersion: string, hasOpenDocument: boolean): WhatsNewEvaluateResult {
    return evaluateWhatsNewState({
      currentVersion,
      lastSeenVersion: preferencesStore.whatsNewLastSeenVersion,
      hasOpenDocument
    })
  }

  function openWhatsNew(): void {
    closeActiveHint()
    cheatsheetOpen.value = false
    whatsNewOpen.value = true
    bus.emit('editor-blur')
  }

  async function acknowledgeWhatsNew(currentVersion: string): Promise<void> {
    whatsNewOpen.value = false
    const seen = markWhatsNewSeen(currentVersion)
    preferencesStore.SET_USER_PREFERENCE({ whatsNewLastSeenVersion: seen.lastSeenVersion })
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'whatsNewLastSeenVersion',
      value: seen.lastSeenVersion
    })
  }

  return {
    welcomeScenarioCollapsed,
    toggleWelcomeScenariosCollapsed,
    sandboxSession,
    sandboxActive,
    suppressAiHotReloadHint,
    activeStage,
    resolveLocale,
    startSandbox,
    selectSandboxStage,
    updateSandboxFile,
    completeSandboxStage,
    resetSandbox,
    exitSandbox,
    contextualHintsEnabled,
    activeHint,
    hintHoverPaused,
    canTriggerHint,
    canTriggerMarkdownHints,
    triggerHint,
    setHintHoverPaused,
    closeActiveHint,
    dismissActiveHint,
    runActiveHintAction,
    setContextualHintsEnabled,
    resetAllOnboardingGuides,
    recentCapabilityIds,
    recordRecentCapability,
    intentDiscoveryLoaded,
    ensureIntentDiscoveryLoaded,
    searchIntentCommands,
    executeCapability,
    cheatsheetColumns,
    cheatsheetOpen,
    openCheatsheet,
    closeCheatsheet,
    whatsNewOpen,
    evaluateUpgradeWhatsNew,
    openWhatsNew,
    acknowledgeWhatsNew
  }
})
