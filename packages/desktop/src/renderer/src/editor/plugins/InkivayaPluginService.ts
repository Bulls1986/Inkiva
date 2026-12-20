import { Service, type Context, type Disposer } from '@inkiva/kernel'
import type {
  BlockExtensionHook,
  EditorCommandSpec,
  HighlightDecorationProvider,
  InkivayaExtensionHost,
  KeymapBindingSpec,
  NodeViewProvider
} from '@inkiva/inkivaya'

export const INKIVAYA_SERVICE_NAME = 'inkivaya'

export interface InkivayaPluginServiceConfig {
  readonly host: InkivayaExtensionHost
}

/**
 * Cordis-like `@inkiva/kernel` Service bridging `InkivayaEditor` extension points
 * with plugin `EffectScope`. Every registration attaches its disposer to
 * `callerCtx.effect(...)` so `fork.dispose()` cleans up in strict LIFO order.
 */
export class InkivayaPluginService extends Service<InkivayaPluginServiceConfig> {
  static readonly serviceName = INKIVAYA_SERVICE_NAME

  constructor(ctx: Context, config: InkivayaPluginServiceConfig) {
    super(ctx, INKIVAYA_SERVICE_NAME, config)
  }

  private get host(): InkivayaExtensionHost {
    return this.config.host
  }

  registerCommand(callerCtx: Context, spec: EditorCommandSpec): Disposer {
    return callerCtx.effect(this.host.registerCommand(spec))
  }

  registerKeymap(callerCtx: Context, spec: KeymapBindingSpec): Disposer {
    return callerCtx.effect(this.host.registerKeymap(spec))
  }

  registerNodeView(callerCtx: Context, provider: NodeViewProvider): Disposer {
    return callerCtx.effect(this.host.registerNodeView(provider))
  }

  registerHighlightProvider(
    callerCtx: Context,
    provider: HighlightDecorationProvider
  ): Disposer {
    return callerCtx.effect(this.host.registerHighlightProvider(provider))
  }

  registerBlockExtension(callerCtx: Context, hook: BlockExtensionHook): Disposer {
    return callerCtx.effect(this.host.registerBlockExtension(hook))
  }

  executeCommand(commandId: string, args?: unknown): boolean {
    return this.host.executeCommand(commandId, args)
  }
}
