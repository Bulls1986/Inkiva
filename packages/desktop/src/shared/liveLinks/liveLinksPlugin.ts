import type { Context } from '@inkiva/kernel'
import type {
  CodeFenceMetadata,
  LiveLinkAdapter,
  LiveLinkAdapterKind,
  LiveLinkRegistry,
  SourceLineReference,
  SvgChartSpec
} from '@shared/types/liveLinks'
import { generateLightweightSvgChart } from './tableStatsAndSvg'
import { extractSourceLines } from './sourceSnippet'
import { parseCodeFenceMetadata } from './codeFenceMeta'
import { queryCsvMetric, queryJsonMetricSafe } from './metricBinding'

export const LIVE_LINKS_SERVICE_NAME = 'liveLinks'

export interface LiveLinksPluginOptions {
  registry?: LiveLinkRegistry
}

export interface LiveLinksService {
  readonly registry: LiveLinkRegistry
}

export const createLiveLinkRegistry = (): LiveLinkRegistry => {
  const adapters = new Map<string, LiveLinkAdapter>()

  return {
    register<TInput, TOutput>(adapter: LiveLinkAdapter<TInput, TOutput>): () => void {
      adapters.set(adapter.id, adapter as LiveLinkAdapter)
      return () => {
        if (adapters.get(adapter.id) === adapter) {
          adapters.delete(adapter.id)
        }
      }
    },

    unregister(id: string): boolean {
      return adapters.delete(id)
    },

    get(id: string): LiveLinkAdapter | undefined {
      return adapters.get(id)
    },

    listByKind(kind: LiveLinkAdapterKind): LiveLinkAdapter[] {
      return Array.from(adapters.values()).filter((a) => a.kind === kind)
    },

    list(): LiveLinkAdapter[] {
      return Array.from(adapters.values())
    }
  }
}

/**
 * Optional @inkiva/kernel plugin registering Engine 2 Live Link parsers & renderers
 * on demand without adding startup cost when unused.
 */
export function liveLinksPlugin(ctx: Context, options: LiveLinksPluginOptions = {}): void {
  const registry = options.registry ?? createLiveLinkRegistry()

  const disposers: Array<() => void> = [
    registry.register<SvgChartSpec, string>({
      id: 'live-links:table-svg',
      kind: 'table-csv',
      render: (spec) => generateLightweightSvgChart(spec)
    }),
    registry.register<
      { sourceContent: string; ref: Pick<SourceLineReference, 'relativePath' | 'startLine' | 'endLine'> },
      ReturnType<typeof extractSourceLines>
    >({
      id: 'live-links:source-lines',
      kind: 'source-lines',
      render: ({ sourceContent, ref }) => extractSourceLines(sourceContent, ref)
    }),
    registry.register<string, CodeFenceMetadata>({
      id: 'live-links:code-fence-meta',
      kind: 'code-fence',
      render: (infoString) => parseCodeFenceMetadata(infoString)
    }),
    registry.register<{ jsonRaw: string; pointer: string }, ReturnType<typeof queryJsonMetricSafe>>({
      id: 'live-links:metric-json',
      kind: 'metric-json',
      render: ({ jsonRaw, pointer }) => queryJsonMetricSafe(jsonRaw, pointer)
    }),
    registry.register<{ csvRaw: string; pointer: string }, ReturnType<typeof queryCsvMetric>>({
      id: 'live-links:metric-csv',
      kind: 'metric-csv',
      render: ({ csvRaw, pointer }) => queryCsvMetric(csvRaw, pointer)
    })
  ]

  ctx.provide(LIVE_LINKS_SERVICE_NAME, { registry } satisfies LiveLinksService)
  ctx.effect(() => {
    for (const dispose of disposers) {
      dispose()
    }
  })
}
