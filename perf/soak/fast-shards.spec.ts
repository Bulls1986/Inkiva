import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  isRetryableContinuousGate,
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

const metricsByShard = (shard: string): readonly string[] => {
  if (shard === 'document') {
    return [
      'document.50k.firstScreen',
      'document.50k.editable',
      'core.input.latency',
      'save.50k',
      'save.unchangedByteDrift',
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
    'memory.coldTabBytes',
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

const extractFastGateRunScript = (workflow: string): string => {
  const stepMarker = '- name: Run desktop fast performance gate'
  const stepStart = workflow.indexOf(stepMarker)
  assert.ok(stepStart >= 0, 'fast-gate workflow must define Run desktop fast performance gate step')

  const afterStep = workflow.slice(stepStart)
  const runHeader = afterStep.match(/\n(\s+)run:\s*\|\r?\n/)
  assert.ok(runHeader?.index !== undefined, 'Run desktop fast performance gate must use a block run script')

  const bodyStart = runHeader.index + runHeader[0].length
  const bodyLines: string[] = []
  let indent: string | null = null

  for (const line of afterStep.slice(bodyStart).split(/\r?\n/)) {
    if (line.trim() === '') {
      bodyLines.push('')
      continue
    }
    if (indent === null) {
      const match = line.match(/^(\s+)/)
      indent = match?.[1] ?? ''
    }
    if (!line.startsWith(indent)) {
      break
    }
    bodyLines.push(line.slice(indent.length))
  }

  return bodyLines.join('\n')
}

test('fast-gate workflow preserves attempt-1 evidence outside test-results across confirmation retry', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-fast-gate.yml', import.meta.url),
    'utf8'
  )
  const script = extractFastGateRunScript(workflow).replace(/\$\{\{ matrix\.shard \}\}/g, 'tabs')

  const runScenario = (secondCollectorExit: number) => {
    const sandbox = mkdtempSync(path.join(os.tmpdir(), 'inkiva-fast-gate-retry-'))
    const workspace = path.join(sandbox, 'workspace')
    const testResultsDir = path.join(workspace, 'packages', 'desktop', 'test-results')
    const reportDir = path.join(testResultsDir, 'perf-results', 'fast')
    const runnerTemp = path.join(sandbox, 'runner-temp')
    const binDir = path.join(sandbox, 'bin')
    const counterFile = path.join(sandbox, 'collector-count')

    mkdirSync(reportDir, { recursive: true })
    mkdirSync(runnerTemp, { recursive: true })
    mkdirSync(binDir, { recursive: true })
    writeFileSync(counterFile, '0', 'utf8')

    // Simulate Playwright clearing packages/desktop/test-results before each collector run.
    const fakeXvfbRun = path.join(binDir, 'xvfb-run')
    writeFileSync(
      fakeXvfbRun,
      `#!/usr/bin/env bash
set -euo pipefail
COUNT="$(cat "$MOCK_COUNTER_FILE")"
COUNT="$((COUNT + 1))"
echo "$COUNT" > "$MOCK_COUNTER_FILE"
rm -rf "$MOCK_TEST_RESULTS_DIR"
mkdir -p "$INKIVA_PERF_REPORT_DIR"
printf '{"attempt":%s}\n' "$COUNT" > "$INKIVA_PERF_REPORT_DIR/fast.raw.json"
if [ "$COUNT" -eq 2 ] && [ "$MOCK_SECOND_COLLECTOR_EXIT" -ne 0 ]; then
  exit "$MOCK_SECOND_COLLECTOR_EXIT"
fi
`,
      'utf8'
    )
    chmodSync(fakeXvfbRun, 0o755)

    const fakePnpm = path.join(binDir, 'pnpm')
    writeFileSync(
      fakePnpm,
      `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const readArg = (flag) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}
const attempt = readArg('--attempt')
const output = readArg('--output')
const reportOutput = readArg('--report-output')
if (attempt === '1') {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify({ attempt: 1, retryEligible: true }))
  fs.writeFileSync(reportOutput, JSON.stringify({ attempt: 1, kind: 'report' }))
  process.exit(1)
}
if (attempt === '2') {
  const firstAttemptPath = readArg('--first-attempt-evaluation')
  if (!firstAttemptPath || !fs.existsSync(firstAttemptPath)) {
    console.error('ENOENT: missing first-attempt evaluation at ' + firstAttemptPath)
    process.exit(1)
  }
  const firstAttempt = JSON.parse(fs.readFileSync(firstAttemptPath, 'utf8'))
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify({ attempt: 2, firstAttemptAttempt: firstAttempt.attempt }))
  fs.writeFileSync(reportOutput, JSON.stringify({ attempt: 2, kind: 'report' }))
  process.exit(0)
}
console.error('unexpected pnpm invocation: ' + args.join(' '))
process.exit(1)
`,
      'utf8'
    )
    chmodSync(fakePnpm, 0o755)

    try {
      const result = spawnSync('bash', ['-c', script], {
        cwd: workspace,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ''}`,
          RUNNER_TEMP: runnerTemp,
          INKIVA_PERF_REPORT_DIR: reportDir,
          MOCK_TEST_RESULTS_DIR: testResultsDir,
          MOCK_COUNTER_FILE: counterFile,
          MOCK_SECOND_COLLECTOR_EXIT: String(secondCollectorExit)
        }
      })

      const files: Record<string, string | null> = {}
      for (const name of [
        'fast.raw.json',
        'shard-evaluation.json',
        'shard-report.json',
        'fast.attempt-1.raw.json',
        'shard-evaluation.attempt-1.json',
        'shard-report.attempt-1.json'
      ]) {
        const filePath = path.join(reportDir, name)
        files[name] = existsSync(filePath) ? readFileSync(filePath, 'utf8') : null
      }

      return { status: result.status, stdout: result.stdout, stderr: result.stderr, files }
    } finally {
      rmSync(sandbox, { recursive: true, force: true })
    }
  }

  const retrySuccess = runScenario(0)
  assert.equal(
    retrySuccess.status,
    0,
    `confirmation retry must succeed when attempt-1 backup survives test-results wipe: ${retrySuccess.stderr || retrySuccess.stdout}`
  )
  assert.deepEqual(JSON.parse(retrySuccess.files['fast.attempt-1.raw.json'] ?? 'null'), { attempt: 1 })
  assert.deepEqual(JSON.parse(retrySuccess.files['shard-evaluation.attempt-1.json'] ?? 'null'), {
    attempt: 1,
    retryEligible: true
  })
  assert.deepEqual(JSON.parse(retrySuccess.files['shard-report.attempt-1.json'] ?? 'null'), {
    attempt: 1,
    kind: 'report'
  })
  assert.deepEqual(JSON.parse(retrySuccess.files['fast.raw.json'] ?? 'null'), { attempt: 2 })
  assert.deepEqual(JSON.parse(retrySuccess.files['shard-evaluation.json'] ?? 'null'), {
    attempt: 2,
    firstAttemptAttempt: 1
  })
  assert.deepEqual(JSON.parse(retrySuccess.files['shard-report.json'] ?? 'null'), {
    attempt: 2,
    kind: 'report'
  })

  const retryCollectorFailed = runScenario(1)
  assert.equal(retryCollectorFailed.status, 1)
  assert.deepEqual(JSON.parse(retryCollectorFailed.files['fast.attempt-1.raw.json'] ?? 'null'), { attempt: 1 })
  assert.deepEqual(JSON.parse(retryCollectorFailed.files['shard-evaluation.attempt-1.json'] ?? 'null'), {
    attempt: 1,
    retryEligible: true
  })
  assert.deepEqual(JSON.parse(retryCollectorFailed.files['shard-report.attempt-1.json'] ?? 'null'), {
    attempt: 1,
    kind: 'report'
  })

  assert.doesNotMatch(
    script,
    /cp\s+"\$\{REPORT_DIR\}\/[^"]+"\s+"\$\{REPORT_DIR\}\/[^"]*attempt-1[^"]*"/,
    'attempt-1 files must not be backed up directly inside REPORT_DIR'
  )
  assert.match(script, /ATTEMPT1_BACKUP_DIR="\$\{RUNNER_TEMP:-\/tmp\}\/[^"]+"/)
})

test('isRetryableContinuousGate never retries observe enforcement gates', () => {
  assert.equal(
    isRetryableContinuousGate({
      id: 'save-p95',
      metric: 'save.50k',
      unit: 'ms',
      statistic: 'p95',
      operator: 'lt',
      limit: 100
    }),
    true
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'save-p95-hard',
      metric: 'save.50k',
      unit: 'ms',
      statistic: 'p95',
      operator: 'lt',
      limit: 100,
      enforcement: 'hard'
    }),
    true
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'save-p95-observe',
      metric: 'save.50k',
      unit: 'ms',
      statistic: 'p95',
      operator: 'lt',
      limit: 100,
      enforcement: 'observe'
    }),
    false
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'scroll-fps-observe',
      metric: 'document.50k.scrollFps',
      unit: 'count',
      statistic: 'p10',
      operator: 'gte',
      limit: 55,
      enforcement: 'observe'
    }),
    false
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'fast-save-unchanged-byte-drift-count',
      metric: 'save.unchangedByteDrift',
      unit: 'count',
      statistic: 'max',
      operator: 'eq',
      limit: 0,
      minSamples: 30,
      enforcement: 'hard'
    }),
    false
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'fast-memory-cold-tab-bytes-max',
      metric: 'memory.coldTabBytes',
      unit: 'bytes',
      statistic: 'max',
      operator: 'lt',
      limit: 2097152,
      enforcement: 'observe'
    }),
    false
  )
  assert.equal(
    isRetryableContinuousGate({
      id: 'fast-memory-heap-linear-growth-count',
      metric: 'memory.heapLinearGrowth',
      unit: 'count',
      statistic: 'max',
      operator: 'eq',
      limit: 0,
      enforcement: 'observe'
    }),
    false
  )
})
