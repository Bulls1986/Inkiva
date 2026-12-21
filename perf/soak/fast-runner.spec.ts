import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import os from 'node:os'
import path from 'node:path'

import { parsePerformanceGateConfig } from '../gate/contract.js'
import {
  evaluateFastOffscreenImage,
  selectFastOffscreenImage,
  type FastOffscreenImageState
} from './fast-media'
import {
  FAST_GATE_REQUIRED_METRICS,
  getRequiredFastSampleCount
} from './fast-policy'
import {
  createFastPerformanceGateReport,
  evaluateFastPerformanceGate,
  evaluateFastShardGate,
  runFastPerformanceGateCli
} from './fast-runner'

const environment = {
  os: 'linux',
  cpu: 'ci',
  memory: 'ci',
  disk: 'ci',
  gpu: 'ci',
  display: 'ci',
  power: 'ci',
  network: 'offline',
  runner: 'fast-pr-smoke'
}

const metricUnit = (metric: string): 'ms' | 'count' | 'bytes' | 'ratio' => {
  if (metric === 'memory.heapLinearGrowth' || metric === 'save.unchangedByteDrift') return 'count'
  if (metric === 'memory.coldTabBytes') return 'bytes'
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
  if (metric === 'memory.heapLinearGrowth' || metric === 'save.unchangedByteDrift') return 0
  if (metric === 'memory.coldTabBytes') return 512 * 1024
  return 1
}

const report = (overrides: Record<string, number[]> = {}) => ({
  schemaVersion: 1,
  productVersion: '0.3.0',
  suite: 'desktop-fast-pr-smoke',
  level: 'P0',
  generatedAt: '2026-09-15T00:00:00.000Z',
  environment,
  metrics: Object.fromEntries(
    FAST_GATE_REQUIRED_METRICS.map((metric) => [
      metric,
      {
        unit: metricUnit(metric),
        samples:
          overrides[metric] ??
          Array.from({ length: getRequiredFastSampleCount(metric) }, () => passingValue(metric))
      }
    ])
  )
})

