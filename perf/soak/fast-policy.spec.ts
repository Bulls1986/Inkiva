import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  FAST_GATE_REQUIRED_METRICS,
  FAST_GATE_MODE,
  FAST_GATE_DURATION_MS,
  FAST_GATE_WORKFLOW_TIMEOUT_MINUTES,
  resolveFastGateDurationMs,
  resolveFastGateMode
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
    'startup.cold.window',
    'startup.cold.editable',
    'startup.cold.mainBlock',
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
    'tabs.8.warmSwitch',
    'tabs.8.coldSwitch',
    'tabs.8.switch',
    'tabs.8.freeze',
    'memory.heapGrowth50',
    'memory.heapLinearGrowth',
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
