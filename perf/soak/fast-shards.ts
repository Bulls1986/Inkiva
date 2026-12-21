import {
  type GateDefinition,
  type PerformanceGateConfig
} from '../gate/contract.js'
import {
  mergePerformanceTraceReports,
  type RawPerformanceReport,
  type RawPerformanceShardSource
} from '../gate/trace-input.js'

export const FAST_GATE_SHARDS = ['document', 'tabs', 'diagram', 'memory'] as const
export const FAST_GATE_REQUIRED_GRAPHICS_BACKEND = 'swiftshader' as const

export type FastGateShard = (typeof FAST_GATE_SHARDS)[number]

export const FAST_GATE_SHARD_METRICS: Record<FastGateShard, readonly string[]> = {
  document: [
    'document.50k.firstScreen',
    'document.50k.editable',
    'core.input.latency',
    'save.50k',
    'save.unchangedByteDrift',
    'search.folder.firstBatch',
    'document.50k.scrollFps',
    'stability.crash',
    'stability.rendererCrash',
    'stability.oom',
    'stability.cpuRunaway',
    'stability.rendererHang'
  ],
  tabs: ['tabs.8.warmSwitch', 'tabs.8.coldSwitch', 'tabs.8.switch', 'tabs.8.freeze'],
  diagram: [
    'diagram.placeholder',
    'diagram.firstScreenSyncRender',
    'image.offscreenRequest',
    'image.offscreenDecode'
  ],
  memory: [
    'memory.heapGrowth50',
    'memory.heapLinearGrowth',
    'memory.coldTabBytes',
    'stability.crash',
    'stability.rendererCrash',
    'stability.oom',
    'stability.cpuRunaway',
    'stability.rendererHang'
  ]
}

/**
 * Only continuous latency and FPS threshold gates are eligible for a single
 * confirmation retry within the same shard. Zero-count, memory, stability, and
 * structural failures never retry.
 */
export const isRetryableContinuousGate = (gate: GateDefinition): boolean => {
  if (gate.enforcement === 'observe') return false
  if (gate.operator === 'eq') return false
  if (gate.metric.startsWith('stability.') || gate.metric.startsWith('memory.')) return false
  return gate.unit === 'ms' || gate.metric === 'document.50k.scrollFps'
}

export const buildShardGateConfig = (
  config: PerformanceGateConfig,
  shard: FastGateShard
): PerformanceGateConfig => {
  const shardMetricSet = new Set<string>(FAST_GATE_SHARD_METRICS[shard])
  const filterGates = (gates: readonly GateDefinition[]): GateDefinition[] =>
    gates.filter((gate) => shardMetricSet.has(gate.metric))
  return {
    schemaVersion: config.schemaVersion,
    minimumSamples: config.minimumSamples,
    levels: {
      P0: { gates: filterGates(config.levels.P0.gates) },
      P1: { gates: filterGates(config.levels.P1.gates) },
      P2: { gates: filterGates(config.levels.P2.gates) },
      P3: { gates: filterGates(config.levels.P3.gates) }
    }
  }
}

const fastGateShardSet = new Set<string>(FAST_GATE_SHARDS)

export const getFastGateShards = (): readonly FastGateShard[] => FAST_GATE_SHARDS

export const parseFastGateShard = (value: string | undefined): FastGateShard | null => {
  const shard = value?.trim()
  if (!shard) return null
  if (!fastGateShardSet.has(shard)) {
    throw new Error(
      'unknown fast gate shard: ' + shard + '; expected ' + FAST_GATE_SHARDS.join(', ')
    )
  }
  return shard as FastGateShard
}

export const mergeFastGateShardReports = (
  reports: readonly unknown[]
): RawPerformanceReport =>
  mergePerformanceTraceReports(reports, {
    requiredShards: FAST_GATE_SHARDS,
    rejectDuplicateTraceIds: true,
    requireConsistentMetadata: true,
    expectedGraphicsBackend: FAST_GATE_REQUIRED_GRAPHICS_BACKEND
  })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const asNonEmptyString = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(label + ' must be a non-empty string')
  }
  return value.trim()
}

export const validateFastGateShardSources = (
  value: unknown,
  expectedSourceCommit?: string
): RawPerformanceShardSource[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('fast performance report shardSources must be a non-empty array')
  }

  const seenShards = new Set<string>()
  const seenTraceIds = new Set<string>()
  const sources: RawPerformanceShardSource[] = []
  let baseline: RawPerformanceShardSource | undefined

  for (const [index, entry] of value.entries()) {
    const label = 'shardSources[' + index + ']'
    if (!isRecord(entry)) {
      throw new Error(label + ' must be an object')
    }
    const shard = asNonEmptyString(entry.shard, label + '.shard')
    if (!fastGateShardSet.has(shard)) {
      throw new Error(
        'unexpected shard in shardSources: ' + shard + '; expected ' + FAST_GATE_SHARDS.join(', ')
      )
    }
    if (seenShards.has(shard)) {
      throw new Error('duplicate shard in shardSources: ' + shard)
    }
    const sourceCommit = asNonEmptyString(entry.sourceCommit, label + '.sourceCommit')
    const electronVersion = asNonEmptyString(entry.electronVersion, label + '.electronVersion')
    const graphicsBackend = asNonEmptyString(entry.graphicsBackend, label + '.graphicsBackend')
    const runner = asNonEmptyString(entry.runner, label + '.runner')

    if (graphicsBackend !== FAST_GATE_REQUIRED_GRAPHICS_BACKEND) {
      throw new Error(
        'shard ' +
          shard +
          ' graphicsBackend mismatch: expected ' +
          FAST_GATE_REQUIRED_GRAPHICS_BACKEND +
          ', got ' +
          graphicsBackend
      )
    }
    if (expectedSourceCommit && sourceCommit !== expectedSourceCommit) {
      throw new Error(
        'shard ' +
          shard +
          ' sourceCommit mismatch: expected ' +
          expectedSourceCommit +
          ', got ' +
          sourceCommit
      )
    }
    if (!Array.isArray(entry.traceIds) || entry.traceIds.length === 0) {
      throw new Error(label + '.traceIds must be a non-empty array')
    }
    const traceIds: string[] = []
    for (const [traceIndex, rawTraceId] of entry.traceIds.entries()) {
      const traceId = asNonEmptyString(rawTraceId, label + '.traceIds[' + traceIndex + ']')
      if (seenTraceIds.has(traceId)) {
        throw new Error('duplicate traceId across shardSources: ' + traceId)
      }
      seenTraceIds.add(traceId)
      traceIds.push(traceId)
    }

    const source: RawPerformanceShardSource = {
      shard,
      sourceCommit,
      electronVersion,
      graphicsBackend,
      runner,
      traceIds
    }
    if (baseline === undefined) {
      baseline = source
    } else {
      for (const field of [
        'sourceCommit',
        'electronVersion',
        'graphicsBackend',
        'runner'
      ] as const) {
        if (source[field] !== baseline[field]) {
          throw new Error(
            'shardSources metadata mismatch for ' +
              field +
              ': shard ' +
              shard +
              ' has ' +
              source[field] +
              ', expected ' +
              baseline[field]
          )
        }
      }
    }
    seenShards.add(shard)
    sources.push(source)
  }

  const missing = FAST_GATE_SHARDS.filter((shard) => !seenShards.has(shard))
  if (missing.length > 0) {
    throw new Error('missing required shard sources: ' + missing.join(', '))
  }
  return sources
}
