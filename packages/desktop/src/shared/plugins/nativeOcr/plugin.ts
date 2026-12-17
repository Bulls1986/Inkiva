import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import {
  toPlainNativeOcrRecognizeRequest,
  type NativeOcrAPI,
  type NativeOcrCapabilityResult,
  type NativeOcrRecognizeRequest,
  type NativeOcrRecognizeResult
} from '@shared/types/nativeOcr'

export const NATIVE_OCR_PLUGIN_ID = 'inkiva.native-ocr'
export const NATIVE_OCR_SERVICE_NAME = 'native-ocr'

export interface NativeOcrPluginConfig {
  enabled?: boolean
  bridge?: NativeOcrAPI
  onDispose?: () => void
}

export interface NativeOcrPluginOptions {
  initialConfig?: NativeOcrPluginConfig
}

const DISABLED_RESULT: NativeOcrRecognizeResult = {
  ok: false,
  status: 'failed',
  engine: 'none',
  text: '',
  lines: [],
  confidence: null,
  languageUsed: null,
  targetPath: null,
  durationMs: 0,
  message: 'Native OCR plugin is disabled'
}

/**
 * Optional @inkiva/kernel service wrapping 100% offline OS native OCR.
 * Performs zero child_process probing or file scanning on start().
 */
export class NativeOcrService extends Service<NativeOcrPluginConfig> {
  private enabled: boolean

  constructor(ctx: Context, config: NativeOcrPluginConfig = {}) {
    super(ctx, NATIVE_OCR_SERVICE_NAME, config)
    this.enabled = Boolean(config.enabled)
  }

  private resolveBridge(): NativeOcrAPI | undefined {
    if (this.config.bridge) return this.config.bridge
    const g = globalThis as { window?: { nativeOcr?: NativeOcrAPI } }
    return g.window?.nativeOcr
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

  async checkCapability(): Promise<NativeOcrCapabilityResult> {
    if (!this.enabled) {
      return {
        available: false,
        platform: 'unknown',
        engine: 'none',
        executablePath: null,
        status: 'unsupported-platform'
      }
    }
    const bridge = this.resolveBridge()
    if (!bridge?.checkCapability) {
      return {
        available: false,
        platform: 'unknown',
        engine: 'none',
        executablePath: null,
        status: 'cli-missing'
      }
    }
    return await bridge.checkCapability()
  }

  async recognizeImage(request: NativeOcrRecognizeRequest): Promise<NativeOcrRecognizeResult> {
    if (!this.enabled) {
      return { ...DISABLED_RESULT }
    }
    const bridge = this.resolveBridge()
    if (!bridge?.recognizeImage) {
      return {
        ...DISABLED_RESULT,
        status: 'cli-missing',
        message: 'Native OCR IPC bridge unavailable'
      }
    }
    return await bridge.recognizeImage(toPlainNativeOcrRecognizeRequest(request))
  }
}

/**
 * Factory creating an isolated @inkiva/kernel plugin for BL-109 Native OCR.
 */
export const createNativeOcrPlugin = (
  options: NativeOcrPluginOptions = {}
): PluginFunction<NativeOcrPluginConfig | void> => {
  return function nativeOcrPlugin(ctx: Context, runtimeConfig?: NativeOcrPluginConfig | void) {
    const mergedConfig: NativeOcrPluginConfig = {
      enabled: false,
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }
    const service = new NativeOcrService(ctx, mergedConfig)
    ctx.provide(NATIVE_OCR_SERVICE_NAME, service)
    ctx.effect(() => {
      service.stop()
    })
  }
}
