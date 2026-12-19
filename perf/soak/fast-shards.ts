import {
  mergePerformanceTraceReports,
  type RawPerformanceReport,
  type RawPerformanceShardSource
} from '../gate/trace-input.js'

export const FAST_GATE_SHARDS = ['document', 'tabs', 'diagram', 'memory'] as const
export const FAST_GATE_REQUIRED_GRAPHICS_BACKEND = 'swiftshader' as const

export type FastGateShard = (typeof FAST_GATE_SHARDS)[number]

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
