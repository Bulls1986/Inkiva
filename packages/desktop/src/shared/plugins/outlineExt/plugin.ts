import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import {
  buildBilingualSyncMap,
  extractBilingualSegments,
  mapLeftLineToRight,
  mapRightLineToLeft
} from '@shared/outlineExt/bilingualSync'
import {
  FocusCockpitStateMachine,
  validateAmbientNoiseSettings
} from '@shared/outlineExt/focusCockpit'
import {
  detectDocSiteFramework,
  parseDocSiteCompatPreview
} from '@shared/outlineExt/docSiteCompat'

export const OUTLINE_EXT_PLUGIN_ID = 'inkiva.outline-ext'
export const OUTLINE_EXT_SERVICE_NAME = 'outline-ext'

export interface OutlineExtPluginConfig {
  enabled?: boolean
  onDispose?: () => void
}

export interface OutlineExtPluginOptions {
  initialConfig?: OutlineExtPluginConfig
}

/**
 * Optional @inkiva/kernel service exposing BL-124 bilingual sync, BL-126 Focus Cockpit state machine,
 * and BL-127 read-only static site preview compatibility. Defaults to `enabled: false`.
 */
export class OutlineExtService extends Service<OutlineExtPluginConfig> {
  private enabled: boolean

  readonly bilingualSync = {
    extractSegments: extractBilingualSegments,
    buildSyncMap: buildBilingualSyncMap,
    mapLeftLineToRight,
    mapRightLineToLeft
  }

  readonly focusCockpit = {
    StateMachine: FocusCockpitStateMachine,
    validateAmbientNoise: validateAmbientNoiseSettings
  }

  readonly docSiteCompat = {
    detectFramework: detectDocSiteFramework,
    parsePreview: parseDocSiteCompatPreview
  }

  constructor(ctx: Context, config: OutlineExtPluginConfig = {}) {
    super(ctx, OUTLINE_EXT_SERVICE_NAME, config)
    this.enabled = Boolean(config.enabled)
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(next: boolean): void {
    this.enabled = Boolean(next)
  }

  override stop(): void {
    this.config.onDispose?.()
  }
}

/**
 * Create a clean-disposing @inkiva/kernel plugin for Wave 10D Engine 4 extensions.
 */
export function createOutlineExtPlugin(
  options: OutlineExtPluginOptions = {}
): PluginFunction<OutlineExtPluginConfig> {
  const apply = (ctx: Context, runtimeConfig?: OutlineExtPluginConfig): void => {
    const merged: OutlineExtPluginConfig = {
      enabled: false,
      ...options.initialConfig,
      ...runtimeConfig
    }
    ctx.plugin(OutlineExtService, merged)
  }
  return apply
}
