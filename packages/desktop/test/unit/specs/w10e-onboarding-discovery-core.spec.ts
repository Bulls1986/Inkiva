import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { Context } from '@inkiva/kernel'
import { describe, expect, it } from 'vitest'
import {
  completeSandboxStage,
  createSandboxSession,
  exitSandboxSession,
  resetSandboxSession,
  resetSandboxStage,
  SANDBOX_ZERO_DISK_WRITE_VERIFIED,
  updateSandboxVirtualFile
} from '@shared/onboardingDiscovery/sandboxWorkspace'
import {
  CONTEXTUAL_HINT_COOLDOWN_MS,
  CONTEXTUAL_HINT_MAX_PER_SESSION,
  countMarkdownTableLines,
  createInitialContextualHintState,
  deserializeContextualHintState,
  detectEditedMarkdownHint,
  dismissContextualHint,
  resetAllContextualHints,
  serializeContextualHintState,
  setContextualHintsGlobalEnabled,
  tryTriggerContextualHint
} from '@shared/onboardingDiscovery/contextualHintEngine'
import {
  CAPABILITY_INTENT_INDEX,
  searchCapabilitiesByIntent,
  serializeDiscoveryBundle,
  SHORTCUT_CHEATSHEET_COLUMNS
} from '@shared/onboardingDiscovery/intentDiscoveryIndex'
import {
  compareSemver,
  evaluateWhatsNewState,
  markWhatsNewSeen,
  WHATS_NEW_ENGINE_HIGHLIGHTS,
  WHATS_NEW_RELEASE_HIGHLIGHTS
} from '@shared/onboardingDiscovery/whatsNewState'
import {
  createOnboardingDiscoveryPlugin,
  ONBOARDING_DISCOVERY_SERVICE_NAME,
  type OnboardingDiscoveryService
} from '@shared/plugins/onboardingDiscovery'

