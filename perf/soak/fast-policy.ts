export const FAST_GATE_MODE = 'pr-smoke' as const
export const FAST_GATE_DURATION_MS = 10 * 60 * 1000
export const FAST_GATE_WORKFLOW_TIMEOUT_MINUTES = 15
export const FAST_GATE_HEARTBEAT_INTERVAL_MS = 1000
export const FAST_DEFAULT_SAMPLE_COUNT = 20 as const
export const FAST_DOCUMENT_WARMUP_COUNT = 2 as const
export const FAST_DOCUMENT_SAMPLE_COUNT = 30 as const
export const FAST_TAB_SWITCH_WARMUP_COUNT = 4 as const
export const FAST_TAB_SWITCH_SAMPLE_COUNT = 60 as const

export const FAST_DOCUMENT_METRICS = [
  'document.50k.firstScreen',
  'document.50k.editable',
  'core.input.latency',
  'document.50k.scrollFps',
  'search.folder.firstBatch',
  'save.50k',
  'save.unchangedByteDrift'
] as const

export const FAST_TAB_SWITCH_METRICS = [
  'tabs.8.warmSwitch',
  'tabs.8.coldSwitch',
  'tabs.8.switch',
  'tabs.8.freeze'
] as const

const documentMetricSet = new Set<string>(FAST_DOCUMENT_METRICS)
const tabSwitchMetricSet = new Set<string>(FAST_TAB_SWITCH_METRICS)

/**
 * These are the minimum metric families that the PR fast gate must observe.
 * The evaluator treats every one as a hard gate and fails closed when a
 * series is missing, malformed, or has fewer than its required samples
 * (20 by default, 60 for tabs.8.*).
 */
export const FAST_GATE_REQUIRED_METRICS = [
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
] as const

export type FastGateMode = typeof FAST_GATE_MODE
export type FastGateEnvironment = NodeJS.ProcessEnv & {
  INKIVA_PERF_MODE?: string
  INKIVA_PERF_RUNNER_LABEL?: string
}

export const resolveFastGateMode = (
  environment: FastGateEnvironment = process.env as FastGateEnvironment
): FastGateMode => {
  if (environment.INKIVA_PERF_MODE !== FAST_GATE_MODE) {
    throw new Error('only pr-smoke performance mode is supported')
  }
  return FAST_GATE_MODE
}

export const resolveFastGateDurationMs = (
  environment: FastGateEnvironment = process.env as FastGateEnvironment
): number => {
  resolveFastGateMode(environment)
  return FAST_GATE_DURATION_MS
}

export const getRequiredFastSampleCount = (metric: string): number => {
  if (tabSwitchMetricSet.has(metric)) return FAST_TAB_SWITCH_SAMPLE_COUNT
  if (documentMetricSet.has(metric)) return FAST_DOCUMENT_SAMPLE_COUNT
  return FAST_DEFAULT_SAMPLE_COUNT
}

export interface DocumentSamplingPlanOptions {
  warmupCount?: number
  sampleCount?: number
}

export interface DocumentSamplingPlan {
  warmupCount: number
  sampleCount: number
  totalIterations: number
}

export interface DocumentSamplingStep {
  phase: 'warmup' | 'measure'
  iteration: number
  measuredIndex?: number
}

/**
 * Build a deterministic warmup + measurement plan for the 50k document shard
 * so cold filesystem / SwiftShader JIT jitter settles before samples are recorded.
 */
export const createDocumentSamplingPlan = (
  options: DocumentSamplingPlanOptions = {}
): DocumentSamplingPlan => {
  const warmupCount = options.warmupCount ?? FAST_DOCUMENT_WARMUP_COUNT
  const sampleCount = options.sampleCount ?? FAST_DOCUMENT_SAMPLE_COUNT

  if (!Number.isInteger(warmupCount) || warmupCount < 0) {
    throw new Error('document warmup count must be a non-negative integer')
  }
  if (!Number.isInteger(sampleCount) || sampleCount < FAST_DEFAULT_SAMPLE_COUNT) {
    throw new Error('document sample count must be an integer of at least 20')
  }

  return {
    warmupCount,
    sampleCount,
    totalIterations: warmupCount + sampleCount
  }
}

export const runDocumentSampling = async(
  runIteration: (step: DocumentSamplingStep) => Promise<void>,
  plan: DocumentSamplingPlan = createDocumentSamplingPlan()
): Promise<void> => {
  for (let warmupIndex = 0; warmupIndex < plan.warmupCount; warmupIndex += 1) {
    await runIteration({
      phase: 'warmup',
      iteration: warmupIndex
    })
  }
  for (let sampleIndex = 0; sampleIndex < plan.sampleCount; sampleIndex += 1) {
    await runIteration({
      phase: 'measure',
      iteration: plan.warmupCount + sampleIndex,
      measuredIndex: sampleIndex
    })
  }
}

export interface TabSwitchSamplingPlanOptions {
  warmupCount?: number
  sampleCount?: number
}

export interface TabSwitchSamplingPlan {
  warmupCount: number
  sampleCount: number
  totalIterations: number
}

export interface TabSwitchSamplingStep {
  phase: 'warmup' | 'measure'
  iteration: number
  measuredIndex?: number
}

/**
 * Build a deterministic warmup + measurement plan for 8-tab switching so
 * cold first-switch / SwiftShader JIT jitter settles before samples are recorded.
 */
export const createTabSwitchSamplingPlan = (
  options: TabSwitchSamplingPlanOptions = {}
): TabSwitchSamplingPlan => {
  const warmupCount = options.warmupCount ?? FAST_TAB_SWITCH_WARMUP_COUNT
  const sampleCount = options.sampleCount ?? FAST_TAB_SWITCH_SAMPLE_COUNT

  if (!Number.isInteger(warmupCount) || warmupCount < 0) {
    throw new Error('tab switch warmup count must be a non-negative integer')
  }
  if (!Number.isInteger(sampleCount) || sampleCount < FAST_DEFAULT_SAMPLE_COUNT) {
    throw new Error('tab switch sample count must be an integer of at least 20')
  }

  return {
    warmupCount,
    sampleCount,
    totalIterations: warmupCount + sampleCount
  }
}

export const runTabSwitchSampling = async(
  runIteration: (step: TabSwitchSamplingStep) => Promise<void>,
  plan: TabSwitchSamplingPlan = createTabSwitchSamplingPlan()
): Promise<void> => {
  for (let warmupIndex = 0; warmupIndex < plan.warmupCount; warmupIndex += 1) {
    await runIteration({
      phase: 'warmup',
      iteration: warmupIndex
    })
  }
  for (let sampleIndex = 0; sampleIndex < plan.sampleCount; sampleIndex += 1) {
    await runIteration({
      phase: 'measure',
      iteration: plan.warmupCount + sampleIndex,
      measuredIndex: sampleIndex
    })
  }
}
