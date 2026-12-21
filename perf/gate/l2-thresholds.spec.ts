import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  REFERENCE_ENVIRONMENT,
  evaluatePerformanceGate,
  parsePerformanceGateConfig,
  type GateLevel,
  type MetricSeries,
  type PerformanceGateConfig,
  type PerformanceGateReport
} from './contract.js'
import { LARGE_GATE_SHARD_METRICS } from './large-shards.js'

const loadThresholds = async(): Promise<PerformanceGateConfig> => {
  const raw = await readFile(new URL('./thresholds.json', import.meta.url), 'utf8')
  return parsePerformanceGateConfig(JSON.parse(raw))
}

const findGate = (config: PerformanceGateConfig, level: GateLevel, metric: string, statistic: string) =>
  config.levels[level].gates.find((g) => g.metric === metric && g.statistic === statistic)

const constantSeries = (unit: MetricSeries['unit'], value: number, count = 20): MetricSeries => ({
  unit,
  samples: Array.from({ length: count }, () => value)
})

const buildReport = (level: GateLevel, metrics: Record<string, MetricSeries>): PerformanceGateReport => ({
  schemaVersion: 1,
  productVersion: '0.16.0',
  suite: 'inkiva-l2-test',
  level,
  generatedAt: '2026-12-21T12:00:00.000Z',
  environment: REFERENCE_ENVIRONMENT,
  metrics
})

test('L2 thresholds.json enforces Inkivaya-tier targets across P0-P3', async() => {
  const config = await loadThresholds()

  const assertRule = (
    level: GateLevel,
    metric: string,
    statistic: string,
    unit: MetricSeries['unit'],
    operator: string,
    limit: number
  ) => {
    const gate = findGate(config, level, metric, statistic)
    assert.ok(gate, `${level} missing gate for ${metric} (${statistic})`)
    assert.equal(gate.unit, unit, `${level} ${metric} unit`)
    assert.equal(gate.operator, operator, `${level} ${metric} operator`)
    assert.equal(gate.limit, limit, `${level} ${metric} limit`)
    assert.notEqual(gate.enforcement, 'observe', `${level} ${metric} must remain hard blocking`)
  }

  for (const level of ['P0', 'P1', 'P2'] as const) {
    assertRule(level, 'core.input.latency', 'p95', 'ms', 'lt', 2)
    assertRule(level, 'core.input.latency', 'p99', 'ms', 'lt', 4)
    assertRule(level, 'core.input.latency', 'max', 'ms', 'lt', 12)
  }

  for (const level of ['P1', 'P2'] as const) {
    assertRule(level, 'document.50k.input', 'p95', 'ms', 'lt', 2)
    assertRule(level, 'document.50k.input', 'p99', 'ms', 'lt', 4)
    assertRule(level, 'document.50k.input', 'max', 'ms', 'lt', 12)
    assertRule(level, 'document.50k.firstScreen', 'p95', 'ms', 'lt', 40)
    assertRule(level, 'document.50k.editable', 'p95', 'ms', 'lt', 50)
    assertRule(level, 'save.50k', 'p95', 'ms', 'lt', 5)
    assertRule(level, 'document.50k.save', 'p95', 'ms', 'lt', 5)
    assertRule(level, 'save.500k', 'p95', 'ms', 'lte', 2)
    assertRule(level, 'save.1m', 'p95', 'ms', 'lte', 2)
    assertRule(level, 'search.current.50k', 'p95', 'ms', 'lt', 5)
    assertRule(level, 'search.current.500k', 'p95', 'ms', 'lt', 8)
    assertRule(level, 'search.current.1m', 'p95', 'ms', 'lt', 8)
    assertRule(level, 'memory.single50kDelta', 'max', 'bytes', 'lte', 10_485_760)
    assertRule(level, 'memory.tabs8Delta', 'max', 'bytes', 'lte', 67_108_864)
    assertRule(level, 'memory.coldTabBytes', 'max', 'bytes', 'lt', 2_097_152)
    assertRule(level, 'edit.incremental.fullDomRebuild', 'max', 'count', 'eq', 0)
    assertRule(level, 'save.unchangedByteDrift', 'max', 'count', 'eq', 0)
  }

  assertRule('P1', 'document.100k.firstScreen', 'p95', 'ms', 'lt', 50)
  assertRule('P1', 'document.100k.editable', 'p95', 'ms', 'lt', 60)

  assertRule('P2', 'document.500k.input', 'p95', 'ms', 'lte', 1.5)
  assertRule('P2', 'document.500k.input', 'p99', 'ms', 'lte', 2.5)
  assertRule('P2', 'document.500k.firstScreen', 'p95', 'ms', 'lt', 20)
  assertRule('P2', 'document.500k.editable', 'p95', 'ms', 'lt', 25)
  assertRule('P2', 'memory.single500kDelta', 'max', 'bytes', 'lte', 18_874_368)

  assertRule('P3', 'document.1m.input', 'p95', 'ms', 'lte', 1.5)
  assertRule('P3', 'document.1m.input', 'p99', 'ms', 'lte', 2.5)
  assertRule('P3', 'document.1m.firstScreen', 'p95', 'ms', 'lt', 25)
  assertRule('P3', 'document.1m.editable', 'p95', 'ms', 'lt', 30)

  for (const level of ['P1', 'P2', 'P3'] as const) {
    assertRule(level, 'tabs.8.warmSwitch', 'p95', 'ms', 'lt', 12)
    assertRule(level, 'tabs.8.coldSwitch', 'p95', 'ms', 'lt', 16)
    assertRule(level, 'tabs.8.switch', 'p99', 'ms', 'lt', 25)
  }
})

