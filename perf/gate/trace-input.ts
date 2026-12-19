import { readFileSync } from 'node:fs'

const SCHEMA_VERSION = 1

interface RawTrace {
  schemaVersion: typeof SCHEMA_VERSION
  traceId: string
  process: 'main' | 'renderer'
  startedAtEpochMs: number
  timeOriginEpochMs: number
  events: unknown[]
}

export interface RawPerformanceShardMetadata {
  shard: string
  sourceCommit: string
  electronVersion: string
  graphicsBackend: string
  runner: string
}

export interface RawPerformanceShardSource extends RawPerformanceShardMetadata {
  traceIds: string[]
}

export interface RawPerformanceReport {
  schemaVersion: typeof SCHEMA_VERSION
  generatedAtEpochMs: number
  traces: RawTrace[]
  shardMetadata?: RawPerformanceShardMetadata
  shardSources?: RawPerformanceShardSource[]
}

export interface MergePerformanceTraceReportsOptions {
  rejectDuplicateTraceIds?: boolean
  requiredShards?: readonly string[]
  expectedGraphicsBackend?: string
  requireConsistentMetadata?: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const asFiniteNumber = (value: unknown, label: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(label + ' must be a finite number')
  }
  return value
}

const asNonEmptyString = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(label + ' must be a non-empty string')
  }
  return value.trim()
}

const normalizeShardMetadata = (
  value: unknown,
  label: string
): RawPerformanceShardMetadata => {
  if (!isRecord(value)) {
    throw new Error(label + ' must be an object')
  }
  return {
    shard: asNonEmptyString(value.shard, label + '.shard'),
    sourceCommit: asNonEmptyString(value.sourceCommit, label + '.sourceCommit'),
    electronVersion: asNonEmptyString(value.electronVersion, label + '.electronVersion'),
    graphicsBackend: asNonEmptyString(value.graphicsBackend, label + '.graphicsBackend'),
    runner: asNonEmptyString(value.runner, label + '.runner')
  }
}

const normalizeReport = (value: unknown, reportIndex: number): RawPerformanceReport => {
  if (!isRecord(value)) {
    throw new Error('performance trace report ' + reportIndex + ' must be an object')
  }
  if (value.schemaVersion !== SCHEMA_VERSION) {
    throw new Error('performance trace report ' + reportIndex + ' has unsupported schemaVersion')
  }
  const generatedAtEpochMs = asFiniteNumber(
    value.generatedAtEpochMs,
    'performance trace report ' + reportIndex + '.generatedAtEpochMs'
  )
  if (!Array.isArray(value.traces)) {
    throw new Error('performance trace report ' + reportIndex + '.traces must be an array')
  }

  const traces: RawTrace[] = []
  for (const [traceIndex, candidate] of value.traces.entries()) {
    if (!isRecord(candidate)) {
      throw new Error('performance trace ' + reportIndex + '/' + traceIndex + ' must be an object')
    }
    if (candidate.schemaVersion !== SCHEMA_VERSION) {
      throw new Error(
        'performance trace ' + reportIndex + '/' + traceIndex + ' has unsupported schemaVersion'
      )
    }
    if (
      typeof candidate.traceId !== 'string' ||
      candidate.traceId.trim() === '' ||
      typeof candidate.process !== 'string' ||
      (candidate.process !== 'main' && candidate.process !== 'renderer')
    ) {
      throw new Error('performance trace ' + reportIndex + '/' + traceIndex + ' has invalid identity')
    }
    if (!Array.isArray(candidate.events)) {
      throw new Error(
        'performance trace ' + reportIndex + '/' + traceIndex + '.events must be an array'
      )
    }
    traces.push({
      schemaVersion: SCHEMA_VERSION,
      traceId: candidate.traceId,
      process: candidate.process,
      startedAtEpochMs: asFiniteNumber(
        candidate.startedAtEpochMs,
        'performance trace ' + reportIndex + '/' + traceIndex + '.startedAtEpochMs'
      ),
      timeOriginEpochMs: asFiniteNumber(
        candidate.timeOriginEpochMs,
        'performance trace ' + reportIndex + '/' + traceIndex + '.timeOriginEpochMs'
      ),
      events: [...candidate.events]
    })
  }

  const shardMetadata =
    value.shardMetadata === undefined
      ? undefined
      : normalizeShardMetadata(
        value.shardMetadata,
        'performance trace report ' + reportIndex + '.shardMetadata'
      )

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAtEpochMs,
    traces,
    ...(shardMetadata === undefined ? {} : { shardMetadata })
  }
}

