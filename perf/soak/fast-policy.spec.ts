import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  FAST_DOCUMENT_SAMPLE_COUNT,
  FAST_DOCUMENT_WARMUP_COUNT,
  FAST_GATE_REQUIRED_METRICS,
  FAST_GATE_MODE,
  FAST_GATE_DURATION_MS,
  FAST_GATE_WORKFLOW_TIMEOUT_MINUTES,
  FAST_TAB_SWITCH_SAMPLE_COUNT,
  FAST_TAB_SWITCH_WARMUP_COUNT,
  createDocumentSamplingPlan,
  createTabSwitchSamplingPlan,
  getRequiredFastSampleCount,
  resolveFastGateDurationMs,
  resolveFastGateMode,
  runDocumentSampling,
  runTabSwitchSampling
} from './fast-policy'

test('fast performance policy exposes exactly the bounded PR smoke mode', () => {
  assert.equal(FAST_GATE_MODE, 'pr-smoke')
  assert.equal(FAST_GATE_DURATION_MS, 10 * 60 * 1000)
  assert.equal(FAST_GATE_WORKFLOW_TIMEOUT_MINUTES, 15)
  assert.equal(resolveFastGateMode({ INKIVA_PERF_MODE: 'pr-smoke' }), 'pr-smoke')
  assert.equal(resolveFastGateDurationMs({ INKIVA_PERF_MODE: 'pr-smoke' }), FAST_GATE_DURATION_MS)
})

test('fast performance policy rejects missing and legacy long-run modes', () => {
  for (const environment of [
    {},
    { INKIVA_PERF_MODE: 'full' },
    { INKIVA_PERF_MODE: '8h' },
    { INKIVA_PERF_MODE: 'eight-hour' }
  ]) {
    assert.throws(
      () => resolveFastGateMode(environment),
      /only pr-smoke performance mode is supported/
    )
  }
})

test('fast policy requires every hard metric family', () => {
  assert.deepEqual(FAST_GATE_REQUIRED_METRICS, [
    'document.50k.firstScreen',
    'document.50k.editable',
    'core.input.latency',
    'document.50k.scrollFps',
    'diagram.placeholder',
    'diagram.firstScreenSyncRender',
    'image.offscreenRequest',
    'image.offscreenDecode',
    'search.folder.firstBatch',
    'save.50k',
    'save.unchangedByteDrift',
    'tabs.8.warmSwitch',
    'tabs.8.coldSwitch',
    'tabs.8.switch',
    'tabs.8.freeze',
    'memory.heapGrowth50',
    'memory.heapLinearGrowth',
    'memory.coldTabBytes',
    'stability.crash',
    'stability.rendererCrash',
    'stability.oom',
    'stability.cpuRunaway',
    'stability.rendererHang'
  ])
})

test('workflow is PR-only and invokes the fast hard gate', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-fast-gate.yml', import.meta.url),
    'utf8'
  )

  assert.match(workflow, /^name: Performance Fast Gate$/m)
  assert.match(workflow, /pull_request:/)
  assert.doesNotMatch(workflow, /^ {2}schedule:/m)
  assert.doesNotMatch(workflow, /^ {2}workflow_dispatch:/m)
  assert.doesNotMatch(workflow, /INKIVA_PERF_SOAK_MODE/)
  assert.doesNotMatch(
    workflow,
    /eight-hour|8-hour|8 hours|8h|full mode|full-run|timeout-minutes:\s*510/i
  )
  assert.match(workflow, /INKIVA_PERF_MODE:\s*['"]pr-smoke['"]/)
  assert.match(workflow, /timeout-minutes:\s*15/)
  assert.match(workflow, /test:e2e:perf:fast/)
  assert.match(workflow, /thresholds-fast\.json/)
  assert.match(workflow, /--input packages\/desktop\/test-results\/perf-results\/fast\/fast\.raw\.json/)
  assert.match(workflow, /INKIVA_PERF_MAX_RENDERER_EVENTS:\s*['"]50000['"]?/)
  assert.doesNotMatch(workflow, /::warning::/)
})

test('V06-14 release integration PR checks the entire fast gate evidence chain', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-fast-gate.yml', import.meta.url),
    'utf8'
  )
  const pullRequestStart = workflow.indexOf('  pull_request:')
  const concurrencyStart = workflow.indexOf('\nconcurrency:')
  assert.ok(
    pullRequestStart >= 0 && concurrencyStart > pullRequestStart,
    'PR is the authoritative entry point for performance acceptance'
  )
  const pullRequest = workflow.slice(pullRequestStart, concurrencyStart)
  assert.match(pullRequest, /^ {6}- 'perf\/soak\/\*\*'\r?$/m)
  assert.match(pullRequest, /^ {6}- '\.github\/workflows\/performance-fast-gate\.yml'\r?$/m)

  const contracts = workflow.indexOf('name: Validate fast performance contracts')
  const collector = workflow.indexOf('name: Run desktop fast performance gate')
  const evaluator = workflow.indexOf('name: Evaluate fast hard thresholds')
  const artifacts = workflow.indexOf('name: Upload fast performance reports')
  assert.ok(contracts >= 0 && contracts < collector, 'validate contracts before collecting')
  assert.ok(collector < evaluator, 'collect raw performance evidence before evaluation')
  assert.ok(evaluator < artifacts, 'publish evaluated performance evidence')

  const evaluationSection = workflow.slice(evaluator, artifacts)
  const artifactSection = workflow.slice(artifacts)
  assert.match(evaluationSection, /if: always\(\)/)
  assert.match(evaluationSection, /--input packages\/desktop\/test-results\/perf-results\/fast\/fast\.raw\.json/)
  assert.match(evaluationSection, /--thresholds perf\/soak\/thresholds-fast\.json/)
  assert.match(artifactSection, /if: always\(\)/)
  assert.match(artifactSection, /if-no-files-found: error/)
  assert.match(artifactSection, /perf-results\/fast-evaluation\.json/)
  assert.match(artifactSection, /packages\/desktop\/test-results\/perf-results\/fast\//)
})

test('legacy reference performance gate is not an automatic PR gate', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-gate.yml', import.meta.url),
    'utf8'
  )

  assert.doesNotMatch(workflow, /^\x20{2}pull_request:/m)
  assert.match(workflow, /^\x20{2}workflow_dispatch:/m)
})