test('memory.heapLinearGrowth stays hard blocking across all L2 release levels', async() => {
  const config = await loadThresholds()
  for (const level of ['P0', 'P1', 'P2', 'P3'] as const) {
    const gate = findGate(config, level, 'memory.heapLinearGrowth', 'max')
    assert.ok(gate, `${level} must include memory.heapLinearGrowth`)
    assert.equal(gate.operator, 'eq')
    assert.equal(gate.limit, 0)
    assert.notEqual(gate.enforcement, 'observe', `${level} memory.heapLinearGrowth must be hard`)
  }
})

test('the 4 new L2 gates fail with exact gateId on regression counterexamples', async() => {
  const config = await loadThresholds()

  const result = evaluatePerformanceGate(
    buildReport('P2', {
      'memory.coldTabBytes': constantSeries('bytes', 2_097_152),
      'memory.single500kDelta': constantSeries('bytes', 18_874_369),
      'edit.incremental.fullDomRebuild': constantSeries('count', 1),
      'save.unchangedByteDrift': constantSeries('count', 1),
      'memory.heapLinearGrowth': constantSeries('count', 1)
    }),
    config
  )

  assert.equal(result.passed, false)
  const failedByGate = new Set(
    result.failures.filter((f) => f.code === 'threshold-failed').map((f) => f.gateId)
  )
  assert.ok(failedByGate.has('memory-cold-tab-bytes-max'), 'must block memory.coldTabBytes >= 2MB')
  assert.ok(
    failedByGate.has('memory-single-500k-delta-max'),
    'must block memory.single500kDelta > 18MB'
  )
  assert.ok(
    failedByGate.has('edit-incremental-full-dom-rebuild-count'),
    'must block edit.incremental.fullDomRebuild != 0'
  )
  assert.ok(
    failedByGate.has('save-unchanged-byte-drift-count'),
    'must block save.unchangedByteDrift != 0'
  )
  assert.ok(
    failedByGate.has('memory-heap-linear-growth-count'),
    'must hard-block memory.heapLinearGrowth != 0'
  )
})

test('large-shards maps the 4 new L2 metrics to their owning shards', () => {
  assert.ok(LARGE_GATE_SHARD_METRICS['memory-footprint']?.includes('memory.coldTabBytes'))
  assert.ok(LARGE_GATE_SHARD_METRICS['memory-footprint']?.includes('memory.single500kDelta'))
  assert.ok(LARGE_GATE_SHARD_METRICS['doc-50k']?.includes('edit.incremental.fullDomRebuild'))
  assert.ok(LARGE_GATE_SHARD_METRICS['doc-50k']?.includes('save.unchangedByteDrift'))
  assert.ok(LARGE_GATE_SHARD_METRICS['doc-large']?.includes('edit.incremental.fullDomRebuild'))
  assert.ok(LARGE_GATE_SHARD_METRICS['doc-large']?.includes('save.unchangedByteDrift'))
})

test('L2 collector avoids bench-hook shortcuts and inline CRLF-broken drift logic', async() => {
  const source = await readFile(
    new URL('../../packages/desktop/test/e2e/performance-large-gate.spec.ts', import.meta.url),
    'utf8'
  )

  assert.doesNotMatch(source, /INKIVA_BENCH_MODE/)
  assert.doesNotMatch(source, /InkivaBenchHook|__INKIVA_BENCH__|sampleBenchMemoryBytes/)
  assert.doesNotMatch(source, /\.split\(['"]\\n\\n['"]\)/)
  assert.match(source, /countUnchangedByteDrift/)
  assert.match(source, /data-inkiva-cold-tab-bytes/)
  assert.match(source, /parseColdTabBytesPerTab/)
  assert.match(source, /memory\.single500kDelta[\s\S]{0,120}calculateHeapDelta/)
})