export const mergePerformanceTraceReports = (
  reports: readonly unknown[],
  options: MergePerformanceTraceReportsOptions = {}
): RawPerformanceReport => {
  if (reports.length === 0) {
    throw new Error('at least one trace report is required')
  }

  const requiredShards = options.requiredShards
  const requireMetadata =
    requiredShards !== undefined ||
    options.requireConsistentMetadata === true ||
    options.expectedGraphicsBackend !== undefined
  const requiredShardSet = requiredShards ? new Set(requiredShards) : undefined
  const seenShards = new Set<string>()
  const shardSources: RawPerformanceShardSource[] = []
  let baselineMetadata: RawPerformanceShardMetadata | undefined

  const traces = new Map<string, RawTrace>()
  let generatedAtEpochMs = 0

  for (const [reportIndex, value] of reports.entries()) {
    const report = normalizeReport(value, reportIndex)
    generatedAtEpochMs = Math.max(generatedAtEpochMs, report.generatedAtEpochMs)

    if (report.traces.length === 0 && requiredShards !== undefined) {
      throw new Error('performance trace report ' + reportIndex + ' must contain at least one trace')
    }

    if (requireMetadata) {
      const metadata = report.shardMetadata
      if (metadata === undefined) {
        throw new Error('performance trace report ' + reportIndex + '.shardMetadata is required')
      }
      if (requiredShardSet !== undefined && requiredShards !== undefined) {
        if (!requiredShardSet.has(metadata.shard)) {
          throw new Error(
            'unexpected shard report: ' +
              metadata.shard +
              '; expected ' +
              requiredShards.join(', ')
          )
        }
        if (seenShards.has(metadata.shard)) {
          throw new Error('duplicate shard report: ' + metadata.shard)
        }
      }
      if (
        options.expectedGraphicsBackend !== undefined &&
        metadata.graphicsBackend !== options.expectedGraphicsBackend
      ) {
        throw new Error(
          'shard ' +
            metadata.shard +
            ' graphicsBackend mismatch: expected ' +
            options.expectedGraphicsBackend +
            ', got ' +
            metadata.graphicsBackend
        )
      }
      if (options.requireConsistentMetadata === true || requiredShards !== undefined) {
        if (baselineMetadata === undefined) {
          baselineMetadata = metadata
        } else {
          for (const field of [
            'sourceCommit',
            'electronVersion',
            'graphicsBackend',
            'runner'
          ] as const) {
            if (metadata[field] !== baselineMetadata[field]) {
              throw new Error(
                'shard metadata mismatch for ' +
                  field +
                  ': shard ' +
                  metadata.shard +
                  ' has ' +
                  metadata[field] +
                  ', expected ' +
                  baselineMetadata[field]
              )
            }
          }
        }
      }
      seenShards.add(metadata.shard)
      shardSources.push({
        ...metadata,
        traceIds: report.traces.map((trace) => trace.traceId)
      })
    }

    for (const trace of report.traces) {
      const existing = traces.get(trace.traceId)
      if (existing === undefined) {
        traces.set(trace.traceId, {
          ...trace,
          events: [...trace.events]
        })
        continue
      }
      if (options.rejectDuplicateTraceIds === true) {
        throw new Error('duplicate traceId across shard reports: ' + trace.traceId)
      }
      if (existing.process !== trace.process) {
        throw new Error('trace ' + trace.traceId + ' changed process across reports')
      }
      existing.events.push(...trace.events)
    }
  }

  if (requiredShards !== undefined) {
    const missing = requiredShards.filter((shard) => !seenShards.has(shard))
    if (missing.length > 0) {
      throw new Error('missing required shard reports: ' + missing.join(', '))
    }
  }

  if (traces.size === 0) {
    throw new Error('trace reports must contain at least one trace')
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAtEpochMs,
    traces: [...traces.values()],
    ...(requireMetadata ? { shardSources } : {})
  }
}

export const readAndMergePerformanceTraceReports = (
  paths: readonly string[],
  options?: MergePerformanceTraceReportsOptions
): RawPerformanceReport => {
  if (paths.length === 0) {
    throw new Error('at least one trace report path is required')
  }

  const reports = paths.map((filePath) => {
    let content: string
    try {
      content = readFileSync(filePath, 'utf8')
    } catch (error) {
      throw new Error(
        'could not read performance trace report ' +
          filePath +
          ': ' +
          (error instanceof Error ? error.message : String(error)),
        { cause: error }
      )
    }
    try {
      return JSON.parse(content) as unknown
    } catch (error) {
      throw new Error(
        'could not parse performance trace report ' +
          filePath +
          ': ' +
          (error instanceof Error ? error.message : String(error)),
        { cause: error }
      )
    }
  })

  return mergePerformanceTraceReports(reports, options)
}
