import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import type {
  CapabilityIntentEntry,
  ContextualHintId,
  ContextualHintPersistedState,
  ContextualHintTriggerResult,
  FusionEngineNumber,
  OnboardingLocale,
  SandboxSessionState,
  SandboxStageId
} from '@shared/types/onboardingDiscovery'
import {
  createInitialContextualHintState,
  tryTriggerContextualHint
} from '@shared/onboardingDiscovery/contextualHintEngine'
import { searchCapabilitiesByIntent } from '@shared/onboardingDiscovery/intentDiscoveryIndex'
import {
  completeSandboxStage,
  createSandboxSession,
  exitSandboxSession,
  resetSandboxSession
} from '@shared/onboardingDiscovery/sandboxWorkspace'
import { evaluateWhatsNewState } from '@shared/onboardingDiscovery/whatsNewState'

export const ONBOARDING_DISCOVERY_PLUGIN_ID = 'inkiva.onboarding-discovery'
export const ONBOARDING_DISCOVERY_SERVICE_NAME = 'onboarding-discovery'

export interface OnboardingDiscoveryPluginConfig {
  enabled?: boolean
  onDispose?: () => void
}

export interface OnboardingDiscoveryPluginOptions {
  initialConfig?: OnboardingDiscoveryPluginConfig
}

/**
 * Pure in-memory @inkiva/kernel service for BL-132 progressive discovery:
 * zero startup directory scan, zero disk I/O, automatic sandbox cleanup on dispose.
 */
export class OnboardingDiscoveryService extends Service<OnboardingDiscoveryPluginConfig> {
  private enabled: boolean
  private activeSandbox: SandboxSessionState | null = null
  private hintState: ContextualHintPersistedState = createInitialContextualHintState()

  constructor(ctx: Context, config: OnboardingDiscoveryPluginConfig = {}) {
    super(ctx, ONBOARDING_DISCOVERY_SERVICE_NAME, config)
    this.enabled = config.enabled !== false
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(next: boolean): void {
    this.enabled = Boolean(next)
  }

  override stop(): void {
    if (this.activeSandbox) {
      this.activeSandbox = exitSandboxSession(this.activeSandbox)
      this.activeSandbox = null
    }
    this.config.onDispose?.()
  }

  startSandbox(locale: OnboardingLocale = 'zh-CN'): SandboxSessionState {
    this.activeSandbox = createSandboxSession(locale)
    return this.activeSandbox
  }

  getActiveSandbox(): SandboxSessionState | null {
    return this.activeSandbox
  }

  completeStage(stageId: SandboxStageId): SandboxSessionState | null {
    if (!this.activeSandbox) return null
    this.activeSandbox = completeSandboxStage(this.activeSandbox, stageId)
    return this.activeSandbox
  }

  resetSandbox(): SandboxSessionState | null {
    if (!this.activeSandbox) return null
    this.activeSandbox = resetSandboxSession(this.activeSandbox)
    return this.activeSandbox
  }

  exitSandbox(): void {
    if (this.activeSandbox) {
      this.activeSandbox = exitSandboxSession(this.activeSandbox)
      this.activeSandbox = null
    }
  }

  triggerContextualHint(
    hintId: ContextualHintId,
    options: { nowMs?: number; isModalOpen?: boolean } = {}
  ): ContextualHintTriggerResult {
    const res = tryTriggerContextualHint(this.hintState, hintId, options)
    this.hintState = res.nextState
    return res
  }

  searchIntent(
    query: string,
    options?: { engine?: FusionEngineNumber; limit?: number; recentIds?: readonly string[] }
  ): CapabilityIntentEntry[] {
    return searchCapabilitiesByIntent(query, options)
  }

  checkWhatsNew(currentVersion: string, lastSeenVersion: string | null | undefined, hasOpenDocument: boolean) {
    return evaluateWhatsNewState({ currentVersion, lastSeenVersion, hasOpenDocument })
  }
}

export const createOnboardingDiscoveryPlugin = (
  options: OnboardingDiscoveryPluginOptions = {}
): PluginFunction<OnboardingDiscoveryPluginConfig | void> => {
  return function onboardingDiscoveryPlugin(
    ctx: Context,
    runtimeConfig?: OnboardingDiscoveryPluginConfig | void
  ) {
    const merged: OnboardingDiscoveryPluginConfig = {
      enabled: true,
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }
    const service = new OnboardingDiscoveryService(ctx, merged)
    ctx.provide(ONBOARDING_DISCOVERY_SERVICE_NAME, service)
    ctx.effect(() => {
      service.stop()
    })
  }
}
