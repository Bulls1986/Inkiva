import DOMPurify from 'dompurify'
import type { Context, PluginFunction } from '@inkiva/kernel'
import type {
  DiagramCliProbeRequest,
  DiagramCliProbeResult,
  DiagramCliRenderRequest,
  DiagramCliRenderResponse,
  ExternalDiagramCliType
} from '@shared/types/diagramCli'

export const DIAGRAM_CLI_SERVICE_NAME = 'diagram-cli'

export interface DiagramCliBridge {
  probe(request: DiagramCliProbeRequest): Promise<DiagramCliProbeResult>
  render(request: DiagramCliRenderRequest): Promise<DiagramCliRenderResponse>
}

export interface DiagramCliPluginConfig {
  bridge?: DiagramCliBridge
  isOffline?: () => boolean
  hasPlantumlServer?: () => boolean
}

export type ExternalDiagramOutcome =
  | { status: 'ok'; svg: string; cached: boolean; executablePath: string | null }
  | {
    status: 'cli-missing'
    cli: ExternalDiagramCliType
    installUrl: string
    message: string
  }
  | {
    status: 'compile-error'
    cli: ExternalDiagramCliType
    message: string
    stderr: string
    stderrTruncated: boolean
  }
  | { status: 'fallback-remote' }

export function sanitizeDiagramSvg(rawSvg: string): string {
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: {
      svg: true,
      svgFilters: true
    },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['contenteditable'],
    ALLOW_DATA_ATTR: false,
    RETURN_TRUSTED_TYPE: false
  }) as unknown as string
}

export interface DiagramCliService {
  probeCli(type: ExternalDiagramCliType, refresh?: boolean): Promise<DiagramCliProbeResult | null>
  renderExternal(request: {
    type: ExternalDiagramCliType
    source: string
    refreshProbe?: boolean
  }): Promise<ExternalDiagramOutcome>
}

export const diagramCliPlugin: PluginFunction<DiagramCliPluginConfig> = (
  ctx: Context,
  config: DiagramCliPluginConfig = {}
) => {
  const resolveBridge = (): DiagramCliBridge | undefined =>
    config.bridge ?? (typeof window !== 'undefined' ? window.diagramCli : undefined)

  const service: DiagramCliService = {
    async probeCli(type, refresh = false) {
      const bridge = resolveBridge()
      if (!bridge?.probe) return null
      return await bridge.probe({ type, refresh })
    },

    async renderExternal(request) {
      const bridge = resolveBridge()
      if (!bridge?.render) {
        if (request.type === 'plantuml' && !config.isOffline?.() && config.hasPlantumlServer?.()) {
          return { status: 'fallback-remote' }
        }
        return {
          status: 'cli-missing',
          cli: request.type,
          installUrl:
            request.type === 'd2'
              ? 'https://d2lang.com/tour/install'
              : request.type === 'typst'
                ? 'https://typst.app/open-source/#download'
                : 'https://plantuml.com/starting',
          message: ''
        }
      }

      const rawResponse = await bridge.render({
        type: String(request.type) as ExternalDiagramCliType,
        source: String(request.source),
        refreshProbe: Boolean(request.refreshProbe)
      })

      if (rawResponse.status === 'ok') {
        return {
          status: 'ok',
          svg: sanitizeDiagramSvg(rawResponse.svg),
          cached: Boolean(rawResponse.cached),
          executablePath: rawResponse.executablePath ?? null
        }
      }

      if (rawResponse.status === 'cli-missing') {
        // Keep remote PlantUML fallback active unless offline mode is on, no server is configured,
        // or the user explicitly clicked Re-check expecting local CLI resolution.
        if (
          request.type === 'plantuml' &&
          !request.refreshProbe &&
          !config.isOffline?.() &&
          config.hasPlantumlServer?.()
        ) {
          return { status: 'fallback-remote' }
        }
        return {
          status: 'cli-missing',
          cli: rawResponse.cli,
          installUrl: rawResponse.installUrl,
          message: rawResponse.message
        }
      }

      return {
        status: 'compile-error',
        cli: rawResponse.cli,
        message: rawResponse.message,
        stderr: rawResponse.stderr,
        stderrTruncated: Boolean(rawResponse.stderrTruncated)
      }
    }
  }

  return ctx.provide(DIAGRAM_CLI_SERVICE_NAME, service)
}
