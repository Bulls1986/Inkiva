import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import {
  toPlainLocalHookRunRequest,
  type LocalHookRunRequest,
  type LocalHookRunResult,
  type PreflightExtAPI,
  type TrustedHookDirEntry
} from '@shared/types/preflightExt'

export const LOCAL_HOOKS_PLUGIN_ID = 'inkiva.local-hooks'
export const LOCAL_HOOKS_SERVICE_NAME = 'local-hooks'

export interface LocalHooksPluginConfig {
  enabled?: boolean
  bridge?: Pick<PreflightExtAPI, 'runLocalHook' | 'listTrustedHookDirs' | 'trustHookDir' | 'revokeHookDir'>
  onDispose?: () => void
}

export interface LocalHooksPluginOptions {
  initialConfig?: LocalHooksPluginConfig
}

const DISABLED_HOOK_RESULT: LocalHookRunResult = {
  ok: false,
  stdout: '',
  stderr: '',
  exitCode: null,
  durationMs: 0,
  errorCode: 'HOOKS_DISABLED',
  message: 'Local automation hooks plugin is disabled'
}

/**
 * Optional @inkiva/kernel service for BL-131 zero-blocking local automation hooks.
 * Disabled by default; performs zero startup file scans or child_process probing.
 */
export class LocalHooksService extends Service<LocalHooksPluginConfig> {
  private enabled: boolean

  constructor(ctx: Context, config: LocalHooksPluginConfig = {}) {
    super(ctx, LOCAL_HOOKS_SERVICE_NAME, config)
    this.enabled = Boolean(config.enabled)
  }

  private resolveBridge():
    | Pick<PreflightExtAPI, 'runLocalHook' | 'listTrustedHookDirs' | 'trustHookDir' | 'revokeHookDir'>
    | undefined {
    if (this.config.bridge) return this.config.bridge
    const g = globalThis as { window?: { preflightExt?: PreflightExtAPI } }
    return g.window?.preflightExt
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

  async listTrustedDirs(): Promise<TrustedHookDirEntry[]> {
    const bridge = this.resolveBridge()
    if (!bridge?.listTrustedHookDirs) return []
    return await bridge.listTrustedHookDirs()
  }

  async trustDir(): Promise<{ ok: boolean; entry?: TrustedHookDirEntry; error?: string }> {
    const bridge = this.resolveBridge()
    if (!bridge?.trustHookDir) {
      return { ok: false, error: 'Local hooks bridge unavailable' }
    }
    return await bridge.trustHookDir()
  }

  async revokeDir(dirPath?: string | null): Promise<boolean> {
    const bridge = this.resolveBridge()
    if (!bridge?.revokeHookDir) return false
    return await bridge.revokeHookDir(dirPath ?? null)
  }

  async runHook(request: LocalHookRunRequest): Promise<LocalHookRunResult> {
    if (!this.enabled) {
      return { ...DISABLED_HOOK_RESULT }
    }
    const bridge = this.resolveBridge()
    if (!bridge?.runLocalHook) {
      return {
        ...DISABLED_HOOK_RESULT,
        errorCode: 'UNKNOWN',
        message: 'Local hooks IPC bridge unavailable'
      }
    }
    return await bridge.runLocalHook(toPlainLocalHookRunRequest(request))
  }
}

export const createLocalHooksPlugin = (
  options: LocalHooksPluginOptions = {}
): PluginFunction<LocalHooksPluginConfig | void> => {
  return function localHooksPlugin(ctx: Context, runtimeConfig?: LocalHooksPluginConfig | void) {
    const mergedConfig: LocalHooksPluginConfig = {
      enabled: false,
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }
    const service = new LocalHooksService(ctx, mergedConfig)
    ctx.provide(LOCAL_HOOKS_SERVICE_NAME, service)
    ctx.effect(() => {
      service.stop()
    })
  }
}