test('tab switch sampling plan enforces 50-60 measured samples and warmup separation', async() => {
  assert.ok(
    FAST_TAB_SWITCH_SAMPLE_COUNT >= 50 && FAST_TAB_SWITCH_SAMPLE_COUNT <= 60,
    `expected 50-60 samples, got ${FAST_TAB_SWITCH_SAMPLE_COUNT}`
  )
  assert.ok(
    FAST_TAB_SWITCH_WARMUP_COUNT >= 3,
    `expected at least 3 warmup rounds, got ${FAST_TAB_SWITCH_WARMUP_COUNT}`
  )

  const plan = createTabSwitchSamplingPlan()
  assert.deepEqual(plan, {
    warmupCount: FAST_TAB_SWITCH_WARMUP_COUNT,
    sampleCount: FAST_TAB_SWITCH_SAMPLE_COUNT,
    totalIterations: FAST_TAB_SWITCH_WARMUP_COUNT + FAST_TAB_SWITCH_SAMPLE_COUNT
  })
  assert.throws(() => createTabSwitchSamplingPlan({ warmupCount: -1 }), /warmup/)
  assert.throws(() => createTabSwitchSamplingPlan({ sampleCount: 19 }), /sample/)

  const phases: string[] = []
  const recordedIndices: number[] = []
  await runTabSwitchSampling(async(step) => {
    phases.push(step.phase)
    if (step.phase === 'measure') {
      assert.equal(typeof step.measuredIndex, 'number')
      recordedIndices.push(step.measuredIndex as number)
    } else {
      assert.equal(step.measuredIndex, undefined)
    }
  })
  assert.equal(
    phases.filter((phase) => phase === 'warmup').length,
    FAST_TAB_SWITCH_WARMUP_COUNT
  )
  assert.equal(
    phases.filter((phase) => phase === 'measure').length,
    FAST_TAB_SWITCH_SAMPLE_COUNT
  )
  assert.deepEqual(
    phases,
    [
      ...Array.from({ length: FAST_TAB_SWITCH_WARMUP_COUNT }, () => 'warmup'),
      ...Array.from({ length: FAST_TAB_SWITCH_SAMPLE_COUNT }, () => 'measure')
    ]
  )
  assert.deepEqual(
    recordedIndices,
    Array.from({ length: FAST_TAB_SWITCH_SAMPLE_COUNT }, (_, index) => index)
  )
})

test('fast-gate desktop collector uses runTabSwitchSampling and only records measured phases', () => {
  const spec = readFileSync(
    new URL('../../packages/desktop/test/e2e/performance-fast-gate.spec.ts', import.meta.url),
    'utf8'
  )
  assert.match(spec, /runTabSwitchSampling/)
  assert.match(spec, /step\.phase === 'measure'/)
})

