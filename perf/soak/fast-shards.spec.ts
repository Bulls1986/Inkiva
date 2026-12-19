import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  FAST_GATE_REQUIRED_METRICS,
  getRequiredFastSampleCount
} from './fast-policy.js'
import {
  FAST_GATE_REQUIRED_GRAPHICS_BACKEND,
  FAST_GATE_SHARDS,
  mergeFastGateShardReports,
  parseFastGateShard
} from './fast-shards.js'
import { runFastPerformanceGateCli } from './fast-runner.js'

const BASE_COMMIT = '0123456789abcdef0123456789abcdef01234567'
const BASE_ELECTRON = '45.6.1'
const BASE_RUNNER = 'linux/x64'

const shardMeta = (
  shard: string,
  overrides: Partial<{
    sourceCommit: string
    electronVersion: string
    graphicsBackend: string
    runner: string
  }> = {}
) => ({
  shard,
  sourceCommit: overrides.sourceCommit ?? BASE_COMMIT,
  electronVersion: overrides.electronVersion ?? BASE_ELECTRON,
  graphicsBackend: overrides.graphicsBackend ?? FAST_GATE_REQUIRED_GRAPHICS_BACKEND,
  runner: overrides.runner ?? BASE_RUNNER
})

const metricUnit = (metric: string): 'ms' | 'count' | 'ratio' => {
  if (metric === 'memory.heapLinearGrowth') return 'count'
  if (metric === 'memory.heapGrowth50') return 'ratio'
  if (
    metric.startsWith('stability.') ||
    metric === 'tabs.8.freeze' ||
    metric === 'document.50k.scrollFps' ||
    metric === 'diagram.firstScreenSyncRender' ||
    metric.startsWith('image.')
  ) {
    return 'count'
  }
  return 'ms'
}

const passingValue = (metric: string): number => {
  if (metric === 'document.50k.scrollFps') return 55
  if (
    metric.startsWith('stability.') ||
    metric.startsWith('image.') ||
    metric === 'diagram.firstScreenSyncRender' ||
    metric === 'tabs.8.freeze'
  ) {
    return 0
  }
  if (metric === 'memory.heapGrowth50') return 0.1
  if (metric === 'memory.heapLinearGrowth') return 0
  return 1
}

const metricsByShard = (shard: string): readonly string[] => {
  if (shard === 'document') {
    return [
      'document.50k.firstScreen',
      'document.50k.editable',
      'core.input.latency',
      'save.50k',
      'search.folder.firstBatch',
      'document.50k.scrollFps'
    ]
  }
  if (shard === 'tabs') {
    return ['tabs.8.warmSwitch', 'tabs.8.coldSwitch', 'tabs.8.switch', 'tabs.8.freeze']
  }
  if (shard === 'diagram') {
    return [
      'diagram.placeholder',
      'diagram.firstScreenSyncRender',
      'image.offscreenRequest',
      'image.offscreenDecode'
    ]
  }
  return [
    'memory.heapGrowth50',
    'memory.heapLinearGrowth',
    'stability.crash',
    'stability.rendererCrash',
    'stability.oom',
    'stability.cpuRunaway',
    'stability.rendererHang'
  ]
}

const shardReport = (
  shard: string,
  options: {
    traceId?: string
    metrics?: readonly string[]
    metadata?: Partial<{
      sourceCommit: string
      electronVersion: string
      graphicsBackend: string
      runner: string
    }>
    omitMetadata?: boolean
  } = {}
) => {
  const metrics = options.metrics ?? metricsByShard(shard)
  return {
    schemaVersion: 1,
    generatedAtEpochMs: 100,
    ...(options.omitMetadata ? {} : { shardMetadata: shardMeta(shard, options.metadata) }),
    traces: [
      {
        schemaVersion: 1,
        traceId: options.traceId ?? `trace-${shard}`,
        process: 'renderer',
        startedAtEpochMs: 10,
        timeOriginEpochMs: 10,
        events: metrics.flatMap((metric) =>
          Array.from({ length: getRequiredFastSampleCount(metric) }, (_, index) => ({
            name: 'metric_sample',
            metadata: {
              metric,
              unit: metricUnit(metric),
              value: passingValue(metric)
            },
            timestampEpochMs: index
          }))
        )
      }
    ]
  }
}

const allFourShardReports = () => FAST_GATE_SHARDS.map((shard) => shardReport(shard))

test('declares the 4 required fast-gate shards and swiftshader backend', () => {
  assert.deepEqual(FAST_GATE_SHARDS, ['document', 'tabs', 'diagram', 'memory'])
  assert.equal(FAST_GATE_REQUIRED_GRAPHICS_BACKEND, 'swiftshader')
  assert.equal(parseFastGateShard(undefined), null)
  assert.equal(parseFastGateShard('diagram'), 'diagram')
  assert.throws(() => parseFastGateShard('unknown-shard'), /unknown fast gate shard/i)
})

test('merges all 4 shards and preserves shard source metadata', () => {
  const merged = mergeFastGateShardReports(allFourShardReports())

  assert.equal(merged.traces.length, 4)
  assert.deepEqual(
    merged.shardSources?.map((source) => ({
      shard: source.shard,
      sourceCommit: source.sourceCommit,
      electronVersion: source.electronVersion,
      graphicsBackend: source.graphicsBackend,
      runner: source.runner,
      traceIds: source.traceIds
    })),
    FAST_GATE_SHARDS.map((shard) => ({
      shard,
      sourceCommit: BASE_COMMIT,
      electronVersion: BASE_ELECTRON,
      graphicsBackend: 'swiftshader',
      runner: BASE_RUNNER,
      traceIds: [`trace-${shard}`]
    }))
  )
})

