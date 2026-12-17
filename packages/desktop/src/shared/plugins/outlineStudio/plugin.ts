import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import {
  toPlainCompileManuscriptRequest,
  toPlainGetHeatmapRequest,
  toPlainOutlineTtsSpeakRequest,
  toPlainRecordWritingDeltaRequest,
  type CompileManuscriptRequest,
  type CompileManuscriptResult,
  type GetHeatmapRequest,
  type Heatmap12WeekMatrix,
  type OutlineStudioAPI,
  type OutlineTtsCapabilityResult,
  type OutlineTtsSpeakRequest,
  type OutlineTtsSpeakResult,
  type RecordWritingDeltaRequest
} from '@shared/types/outlineStudio'

export const OUTLINE_STUDIO_PLUGIN_ID = 'inkiva.outline-studio'
export const OUTLINE_STUDIO_SERVICE_NAME = 'outline-studio'

export interface OutlineTtsBridge {
  speak(request: OutlineTtsSpeakRequest): Promise<OutlineTtsSpeakResult>
  stop(): Promise<boolean> | boolean
  checkCapability(): Promise<OutlineTtsCapabilityResult>
}

export interface OutlineStudioPluginConfig {
  enabled?: boolean
  bridge?: OutlineStudioAPI
  ttsBridge?: OutlineTtsBridge
  onDispose?: () => void
}

export interface OutlineStudioPluginOptions {
  initialConfig?: OutlineStudioPluginConfig
}

/**
 * Optional @inkiva/kernel service for Engine 4 Outline Studio & BL-125 Offline TTS.
 * Zero startup scanning, zero child_process probing, zero eager watchers.
 */
export class OutlineStudioService extends Service<OutlineStudioPluginConfig> {
  private enabled: boolean

  constructor(ctx: Context, config: OutlineStudioPluginConfig = {}) {
    super(ctx, OUTLINE_STUDIO_SERVICE_NAME, config)
    this.enabled = Boolean(config.enabled)
  }

  private resolveBridge(): OutlineStudioAPI | undefined {
    if (this.config.bridge) return this.config.bridge
    const g = globalThis as { window?: { outlineStudio?: OutlineStudioAPI } }
    return g.window?.outlineStudio
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(next: boolean): void {
    this.enabled = Boolean(next)
  }

  override stop(): void {
    if (this.config.ttsBridge?.stop) {
      void Promise.resolve(this.config.ttsBridge.stop()).catch(() => undefined)
    } else {
      const bridge = this.resolveBridge()
      if (bridge?.ttsStop) {
        void bridge.ttsStop().catch(() => undefined)
      }
    }
    this.config.onDispose?.()
  }

  async compileManuscript(
    request: CompileManuscriptRequest
  ): Promise<CompileManuscriptResult | null> {
    if (!this.enabled) return null
    const bridge = this.resolveBridge()
    if (!bridge?.compileManuscript) return null
    return await bridge.compileManuscript(toPlainCompileManuscriptRequest(request))
  }

  async recordWritingDelta(
    request: RecordWritingDeltaRequest
  ): Promise<Record<string, number> | null> {
    if (!this.enabled) return null
    const bridge = this.resolveBridge()
    if (!bridge?.recordWritingDelta) return null
    return await bridge.recordWritingDelta(toPlainRecordWritingDeltaRequest(request))
  }

  async getHeatmap(request?: GetHeatmapRequest): Promise<Heatmap12WeekMatrix | null> {
    if (!this.enabled) return null
    const bridge = this.resolveBridge()
    if (!bridge?.getHeatmap) return null
    return await bridge.getHeatmap(toPlainGetHeatmapRequest(request))
  }

  async speak(request: OutlineTtsSpeakRequest): Promise<OutlineTtsSpeakResult> {
    if (!this.enabled) {
      return {
        ok: false,
        status: 'failed',
        engine: 'none',
        durationMs: 0,
        message: 'Outline Studio plugin is disabled'
      }
    }
    const tts = this.config.ttsBridge
    if (tts) {
      return await tts.speak(toPlainOutlineTtsSpeakRequest(request))
    }
    const bridge = this.resolveBridge()
    if (!bridge?.ttsSpeak) {
      return {
        ok: false,
        status: 'cli-missing',
        engine: 'none',
        durationMs: 0,
        message: 'Outline Studio TTS bridge unavailable'
      }
    }
    return await bridge.ttsSpeak(toPlainOutlineTtsSpeakRequest(request))
  }

  async stopSpeech(): Promise<boolean> {
    if (this.config.ttsBridge) {
      return Boolean(await this.config.ttsBridge.stop())
    }
    const bridge = this.resolveBridge()
    return bridge?.ttsStop ? await bridge.ttsStop() : false
  }
}

export const createOutlineStudioPlugin = (
  options: OutlineStudioPluginOptions = {}
): PluginFunction<OutlineStudioPluginConfig | void> => {
  return function outlineStudioPlugin(
    ctx: Context,
    runtimeConfig?: OutlineStudioPluginConfig | void
  ) {
    const merged: OutlineStudioPluginConfig = {
      enabled: false,
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }
    const service = new OutlineStudioService(ctx, merged)
    ctx.provide(OUTLINE_STUDIO_SERVICE_NAME, service)
    ctx.effect(() => {
      service.stop()
    })
  }
}