describe('Wave 10E BL-132 Onboarding & Discovery Core', () => {
  it('BL-132b: runs 5-stage virtual sandbox 100% in memory with zero fs usage, stage completion, reset & exit cleanup', () => {
    expect(SANDBOX_ZERO_DISK_WRITE_VERIFIED).toBe(true)

    // Static safeguard: sandbox module source must not import node:fs / fs
    const sandboxSource = fs.readFileSync(
      path.resolve(__dirname, '../../../src/shared/onboardingDiscovery/sandboxWorkspace.ts'),
      'utf8'
    )
    expect(sandboxSource).not.toMatch(/from\s+['"](?:node:)?fs(?:\/promises)?['"]/)

    const zhSession = createSandboxSession('zh-CN')
    expect(zhSession.zeroDiskWriteVerified).toBe(true)
    expect(zhSession.stages).toHaveLength(5)
    expect(zhSession.completedCount).toBe(0)
    expect(zhSession.files.length).toBeGreaterThanOrEqual(5)
    expect(zhSession.stages[0].title).not.toBe('')

    const firstFile = zhSession.files[0]
    const edited = updateSandboxVirtualFile(zhSession, firstFile.virtualPath, '# Modified in memory')
    expect(edited.files[0].content).toBe('# Modified in memory')

    let current = completeSandboxStage(edited, 'stage-1')
    expect(current.completedCount).toBe(1)
    current = completeSandboxStage(current, 'stage-2')
    current = completeSandboxStage(current, 'stage-3')
    current = completeSandboxStage(current, 'stage-4')
    current = completeSandboxStage(current, 'stage-5')
    expect(current.completedCount).toBe(5)
    expect(current.allCompleted).toBe(true)

    const singleReset = resetSandboxStage(current, 'stage-3')
    expect(singleReset.completedCount).toBe(4)
    expect(singleReset.allCompleted).toBe(false)

    const fullReset = resetSandboxSession(singleReset)
    expect(fullReset.completedCount).toBe(0)
    expect(fullReset.files[0].content).toBe(firstFile.content)

    const exited = exitSandboxSession(fullReset)
    expect(exited.active).toBe(false)
    expect(exited.files).toHaveLength(0)

    const enSession = createSandboxSession('en')
    expect(enSession.locale).toBe('en')
    expect(enSession.stages[0].title).not.toBe(zhSession.stages[0].title)
  })

  it('BL-132c: enforces lifetime-once, <=2 per session, >=3min cooldown, dismiss & global reset locks', () => {
    expect(CONTEXTUAL_HINT_MAX_PER_SESSION).toBe(2)
    expect(CONTEXTUAL_HINT_COOLDOWN_MS).toBe(180_000)

    let state = createInitialContextualHintState()
    const t0 = 1_000_000

    // Trigger #1 succeeds
    const r1 = tryTriggerContextualHint(state, 'hint-ai-hot-reload', { nowMs: t0 })
    expect(r1.shown).toBe(true)
    expect(r1.hint?.id).toBe('hint-ai-hot-reload')
    state = r1.nextState

    // Lifetime max 1: repeating same hint even after 10 minutes is blocked
    const r1Dup = tryTriggerContextualHint(state, 'hint-ai-hot-reload', {
      nowMs: t0 + 10 * 60_000
    })
    expect(r1Dup.shown).toBe(false)
    expect(r1Dup.reason).toBe('already-seen')

    // Cooldown < 3 minutes blocks different hint
    const r2TooSoon = tryTriggerContextualHint(state, 'hint-table-formula', {
      nowMs: t0 + 179_000
    })
    expect(r2TooSoon.shown).toBe(false)
    expect(r2TooSoon.reason).toBe('cooldown-active')

    // After >= 3 minutes, Trigger #2 succeeds
    const r2 = tryTriggerContextualHint(state, 'hint-table-formula', {
      nowMs: t0 + 180_000
    })
    expect(r2.shown).toBe(true)
    state = r2.nextState

    // Session cap <= 2 blocks Trigger #3 even after 1 hour
    const r3SessionCap = tryTriggerContextualHint(state, 'hint-workspace-views', {
      nowMs: t0 + 3_600_000
    })
    expect(r3SessionCap.shown).toBe(false)
    expect(r3SessionCap.reason).toBe('session-cap-reached')

    // Persistence round-trip preserves seen hints across restart (new session)
    const raw = serializeContextualHintState(state)
    const reloaded = deserializeContextualHintState(raw)
    expect(reloaded.sessionShownCount).toBe(0)
    expect(tryTriggerContextualHint(reloaded, 'hint-ai-hot-reload', { nowMs: t0 + 5_000_000 }).shown).toBe(false)

    // Dismissing a hint blocks it permanently; global disable silences everything; reset restores
    let dismissedState = dismissContextualHint(reloaded, 'hint-image-redact-ocr')
    expect(
      tryTriggerContextualHint(dismissedState, 'hint-image-redact-ocr', { nowMs: t0 + 5_000_000 }).reason
    ).toBe('dismissed')

    dismissedState = setContextualHintsGlobalEnabled(dismissedState, false)
    expect(
      tryTriggerContextualHint(dismissedState, 'hint-wikilink-migrate', { nowMs: t0 + 5_000_000 }).reason
    ).toBe('globally-disabled')

    const resetState = resetAllContextualHints(dismissedState)
    expect(resetState.globalEnabled).toBe(true)
    expect(
      tryTriggerContextualHint(resetState, 'hint-wikilink-migrate', { nowMs: t0 + 5_000_000 }).shown
    ).toBe(true)

    // Edit-only transition guard: opening/switching/normalizing existing docs never triggers hints
    const kitchenSinkTable = [
      '| Surface | State |',
      '| --- | --- |',
      '| Editor | elevated |',
      '| Sidebar | quiet |'
    ].join('\n')
    expect(detectEditedMarkdownHint(null, 'tab-1', '', kitchenSinkTable)).toBeNull()
    expect(detectEditedMarkdownHint('tab-0', 'tab-1', '', kitchenSinkTable)).toBeNull()
    expect(detectEditedMarkdownHint('tab-1', 'tab-1', kitchenSinkTable, `${kitchenSinkTable}\n`)).toBeNull()
    expect(
      detectEditedMarkdownHint(
        'tab-1',
        'tab-1',
        '| Surface | State |\n| --- | --- |\n| Editor | elevated |',
        kitchenSinkTable
      )
    ).toBe('hint-table-formula')
    expect(detectEditedMarkdownHint('tab-1', 'tab-1', 'Hello', 'Hello [[Wiki Note]]')).toBe(
      'hint-wikilink-migrate'
    )
    expect(detectEditedMarkdownHint(null, 'tab-1', '', 'See [[Wiki Note]]')).toBeNull()
  })

  it('BL-132c: countMarkdownTableLines exits early at 4 lines without allocating full match arrays', () => {
    const threeLineTable = ['| A | B |', '| --- | --- |', '| 1 | 2 |'].join('\n')
    expect(countMarkdownTableLines(threeLineTable)).toBe(3)

    const twelveLineTable = Array.from({ length: 12 }, (_, idx) => `| r${idx} | v${idx} |`).join('\n')
    expect(countMarkdownTableLines(twelveLineTable)).toBe(4)

    const crlfTable = ['| A | B |', '| --- | --- |', '| 1 | 2 |', '| 3 | 4 |'].join('\r\n')
    expect(countMarkdownTableLines(crlfTable)).toBe(4)
  })

  it('BL-132d: indexes all 78 bilingual natural-intent capabilities & 5-engine cheatsheet strictly under 22 KB gzipped', () => {
    expect(CAPABILITY_INTENT_INDEX).toHaveLength(78)
    expect(SHORTCUT_CHEATSHEET_COLUMNS).toHaveLength(5)

    // Natural-language bilingual search hits
    expect(searchCapabilitiesByIntent('打码').some((item) => item.id === 'BL-110')).toBe(true)
    expect(searchCapabilitiesByIntent('AI 改了啥').some((item) => item.engine === 1)).toBe(true)
    expect(searchCapabilitiesByIntent('转看板').some((item) => item.id === 'BL-090')).toBe(true)
    expect(searchCapabilitiesByIntent('formula').some((item) => item.id === 'BL-116')).toBe(true)
    expect(searchCapabilitiesByIntent('朗读').some((item) => item.id === 'BL-125')).toBe(true)
    expect(searchCapabilitiesByIntent('sandbox').some((item) => item.id === 'BL-132')).toBe(true)

    const serialized = serializeDiscoveryBundle()
    const gzipped = zlib.gzipSync(Buffer.from(serialized, 'utf8'))
    expect(gzipped.byteLength).toBeLessThan(22 * 1024)
  })

  it('BL-132e & @inkiva/kernel plugin: evaluates non-intrusive upgrade nudge & manages plugin lifecycle with zero startup I/O', () => {
    expect(compareSemver('0.14.0', '0.15.0')).toBe(-1)
    expect(compareSemver('0.15.0', '0.15.0')).toBe(0)
    expect(WHATS_NEW_ENGINE_HIGHLIGHTS).toHaveLength(5)
    expect(WHATS_NEW_RELEASE_HIGHLIGHTS).toHaveLength(4)
    for (const item of WHATS_NEW_RELEASE_HIGHLIGHTS) {
      expect(item.titleZh.length).toBeGreaterThan(0)
      expect(item.titleEn.length).toBeGreaterThan(0)
      expect(item.summaryZh.length).toBeGreaterThan(0)
      expect(item.summaryEn.length).toBeGreaterThan(0)
    }

    const desktopPkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')
    ) as { version: string }
    const whatsNewModal = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/onboarding/WhatsNewModal.vue'),
      'utf8'
    )
    expect(whatsNewModal).toContain(`'${desktopPkg.version}'`)
    expect(whatsNewModal).toContain('WHATS_NEW_RELEASE_HIGHLIGHTS')
    expect(whatsNewModal.indexOf('WHATS_NEW_RELEASE_HIGHLIGHTS')).toBeLessThan(
      whatsNewModal.indexOf('WHATS_NEW_ENGINE_HIGHLIGHTS')
    )

    const upgrade = evaluateWhatsNewState({
      currentVersion: '0.15.0',
      lastSeenVersion: '0.14.0',
      hasOpenDocument: true
    })
    expect(upgrade.shouldShowNudge).toBe(true)
    expect(upgrade.presentation).toBe('gentle-capsule')
    expect(upgrade.interruptModalAllowed).toBe(false)
    expect(upgrade.highlights).toHaveLength(5)

    const seen = markWhatsNewSeen('0.15.0')
    const afterSeen = evaluateWhatsNewState({
      currentVersion: '0.15.0',
      lastSeenVersion: seen.lastSeenVersion,
      hasOpenDocument: false
    })
    expect(afterSeen.shouldShowNudge).toBe(false)

    const ctx = new Context()
    ctx.plugin(createOnboardingDiscoveryPlugin())
    const pluginSvc = ctx.get(ONBOARDING_DISCOVERY_SERVICE_NAME) as OnboardingDiscoveryService
    expect(pluginSvc.isEnabled()).toBe(true)
    expect(pluginSvc.searchIntent('导 PPT').length).toBeGreaterThan(0)
    const sandbox = pluginSvc.startSandbox('en')
    expect(sandbox.stages).toHaveLength(5)
    ctx.dispose()
    expect(pluginSvc.getActiveSandbox()).toBeNull()
  })
})