test('workflow runs single build, 4 parallel intact shard collectors, and fail-closed evaluate', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-fast-gate.yml', import.meta.url),
    'utf8'
  )

  assert.match(workflow, /^ {2}build:$/m)
  assert.match(workflow, /^ {2}collect:$/m)
  assert.match(workflow, /^ {2}evaluate:$/m)
  assert.match(workflow, /needs:\s*build/)
  assert.match(workflow, /needs:\s*\[build,\s*collect\]/)
  assert.match(workflow, /fail-fast:\s*false/)
  assert.match(workflow, /shard:\s*\[document,\s*tabs,\s*diagram,\s*memory\]/)
  assert.match(workflow, /INKIVA_PERF_FAST_GATE_SHARD:\s*\$\{\{\s*matrix\.shard\s*\}\}/)
  assert.match(workflow, /desktop-fast-gate-build/)
  assert.match(workflow, /packages\/desktop\/out\//)
  assert.match(workflow, /scripts\/mergeFastGateShards\.ts/)
  assert.match(workflow, /--require-shards/)
  assert.match(workflow, /INKIVA_PERF_GRAPHICS_BACKEND:\s*['"]swiftshader['"]/)
  assert.match(workflow, /INKIVA_PERF_SOURCE_COMMIT:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/)
  assert.match(workflow, /desktop-performance-fast-shard-\$\{\{\s*matrix\.shard\s*\}\}/)

  const evaluateStart = workflow.indexOf('  evaluate:')
  assert.ok(evaluateStart >= 0, 'evaluate job must exist')
  const evaluateSection = workflow.slice(evaluateStart)
  assert.match(evaluateSection, /if:\s*always\(\)/)
  assert.match(evaluateSection, /if-no-files-found:\s*error/)
  assert.match(evaluateSection, /perf-results\/shards\//)

  const spec = readFileSync(
    new URL('../../packages/desktop/test/e2e/performance-fast-gate.spec.ts', import.meta.url),
    'utf8'
  )
  assert.match(spec, /INKIVA_PERF_FAST_GATE_SHARD/)
  assert.match(spec, /parseFastGateShard/)
  assert.match(spec, /collectDiagramSamples/)
})

test('thresholds-fast.json preserves minimumSamples=20 hard gate contract', () => {
  const thresholds = JSON.parse(
    readFileSync(new URL('./thresholds-fast.json', import.meta.url), 'utf8')
  ) as { minimumSamples: number }
  assert.equal(thresholds.minimumSamples, 20)
})

test('document sampling plan enforces 2 warmups and 30 measured samples', async() => {
  assert.equal(FAST_DOCUMENT_WARMUP_COUNT, 2)
  assert.equal(FAST_DOCUMENT_SAMPLE_COUNT, 30)
  for (const metric of [
    'document.50k.firstScreen',
    'document.50k.editable',
    'core.input.latency',
    'document.50k.scrollFps',
    'search.folder.firstBatch',
    'save.50k',
    'save.unchangedByteDrift'
  ]) {
    assert.equal(getRequiredFastSampleCount(metric), 30, `${metric} must require 30 samples`)
  }
  assert.equal(getRequiredFastSampleCount('diagram.placeholder'), 20)
  assert.equal(getRequiredFastSampleCount('memory.coldTabBytes'), 20)

  const plan = createDocumentSamplingPlan()
  assert.deepEqual(plan, {
    warmupCount: 2,
    sampleCount: 30,
    totalIterations: 32
  })
  assert.throws(() => createDocumentSamplingPlan({ warmupCount: -1 }), /warmup/)
  assert.throws(() => createDocumentSamplingPlan({ sampleCount: 19 }), /sample/)

  const phases: string[] = []
  const measuredIndices: number[] = []
  await runDocumentSampling(async(step) => {
    phases.push(step.phase)
    if (step.phase === 'measure') {
      measuredIndices.push(step.measuredIndex as number)
    } else {
      assert.equal(step.measuredIndex, undefined)
    }
  })
  assert.deepEqual(phases, [
    'warmup',
    'warmup',
    ...Array.from({ length: 30 }, () => 'measure')
  ])
  assert.deepEqual(
    measuredIndices,
    Array.from({ length: 30 }, (_, index) => index)
  )
})

test('workflow locks Xvfb screen geometry, uses deterministic switches, and performs bounded single-shard retry', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/performance-fast-gate.yml', import.meta.url),
    'utf8'
  )
  assert.match(
    workflow,
    /xvfb-run --auto-servernum -s "-screen 0 1280x720x24 -nolisten tcp"/
  )
  assert.match(workflow, /--shard\s+["']?\$\{\{\s*matrix\.shard\s*\}\}["']?/)
  assert.match(workflow, /fast\.attempt-1\.raw\.json/)
  assert.match(workflow, /--attempt\s+2/)
  assert.match(workflow, /--first-attempt-evaluation/)
  assert.match(workflow, /retryEligible/)
  assert.match(workflow, /name:\s*Desktop PR fast hard gate/)
  assert.doesNotMatch(workflow, /::warning::/)

  const spec = readFileSync(
    new URL('../../packages/desktop/test/e2e/performance-fast-gate.spec.ts', import.meta.url),
    'utf8'
  )
  assert.match(spec, /data-diagram-placeholder-attached-at/)
  assert.match(spec, /placeholderAttachedAt\s*-\s*editorMilestones\.timestamps\.openStartAt/)
  assert.match(spec, /runDocumentSampling/)
  assert.match(spec, /searchInput\.fill\(''\)\s*\n\s*await waitForPaint\(page\)\s*\n\s*const scrollFps = await measureElementScrollFps/)
  for (const flag of [
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-dev-shm-usage'
  ]) {
    assert.ok(spec.includes(flag), `performanceGraphicsSwitches must include ${flag}`)
  }
})