const rawReport = () => ({
  schemaVersion: 1,
  generatedAtEpochMs: 1,
  traces: [
    {
      schemaVersion: 1,
      traceId: 'fast-renderer',
      process: 'renderer',
      startedAtEpochMs: 0,
      timeOriginEpochMs: 0,
      events: FAST_GATE_REQUIRED_METRICS.flatMap((metric) =>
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
})

test('fast runner evaluates every required hard metric', () => {
  const result = evaluateFastPerformanceGate(report())

  assert.equal(result.passed, true)
  assert.deepEqual(result.failures, [])
})

test('50K scroll gate uses p10>=55 and min>=45 dual gate with 30 samples', () => {
  const thirtyAt55 = Array.from({ length: 30 }, () => 55)
  const atCeiling = evaluateFastPerformanceGate(
    report({ 'document.50k.scrollFps': thirtyAt55 })
  )
  // Single dip to 48 among 30 samples keeps p10 >= 55 and min >= 45
  const singleDipAboveFloor = evaluateFastPerformanceGate(
    report({
      'document.50k.scrollFps': [48, ...Array.from({ length: 29 }, () => 58)]
    })
  )
  // Single dip below floor (44 < 45) must fail min gate
  const belowFloor = evaluateFastPerformanceGate(
    report({
      'document.50k.scrollFps': [44, ...Array.from({ length: 29 }, () => 58)]
    })
  )
  // Sustained low FPS (48-52) must fail p10 gate
  const sustainedLow = evaluateFastPerformanceGate(
    report({
      'document.50k.scrollFps': Array.from({ length: 30 }, (_, i) => 48 + (i % 5))
    })
  )

  assert.equal(atCeiling.passed, true)
  assert.equal(singleDipAboveFloor.passed, true)
  assert.equal(belowFloor.passed, false)
  assert.equal(
    belowFloor.failures.some(
      (failure) =>
        failure.code === 'threshold-failed' &&
        failure.gateId === 'fast-document-scroll-fps-min'
    ),
    true
  )
  assert.equal(sustainedLow.passed, false)
  assert.equal(
    sustainedLow.failures.some(
      (failure) =>
        failure.code === 'threshold-failed' &&
        failure.gateId === 'fast-document-scroll-fps-p10'
    ),
    true
  )
})

test('fast runner converts real raw metric samples into a passing report', () => {
  const result = createFastPerformanceGateReport(rawReport(), {
    productVersion: '0.3.0',
    suite: 'desktop-fast-pr-smoke',
    level: 'P0',
    environment
  })

  assert.equal(result.metrics['save.50k']?.samples.length, 30)
  assert.equal(evaluateFastPerformanceGate(result).passed, true)
})

test('fast runner rejects malformed raw metric samples', () => {
  const input = rawReport() as unknown as { traces: Array<{ events: unknown[] }> }
  input.traces[0].events.push({
    name: 'metric_sample',
    metadata: { metric: 'unknown.metric', unit: 'invalid', value: 0 },
    timestampEpochMs: 21
  })

  assert.throws(
    () =>
      createFastPerformanceGateReport(input, {
        productVersion: '0.3.0',
        suite: 'desktop-fast-pr-smoke',
        level: 'P0',
        environment
      }),
    /metric_sample unit is invalid/
  )
})

test('fast runner CLI writes a report and rejects alternate thresholds', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'inkiva-fast-runner-'))
  const inputPath = path.join(directory, 'capture.json')
  const outputPath = path.join(directory, 'evaluation.json')
  const reportOutputPath = path.join(directory, 'report.json')
  const environment = {
    INKIVA_PERF_MODE: 'pr-smoke',
    INKIVA_PERF_RUNNER_LABEL: 'fast-pr-smoke',
    INKIVA_PERF_ELECTRON_VERSION: '42.1.0',
    GITHUB_SHA: '0123456789abcdef',
    GITHUB_REF_NAME: 'unit-test'
  }

  try {
    writeFileSync(inputPath, JSON.stringify(rawReport()), 'utf8')
    const result = runFastPerformanceGateCli(
      [
        '--input',
        inputPath,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        outputPath,
        '--report-output',
        reportOutputPath
      ],
      environment
    )

    assert.equal(result.passed, true)
    assert.equal(JSON.parse(readFileSync(outputPath, 'utf8')).passed, true)
    const diskReport = JSON.parse(readFileSync(reportOutputPath, 'utf8'))
    assert.equal(diskReport.level, 'P0')
    const expectedProductVersion = JSON.parse(
      readFileSync(path.resolve('packages/desktop/package.json'), 'utf8')
    ).version
    assert.equal(diskReport.productVersion, expectedProductVersion)
    assert.equal(typeof diskReport.provenance?.commit, 'string')
    assert.equal(diskReport.provenance?.runMode, 'pr-smoke')
    assert.equal(diskReport.provenance?.graphicsBackend, 'default')
    assert.match(diskReport.provenance?.fixtureHashes?.['50k-markdown'], /^[a-f0-9]{64}$/)
    assert.match(diskReport.provenance?.fixtureHashes?.['regular-markdown'], /^[a-f0-9]{64}$/)
    assert.throws(
      () =>
        runFastPerformanceGateCli(
          [
            '--input',
            inputPath,
            '--thresholds',
            path.resolve('perf/gate/thresholds.json'),
            '--output',
            outputPath,
            '--report-output',
            reportOutputPath
          ],
          environment
        ),
      /only thresholds-fast\.json may be used/
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('fast runner fails closed when a required metric is missing', () => {
  const incomplete = report()
  delete incomplete.metrics['save.50k']

  const result = evaluateFastPerformanceGate(incomplete)

  assert.equal(result.passed, false)
  assert.equal(
    result.failures.some(
      (failure) => failure.code === 'metric-missing' && failure.metric === 'save.50k'
    ),
    true
  )
})

test('fast runner keeps stability failures blocking', () => {
  const crashed = report({
    'stability.crash': Array.from({ length: 19 }, () => 0).concat(1)
  })

  const result = evaluateFastPerformanceGate(crashed)

  assert.equal(result.passed, false)
  assert.equal(
    result.failures.some(
      (failure) => failure.code === 'threshold-failed' && failure.metric === 'stability.crash'
    ),
    true
  )
})

test('fast media probe recognizes a pending wrapper before its img exists', () => {
  const state: FastOffscreenImageState = {
    top: 900,
    lazy: 'pending',
    loadStarted: null,
    hasImage: false,
    complete: false,
    naturalWidth: 0
  }

  assert.equal(selectFastOffscreenImage([state], 720), state)
  assert.deepEqual(evaluateFastOffscreenImage(state), { request: 0, decode: 0 })
})

test('fast media probe fails closed after an offscreen load starts or decodes', () => {
  const started: FastOffscreenImageState = {
    top: 900,
    lazy: 'pending',
    loadStarted: '123.4',
    hasImage: false,
    complete: false,
    naturalWidth: 0
  }
  const decoded: FastOffscreenImageState = {
    top: 900,
    lazy: null,
    loadStarted: '123.4',
    hasImage: true,
    complete: true,
    naturalWidth: 1
  }

  assert.deepEqual(evaluateFastOffscreenImage(started), { request: 1, decode: 0 })
  assert.deepEqual(evaluateFastOffscreenImage(decoded), { request: 1, decode: 1 })
})

test('tabs.8 fast gates require 60 samples while keeping hard latency thresholds unchanged', () => {
  const thresholds = parsePerformanceGateConfig(
    JSON.parse(readFileSync(path.resolve('perf/soak/thresholds-fast.json'), 'utf8'))
  )
  const expectedTabsGates = [
    { id: 'fast-tabs-8-warm-switch-p95', metric: 'tabs.8.warmSwitch', statistic: 'p95', operator: 'lt', limit: 120 },
    { id: 'fast-tabs-8-cold-switch-p95', metric: 'tabs.8.coldSwitch', statistic: 'p95', operator: 'lt', limit: 120 },
    { id: 'fast-tabs-8-switch-p95', metric: 'tabs.8.switch', statistic: 'p95', operator: 'lt', limit: 110 },
    { id: 'fast-tabs-8-switch-p99', metric: 'tabs.8.switch', statistic: 'p99', operator: 'lt', limit: 120 },
    { id: 'fast-tabs-8-freeze-count', metric: 'tabs.8.freeze', statistic: 'max', operator: 'eq', limit: 0 }
  ]

  for (const level of ['P0', 'P1', 'P2', 'P3'] as const) {
    const gates = thresholds.levels[level].gates
    for (const expected of expectedTabsGates) {
      const actual = gates.find((gate) => gate.id === expected.id)
      assert.ok(actual, `${level} is missing gate ${expected.id}`)
      assert.equal(actual.metric, expected.metric)
      assert.equal(actual.statistic, expected.statistic)
      assert.equal(actual.operator, expected.operator)
      assert.equal(actual.limit, expected.limit)
      assert.equal(actual.minSamples, 60, `${level}.${expected.id} must enforce minSamples=60`)
    }
  }
})

test('fast runner rejects 20-sample tabs.8 series and tolerates a single tail spike at 60 samples', () => {
  const tabSamples = (value: number) =>
    Array.from({ length: getRequiredFastSampleCount('tabs.8.switch') }, () => value)

  const baseOverrides = {
    'tabs.8.warmSwitch': tabSamples(50),
    'tabs.8.coldSwitch': tabSamples(50),
    'tabs.8.switch': tabSamples(50),
    'tabs.8.freeze': tabSamples(0)
  }

  const underSampled = evaluateFastPerformanceGate(
    report({
      ...baseOverrides,
      'tabs.8.switch': Array.from({ length: 20 }, () => 50),
      'tabs.8.coldSwitch': Array.from({ length: 20 }, () => 50)
    })
  )
  assert.equal(underSampled.passed, false)
  assert.equal(
    underSampled.failures.some(
      (failure) => failure.code === 'insufficient-samples' && failure.metric === 'tabs.8.switch'
    ),
    true
  )
  assert.equal(
    underSampled.failures.some(
      (failure) => failure.code === 'insufficient-samples' && failure.metric === 'tabs.8.coldSwitch'
    ),
    true
  )

  const singleSpikeAt60 = evaluateFastPerformanceGate(
    report({
      ...baseOverrides,
      'tabs.8.switch': Array.from({ length: 59 }, () => 50).concat(150),
      'tabs.8.coldSwitch': Array.from({ length: 59 }, () => 50).concat(150)
    })
  )
  assert.equal(singleSpikeAt60.passed, true)
})

const shardOnlyRawReport = (
  shard: 'document' | 'tabs' | 'diagram' | 'memory',
  overrides: Record<string, number[]> = {},
  sourceCommit = '0123456789abcdef0123456789abcdef01234567'
) => {
  const shardMetrics: Record<string, readonly string[]> = {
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
  return {
    schemaVersion: 1,
    generatedAtEpochMs: 1,
    shardMetadata: {
      shard,
      sourceCommit,
      electronVersion: '45.6.1',
      graphicsBackend: 'swiftshader',
      runner: 'linux/x64'
    },
    traces: [
      {
        schemaVersion: 1,
        traceId: `trace-${shard}`,
        process: 'renderer',
        startedAtEpochMs: 0,
        timeOriginEpochMs: 0,
        events: shardMetrics[shard].flatMap((metric) => {
          const values =
            overrides[metric] ??
            Array.from({ length: getRequiredFastSampleCount(metric) }, () => passingValue(metric))
          return values.map((value, index) => ({
            name: 'metric_sample',
            metadata: { metric, unit: metricUnit(metric), value },
            timestampEpochMs: index
          }))
        })
      }
    ]
  }
}

test('N1: diagram.placeholder and save.50k +20% latency regressions are rejected and limits stay locked', () => {
  const thresholds = parsePerformanceGateConfig(
    JSON.parse(readFileSync(path.resolve('perf/soak/thresholds-fast.json'), 'utf8'))
  )
  for (const level of ['P0', 'P1', 'P2', 'P3'] as const) {
    const gates = thresholds.levels[level].gates
    assert.equal(gates.find((g) => g.id === 'fast-diagram-placeholder-p95')?.limit, 50)
    const saveGate = gates.find((g) => g.id === 'fast-save-50k-p95')
    assert.equal(saveGate?.limit, 100)
    assert.equal(saveGate?.minSamples, 30)
  }

  const regressed = evaluateFastPerformanceGate(
    report({
      'diagram.placeholder': Array.from({ length: 20 }, () => 60),
      'save.50k': Array.from({ length: 30 }, () => 120)
    })
  )
  assert.equal(regressed.passed, false)
  assert.equal(
    regressed.failures.some(
      (f) => f.code === 'threshold-failed' && f.gateId === 'fast-diagram-placeholder-p95'
    ),
    true
  )
  assert.equal(
    regressed.failures.some(
      (f) => f.code === 'threshold-failed' && f.gateId === 'fast-save-50k-p95'
    ),
    true
  )
})

test('N2: document.50k.scrollFps sustained/median < 55 is rejected by p10 gate', () => {
  const sustained = evaluateFastPerformanceGate(
    report({
      'document.50k.scrollFps': Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 48 : 52))
    })
  )
  const bimodal = evaluateFastPerformanceGate(
    report({
      'document.50k.scrollFps': [
        ...Array.from({ length: 15 }, () => 50),
        ...Array.from({ length: 15 }, () => 60)
      ]
    })
  )
  assert.equal(sustained.passed, false)
  assert.equal(
    sustained.failures.some((f) => f.gateId === 'fast-document-scroll-fps-p10'),
    true
  )
  assert.equal(bimodal.passed, false)
  assert.equal(
    bimodal.failures.some((f) => f.gateId === 'fast-document-scroll-fps-p10'),
    true
  )
})

test('N3: zero-tolerance violations fail immediately and prohibit auto-retry', () => {
  const diagramSync = evaluateFastShardGate(
    report({
      'diagram.firstScreenSyncRender': [...Array.from({ length: 19 }, () => 0), 1]
    }),
    'diagram'
  )
  assert.equal(diagramSync.passed, false)
  assert.equal(diagramSync.retryEligible, false)

  const offscreenReq = evaluateFastShardGate(
    report({
      'image.offscreenRequest': [...Array.from({ length: 19 }, () => 0), 1]
    }),
    'diagram'
  )
  assert.equal(offscreenReq.passed, false)
  assert.equal(offscreenReq.retryEligible, false)

  const tabFreeze = evaluateFastShardGate(
    report({
      'tabs.8.freeze': [...Array.from({ length: 59 }, () => 0), 1]
    }),
    'tabs'
  )
  assert.equal(tabFreeze.passed, false)
  assert.equal(tabFreeze.retryEligible, false)

  // Mixed failure: continuous + zero-count MUST NOT allow retry
  const mixed = evaluateFastShardGate(
    report({
      'diagram.placeholder': Array.from({ length: 20 }, () => 55),
      'diagram.firstScreenSyncRender': [...Array.from({ length: 19 }, () => 0), 1]
    }),
    'diagram'
  )
  assert.equal(mixed.passed, false)
  assert.equal(mixed.retryEligible, false)
})

test('N4: heapGrowth50 fails hard without retry while heapLinearGrowth and coldTabBytes observe only', () => {
  const heapRatio = evaluateFastShardGate(
    report({
      'memory.heapGrowth50': [...Array.from({ length: 19 }, () => 0.1), 0.16]
    }),
    'memory'
  )
  assert.equal(heapRatio.passed, false)
  assert.equal(heapRatio.retryEligible, false)

  const heapLinear = evaluateFastShardGate(
    report({
      'memory.heapLinearGrowth': [...Array.from({ length: 19 }, () => 0), 1]
    }),
    'memory'
  )
  assert.equal(heapLinear.passed, true)
  assert.deepEqual(heapLinear.failures, [])
  assert.equal(heapLinear.retryEligible, false)
  assert.equal(
    heapLinear.observations.some(
      (obs) => obs.code === 'threshold-failed' && obs.gateId === 'fast-memory-heap-linear-growth-count'
    ),
    true
  )

  const coldTabOversize = evaluateFastShardGate(
    report({
      'memory.coldTabBytes': [...Array.from({ length: 19 }, () => 512 * 1024), 3_000_000]
    }),
    'memory'
  )
  assert.equal(coldTabOversize.passed, true)
  assert.deepEqual(coldTabOversize.failures, [])
  assert.equal(coldTabOversize.retryEligible, false)
  assert.equal(
    coldTabOversize.observations.some(
      (obs) => obs.code === 'threshold-failed' && obs.gateId === 'fast-memory-cold-tab-bytes-max'
    ),
    true
  )
})

test('N5: insufficient document/tabs samples fail closed and prohibit auto-retry', () => {
  const shortDoc = evaluateFastShardGate(
    report({
      'save.50k': Array.from({ length: 20 }, () => 10)
    }),
    'document'
  )
  assert.equal(shortDoc.passed, false)
  assert.equal(shortDoc.retryEligible, false)
  assert.equal(
    shortDoc.failures.some(
      (f) => f.code === 'insufficient-samples' && f.metric === 'save.50k'
    ),
    true
  )

  const shortTabs = evaluateFastShardGate(
    report({
      'tabs.8.switch': Array.from({ length: 59 }, () => 50)
    }),
    'tabs'
  )
  assert.equal(shortTabs.passed, false)
  assert.equal(shortTabs.retryEligible, false)
  assert.equal(
    shortTabs.failures.some(
      (f) => f.code === 'insufficient-samples' && f.metric === 'tabs.8.switch'
    ),
    true
  )
})

test('N6: single-shard retry allows continuous-only retry once, preserves provenance, and never picks best-of-two', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'inkiva-fast-retry-'))
  const attempt1Raw = path.join(directory, 'fast.attempt-1.raw.json')
  const attempt1Eval = path.join(directory, 'shard-evaluation.attempt-1.json')
  const attempt1Report = path.join(directory, 'shard-report.attempt-1.json')
  const attempt2Raw = path.join(directory, 'fast.raw.json')
  const attempt2Eval = path.join(directory, 'shard-evaluation.json')
  const attempt2Report = path.join(directory, 'shard-report.json')
  const commit = '0123456789abcdef0123456789abcdef01234567'
  const cliEnv = {
    INKIVA_PERF_MODE: 'pr-smoke',
    INKIVA_PERF_RUNNER_LABEL: 'fast-pr-smoke',
    INKIVA_PERF_GRAPHICS_BACKEND: 'swiftshader',
    INKIVA_PERF_ELECTRON_VERSION: '45.6.1',
    INKIVA_PERF_SOURCE_COMMIT: commit,
    GITHUB_SHA: commit,
    GITHUB_REF_NAME: 'ci/perf-fast-gate-stability'
  }

  try {
    // Attempt 1: save.50k fails (continuous), everything else passes -> retryEligible=true
    writeFileSync(
      attempt1Raw,
      JSON.stringify(
        shardOnlyRawReport(
          'document',
          { 'save.50k': Array.from({ length: 30 }, () => 120) },
          commit
        )
      ),
      'utf8'
    )
    const firstResult = runFastPerformanceGateCli(
      [
        '--shard',
        'document',
        '--attempt',
        '1',
        '--input',
        attempt1Raw,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        attempt1Eval,
        '--report-output',
        attempt1Report
      ],
      cliEnv
    ) as unknown as {
      passed: boolean
      retryEligible?: boolean
      retried?: boolean
      attempt?: number
    }
    assert.equal(firstResult.passed, false)
    assert.equal(firstResult.retryEligible, true)
    assert.equal(firstResult.retried, false)
    assert.equal(firstResult.attempt, 1)

    // Attempt 2: save.50k passes, BUT document.50k.editable fails -> MUST fail (no best-of-two!)
    writeFileSync(
      attempt2Raw,
      JSON.stringify(
        shardOnlyRawReport(
          'document',
          { 'document.50k.editable': Array.from({ length: 30 }, () => 300) },
          commit
        )
      ),
      'utf8'
    )
    const secondResult = runFastPerformanceGateCli(
      [
        '--shard',
        'document',
        '--attempt',
        '2',
        '--first-attempt-evaluation',
        attempt1Eval,
        '--input',
        attempt2Raw,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        attempt2Eval,
        '--report-output',
        attempt2Report
      ],
      cliEnv
    ) as unknown as {
      passed: boolean
      retryEligible?: boolean
      retried?: boolean
      attempt?: number
      firstAttempt?: {
        rawArtifact: string
        failures: Array<{ gateId?: string }>
      }
    }
    assert.equal(secondResult.passed, false)
    assert.equal(secondResult.retryEligible, false)
    assert.equal(secondResult.retried, true)
    assert.equal(secondResult.attempt, 2)
    assert.equal(secondResult.firstAttempt?.rawArtifact, 'fast.attempt-1.raw.json')
    assert.equal(
      secondResult.firstAttempt?.failures.some((f) => f.gateId === 'fast-save-50k-p95'),
      true
    )

    // Bounded: attempt 3 is forbidden
    assert.throws(
      () =>
        runFastPerformanceGateCli(
          [
            '--shard',
            'document',
            '--attempt',
            '3',
            '--input',
            attempt2Raw,
            '--thresholds',
            path.resolve('perf/soak/thresholds-fast.json'),
            '--output',
            attempt2Eval,
            '--report-output',
            attempt2Report
          ],
          cliEnv
        ),
      /attempt/i
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('thresholds-fast.json uses deduplicated sharedGates without duplicating P0-P3', () => {
  const raw = JSON.parse(
    readFileSync(path.resolve('perf/soak/thresholds-fast.json'), 'utf8')
  ) as Record<string, unknown>
  assert.equal(Array.isArray(raw.sharedGates), true)
  assert.equal('levels' in raw, false)
  const parsed = parsePerformanceGateConfig(raw)
  for (const level of ['P0', 'P1', 'P2', 'P3'] as const) {
    assert.deepEqual(parsed.levels[level].gates, raw.sharedGates)
  }
})

test('PR-3: L1 tightened thresholds and observe grading match approved matrix', () => {
  const parsed = parsePerformanceGateConfig(
    JSON.parse(readFileSync(path.resolve('perf/soak/thresholds-fast.json'), 'utf8'))
  )
  const gates = parsed.levels.P0.gates
  const byId = new Map(gates.map((gate) => [gate.id, gate]))

  // Tightened hard gates
  assert.equal(byId.get('fast-document-first-screen-p95')?.limit, 90)
  assert.equal(byId.get('fast-document-editable-p95')?.limit, 220)
  assert.equal(byId.get('fast-input-p95')?.limit, 5)
  assert.equal(byId.get('fast-input-p99')?.limit, 8)
  assert.equal(byId.get('fast-input-max')?.limit, 16)
  assert.equal(byId.get('fast-folder-search-first-batch-p95')?.limit, 220)

  // Preserved gates
  assert.equal(byId.get('fast-tabs-8-warm-switch-p95')?.limit, 120)
  assert.equal(byId.get('fast-tabs-8-cold-switch-p95')?.limit, 120)
  assert.equal(byId.get('fast-tabs-8-switch-p95')?.limit, 110)
  assert.equal(byId.get('fast-tabs-8-switch-p99')?.limit, 120)
  assert.equal(byId.get('fast-save-50k-p95')?.limit, 100)
  assert.equal(byId.get('fast-diagram-placeholder-p95')?.limit, 50)
  assert.equal(byId.get('fast-document-scroll-fps-p10')?.limit, 55)
  assert.equal(byId.get('fast-document-scroll-fps-min')?.limit, 45)
  assert.equal(byId.get('fast-memory-heap-growth-50-max')?.limit, 0.15)

  // Observe grading and newly added gates
  assert.equal(byId.get('fast-memory-heap-linear-growth-count')?.enforcement, 'observe')
  assert.deepEqual(byId.get('fast-save-unchanged-byte-drift-count'), {
    id: 'fast-save-unchanged-byte-drift-count',
    metric: 'save.unchangedByteDrift',
    unit: 'count',
    statistic: 'max',
    operator: 'eq',
    limit: 0,
    minSamples: 30,
    enforcement: 'hard'
  })
  assert.deepEqual(byId.get('fast-memory-cold-tab-bytes-max'), {
    id: 'fast-memory-cold-tab-bytes-max',
    metric: 'memory.coldTabBytes',
    unit: 'bytes',
    statistic: 'max',
    operator: 'lt',
    limit: 2097152,
    enforcement: 'observe'
  })
})

test('PR-3 counterexamples: tightened latency and byte-drift regressions are hard-blocked', () => {
  const firstScreenRegressed = evaluateFastShardGate(
    report({ 'document.50k.firstScreen': Array.from({ length: 30 }, () => 95) }),
    'document'
  )
  assert.equal(firstScreenRegressed.passed, false)
  assert.equal(
    firstScreenRegressed.failures.some((f) => f.gateId === 'fast-document-first-screen-p95'),
    true
  )

  const inputP95Regressed = evaluateFastShardGate(
    report({ 'core.input.latency': Array.from({ length: 30 }, () => 5.5) }),
    'document'
  )
  assert.equal(inputP95Regressed.passed, false)
  assert.equal(
    inputP95Regressed.failures.some((f) => f.gateId === 'fast-input-p95'),
    true
  )

  const inputMaxRegressed = evaluateFastShardGate(
    report({ 'core.input.latency': [...Array.from({ length: 29 }, () => 1), 18] }),
    'document'
  )
  assert.equal(inputMaxRegressed.passed, false)
  assert.equal(
    inputMaxRegressed.failures.some((f) => f.gateId === 'fast-input-max'),
    true
  )

  const byteDriftRegressed = evaluateFastShardGate(
    report({ 'save.unchangedByteDrift': [...Array.from({ length: 29 }, () => 0), 1] }),
    'document'
  )
  assert.equal(byteDriftRegressed.passed, false)
  assert.equal(byteDriftRegressed.retryEligible, false)
  assert.equal(
    byteDriftRegressed.failures.some((f) => f.gateId === 'fast-save-unchanged-byte-drift-count'),
    true
  )
})

test('PR-3 counterexamples: rendererHang, diagram sync render, and offscreen image reject without retry', () => {
  const hang = evaluateFastShardGate(
    report({ 'stability.rendererHang': [...Array.from({ length: 19 }, () => 0), 1] }),
    'memory'
  )
  assert.equal(hang.passed, false)
  assert.equal(hang.retryEligible, false)
  assert.equal(hang.failures.some((f) => f.gateId === 'fast-stability-renderer-hang-count'), true)

  const syncDiagram = evaluateFastShardGate(
    report({ 'diagram.firstScreenSyncRender': [...Array.from({ length: 19 }, () => 0), 1] }),
    'diagram'
  )
  assert.equal(syncDiagram.passed, false)
  assert.equal(syncDiagram.retryEligible, false)
  assert.equal(
    syncDiagram.failures.some((f) => f.gateId === 'fast-diagram-first-screen-sync-count'),
    true
  )

  const offscreenImage = evaluateFastShardGate(
    report({ 'image.offscreenRequest': [...Array.from({ length: 19 }, () => 0), 1] }),
    'diagram'
  )
  assert.equal(offscreenImage.passed, false)
  assert.equal(offscreenImage.retryEligible, false)
  assert.equal(
    offscreenImage.failures.some((f) => f.gateId === 'fast-image-offscreen-request-count'),
    true
  )
})

test('PR-3 retry provenance: attempt-1 continuous failure + attempt-2 pass preserves attempt-1 metadata and marks retried=true', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'inkiva-fast-retry-pass-'))
  const attempt1Raw = path.join(directory, 'fast.attempt-1.raw.json')
  const attempt1Eval = path.join(directory, 'shard-evaluation.attempt-1.json')
  const attempt1Report = path.join(directory, 'shard-report.attempt-1.json')
  const attempt2Raw = path.join(directory, 'fast.raw.json')
  const attempt2Eval = path.join(directory, 'shard-evaluation.json')
  const attempt2Report = path.join(directory, 'shard-report.json')
  const commit = '0123456789abcdef0123456789abcdef01234567'
  const cliEnv = {
    INKIVA_PERF_MODE: 'pr-smoke',
    INKIVA_PERF_RUNNER_LABEL: 'fast-pr-smoke',
    INKIVA_PERF_GRAPHICS_BACKEND: 'swiftshader',
    INKIVA_PERF_ELECTRON_VERSION: '45.6.1',
    INKIVA_PERF_SOURCE_COMMIT: commit,
    GITHUB_SHA: commit,
    GITHUB_REF_NAME: 'perf/tighten-l1-fast-gate-thresholds'
  }

  try {
    writeFileSync(
      attempt1Raw,
      JSON.stringify(
        shardOnlyRawReport(
          'document',
          { 'document.50k.firstScreen': Array.from({ length: 30 }, () => 95) },
          commit
        )
      ),
      'utf8'
    )
    const firstResult = runFastPerformanceGateCli(
      [
        '--shard',
        'document',
        '--attempt',
        '1',
        '--input',
        attempt1Raw,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        attempt1Eval,
        '--report-output',
        attempt1Report
      ],
      cliEnv
    ) as unknown as { passed: boolean; retryEligible?: boolean; retried?: boolean }
    assert.equal(firstResult.passed, false)
    assert.equal(firstResult.retryEligible, true)
    assert.equal(firstResult.retried, false)

    writeFileSync(attempt2Raw, JSON.stringify(shardOnlyRawReport('document', {}, commit)), 'utf8')
    const secondResult = runFastPerformanceGateCli(
      [
        '--shard',
        'document',
        '--attempt',
        '2',
        '--first-attempt-evaluation',
        attempt1Eval,
        '--input',
        attempt2Raw,
        '--thresholds',
        path.resolve('perf/soak/thresholds-fast.json'),
        '--output',
        attempt2Eval,
        '--report-output',
        attempt2Report
      ],
      cliEnv
    ) as unknown as {
      passed: boolean
      retried?: boolean
      retryEligible?: boolean
      firstAttempt?: { rawArtifact: string; failures: Array<{ gateId?: string }> }
    }
    assert.equal(secondResult.passed, true)
    assert.equal(secondResult.retried, true)
    assert.equal(secondResult.retryEligible, false)
    assert.equal(secondResult.firstAttempt?.rawArtifact, 'fast.attempt-1.raw.json')
    assert.equal(
      secondResult.firstAttempt?.failures.some((f) => f.gateId === 'fast-document-first-screen-p95'),
      true
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
