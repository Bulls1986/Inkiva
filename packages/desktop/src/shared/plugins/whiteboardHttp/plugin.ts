import { Service, type Context, type PluginFunction } from '@inkiva/kernel'
import {
  createWhiteboardDocument,
  createWhiteboardLiveLinkAdapter,
  parseWhiteboardFromSvg,
  sanitizeSvgMarkup,
  serializeWhiteboardToSvg,
  snapToGrid,
  WhiteboardCommandStack
} from '@shared/whiteboardHttp/svgWhiteboard'
import {
  executeHttpLiveBlock,
  formatHttpResponseExampleBlock,
  parseHttpLiveBlock,
  redactHttpSecrets,
  validateHttpRequestUrl
} from '@shared/whiteboardHttp/httpLiveBlock'
import type { HttpLiveBlockExecuteOptions, HttpLiveBlockExecuteResult } from '@shared/types/whiteboardHttp'

export const WHITEBOARD_HTTP_PLUGIN_ID = 'inkiva.whiteboard-http'
export const WHITEBOARD_HTTP_SERVICE_NAME = 'whiteboard-http'

export interface WhiteboardHttpPluginConfig {
  enabled?: boolean
  onDispose?: () => void
}

export interface WhiteboardHttpPluginOptions {
  initialConfig?: WhiteboardHttpPluginConfig
}

/**
 * Optional @inkiva/kernel service exposing BL-117 native SVG whiteboard primitives
 * and BL-118 interactive HTTP live block guards. Defaults to `enabled: false`.
 */
export class WhiteboardHttpService extends Service<WhiteboardHttpPluginConfig> {
  private enabled: boolean

  readonly whiteboard = {
    createDocument: createWhiteboardDocument,
    CommandStack: WhiteboardCommandStack,
    serializeSvg: serializeWhiteboardToSvg,
    parseSvg: parseWhiteboardFromSvg,
    sanitizeSvg: sanitizeSvgMarkup,
    snapToGrid,
    liveLinkAdapter: createWhiteboardLiveLinkAdapter()
  }

  readonly http = {
    parseBlock: parseHttpLiveBlock,
    validateUrl: validateHttpRequestUrl,
    redactSecrets: redactHttpSecrets,
    formatResponseBlock: formatHttpResponseExampleBlock,
    executeBlock: async(
      options: Omit<HttpLiveBlockExecuteOptions, 'pluginEnabled'>
    ): Promise<HttpLiveBlockExecuteResult> =>
      executeHttpLiveBlock({
        ...options,
        pluginEnabled: this.enabled
      })
  }

  constructor(ctx: Context, config: WhiteboardHttpPluginConfig = {}) {
    super(ctx, WHITEBOARD_HTTP_SERVICE_NAME, config)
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
 * Create a clean-disposing @inkiva/kernel plugin for Wave 9E features.
 */
export function createWhiteboardHttpPlugin(
  options: WhiteboardHttpPluginOptions = {}
): PluginFunction<WhiteboardHttpPluginConfig> {
  const apply = (ctx: Context, runtimeConfig?: WhiteboardHttpPluginConfig): void => {
    const merged: WhiteboardHttpPluginConfig = {
      enabled: false,
      ...options.initialConfig,
      ...runtimeConfig
    }
    ctx.plugin(WhiteboardHttpService, merged)
  }
  return apply
}