test('fails closed when any required shard is missing', () => {
  const incomplete = allFourShardReports().slice(0, 3)

  assert.throws(
    () => mergeFastGateShardReports(incomplete),
    /missing required shard.*memory/i
  )
})

test('fails closed on duplicate traceId across shards', () => {
  const duplicated = [
    shardReport('document', { traceId: 'shared-trace-id' }),
    shardReport('tabs', { traceId: 'shared-trace-id' }),
    shardReport('diagram'),
    shardReport('memory')
  ]

  assert.throws(
    () => mergeFastGateShardReports(duplicated),
    /duplicate traceId.*shared-trace-id/i
  )
})

test('fails closed on duplicate or unexpected shard names', () => {
  const duplicateShard = [
    shardReport('document', { traceId: 'doc-1' }),
    shardReport('document', { traceId: 'doc-2' }),
    shardReport('tabs'),
    shardReport('diagram'),
    shardReport('memory')
  ]
  assert.throws(() => mergeFastGateShardReports(duplicateShard), /duplicate shard.*document/i)

  const unexpectedShard = [...allFourShardReports(), shardReport('extra')]
  assert.throws(() => mergeFastGateShardReports(unexpectedShard), /unexpected shard.*extra/i)
})

test('fails closed on missing or inconsistent shard metadata and non-swiftshader backend', () => {
  const missingMeta = [
    shardReport('document', { omitMetadata: true }),
    shardReport('tabs'),
    shardReport('diagram'),
    shardReport('memory')
  ]
  assert.throws(() => mergeFastGateShardReports(missingMeta), /shardMetadata/i)

  const commitMismatch = [
    shardReport('document', { metadata: { sourceCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } }),
    shardReport('tabs'),
    shardReport('diagram'),
    shardReport('memory')
  ]
  assert.throws(() => mergeFastGateShardReports(commitMismatch), /sourceCommit/i)

  const electronMismatch = [
    shardReport('document', { metadata: { electronVersion: '44.0.0' } }),
    shardReport('tabs'),
    shardReport('diagram'),
    shardReport('memory')
  ]
  assert.throws(() => mergeFastGateShardReports(electronMismatch), /electronVersion/i)

  const runnerMismatch = [
    shardReport('document', { metadata: { runner: 'linux/arm64' } }),
    shardReport('tabs'),
    shardReport('diagram'),
    shardReport('memory')
  ]
  assert.throws(() => mergeFastGateShardReports(runnerMismatch), /runner/i)

  const nonSwiftshader = FAST_GATE_SHARDS.map((shard) =>
    shardReport(shard, { metadata: { graphicsBackend: 'opengl' } })
  )
  assert.throws(() => mergeFastGateShardReports(nonSwiftshader), /swiftshader/i)
})

test('fast runner CLI preserves shard metadata in fast-report.json and enforces --require-shards', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'inkiva-fast-shards-'))
  const mergedInputPath = path.join(directory, 'fast.raw.json')
  const singleShardPath = path.join(directory, 'single.raw.json')
  const outputPath = path.join(directory, 'evaluation.json')
  const reportOutputPath = path.join(directory, 'fast-report.json')
  const env = {
    INKIVA_PERF_MODE: 'pr-smoke',
    INKIVA_PERF_RUNNER_LABEL: 'fast-pr-smoke',
    INKIVA_PERF_GRAPHICS_BACKEND: 'swiftshader',
    INKIVA_PERF_ELECTRON_VERSION: BASE_ELECTRON,
    INKIVA_PERF_SOURCE_COMMIT: BASE_COMMIT,
    GITHUB_SHA: BASE_COMMIT,
    GITHUB_REF_NAME: 'perf/ci-fast-gate-parallel'
  }

  try {
    const merged = mergeFastGateShardReports(allFourShardReports())
    writeFileSync(mergedInputPath, JSON.stringify(merged), 'utf8')
    const result = runFastPerformanceGateCli(
      [
        '--input',
        mergedInputPath,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        outputPath,
        '--report-output',
        reportOutputPath,
        '--require-shards'
      ],
      env
    )

    assert.equal(result.passed, true)
    const diskReport = JSON.parse(readFileSync(reportOutputPath, 'utf8'))
    assert.equal(diskReport.provenance?.shards?.length, 4)
    assert.deepEqual(
      diskReport.provenance.shards.map((item: { shard: string }) => item.shard),
      ['document', 'tabs', 'diagram', 'memory']
    )

    writeFileSync(
      singleShardPath,
      JSON.stringify(shardReport('document', { metrics: FAST_GATE_REQUIRED_METRICS })),
      'utf8'
    )
    assert.throws(
      () =>
        runFastPerformanceGateCli(
          [
            '--input',
            singleShardPath,
            '--thresholds',
            path.resolve('perf/soak/thresholds-fast.json'),
            '--output',
            outputPath,
            '--report-output',
            reportOutputPath,
            '--require-shards'
          ],
          env
        ),
      /shardSources|missing required shard/i
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
