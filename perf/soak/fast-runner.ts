import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

import { evaluatePerformanceGateInput } from '../gate/evaluate.js'
import {
  parsePerformanceGateConfig,
  type GateFailure,
  type PerformanceGateEvaluation,
  type MetricUnit,
  type PerformanceGateReport
} from '../gate/contract.js'
import {
  createPerformanceGateReport,
  PerformanceSampleCollector,
  writePerformanceGateReport,
  type PerformanceGateReportMetadata
} from '../gate/runner.js'
import { mergePerformanceTraceReports } from '../gate/trace-input.js'
import { readBenchmarkProvenance } from '../gate/provenance.js'
import { getFastFixtureHashes } from '../gate/fixture-provenance.js'
import {
  FAST_GATE_MODE,
  FAST_GATE_REQUIRED_METRICS,
  resolveFastGateMode,
  type FastGateEnvironment
} from './fast-policy.js'
import {
  FAST_GATE_REQUIRED_GRAPHICS_BACKEND,
  buildShardGateConfig,
  isRetryableContinuousGate,
  parseFastGateShard,
  validateFastGateShardSources,
  type FastGateShard
} from './fast-shards.js'

const currentDirectory = dirname(fileURLToPath(import.meta.url))
const thresholdsPath = resolve(currentDirectory, 'thresholds-fast.json')
const fastThresholds = parsePerformanceGateConfig(
  JSON.parse(readFileSync(thresholdsPath, 'utf8')) as unknown
)
const packagePath = resolve(currentDirectory, '../../package.json')
const packageJson = JSON.parse(readFileSync(packagePath, 'utf8')) as { version?: unknown }
const productVersion = packageJson.version
if (typeof productVersion !== 'string' || productVersion.trim() === '') {
  throw new Error('package.json version is missing')
}
const requiredMetricSet = new Set<string>(FAST_GATE_REQUIRED_METRICS)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isMetricUnit = (value: unknown): value is MetricUnit =>
  value === 'ms' || value === 'count' || value === 'bytes' || value === 'ratio'

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/**
 * Collect only the fast gate's declared metric families. Unknown event kinds
 * are ignored, while malformed metric samples are rejected so an unsupported
 * or broken capture cannot silently turn into a passing result.
 */
export const collectFastPerformanceReportSamples = (
  report: unknown,
  collector: PerformanceSampleCollector
): void => {
  if (!isRecord(report) || !Array.isArray(report.traces)) {
    throw new Error('fast performance report traces must be an array')
  }

  for (const [traceIndex, trace] of report.traces.entries()) {
    if (!isRecord(trace) || !Array.isArray(trace.events)) {
      throw new Error('fast performance trace ' + traceIndex + '.events must be an array')
    }

    for (const event of trace.events) {
      if (!isRecord(event) || event.name !== 'metric_sample') continue
      if (!isRecord(event.metadata)) {
        throw new Error('metric_sample metadata must be an object')
      }

      const metric = event.metadata.metric
      const unit = event.metadata.unit
      const value = event.metadata.value
      if (typeof metric !== 'string' || metric.trim() === '') {
        throw new Error('metric_sample metric must be a non-empty string')
      }
      if (!isMetricUnit(unit)) {
        throw new Error('metric_sample unit is invalid')
      }
      if (!isFiniteNonNegative(value)) {
        throw new Error('metric_sample value must be finite and non-negative')
      }
      if (requiredMetricSet.has(metric)) {
        collector.add(metric, unit, value)
      }
    }
  }
}

export const createFastPerformanceGateReport = (
  input: unknown,
  metadata: PerformanceGateReportMetadata
): PerformanceGateReport => {
  const collector = new PerformanceSampleCollector()
  collectFastPerformanceReportSamples(input, collector)
  return createPerformanceGateReport(collector, metadata)
}

export interface FirstAttemptProvenance {
  rawArtifact: string
  observed: Record<string, number>
  failures: GateFailure[]
}

export interface ShardGateEvaluation extends PerformanceGateEvaluation {
  shard: FastGateShard
  attempt: 1 | 2
  retried: boolean
  retryEligible: boolean
  firstAttempt?: FirstAttemptProvenance
}

export const evaluateFastPerformanceGate = (report: unknown): PerformanceGateEvaluation =>
  evaluatePerformanceGateInput(report, fastThresholds)

export const evaluateFastShardGate = (
  report: unknown,
  shard: FastGateShard,
  options: { attempt?: 1 | 2; firstAttempt?: FirstAttemptProvenance } = {}
): ShardGateEvaluation => {
  const attempt = options.attempt ?? 1
  if (attempt !== 1 && attempt !== 2) {
    throw new Error('fast gate shard attempt must be 1 or 2')
  }
  const shardConfig = buildShardGateConfig(fastThresholds, shard)
  const evaluation = evaluatePerformanceGateInput(report, shardConfig)
  const retryableGateIds = new Set(
    shardConfig.levels[evaluation.level].gates
      .filter((gate) => isRetryableContinuousGate(gate))
      .map((gate) => gate.id)
  )
  const retryEligible =
    attempt === 1 &&
    !evaluation.passed &&
    evaluation.failures.length > 0 &&
    evaluation.failures.every(
      (failure) =>
        failure.code === 'threshold-failed' &&
        failure.gateId !== undefined &&
        retryableGateIds.has(failure.gateId)
    )
  return {
    ...evaluation,
    shard,
    attempt,
    retried: attempt === 2,
    retryEligible,
    ...(options.firstAttempt === undefined ? {} : { firstAttempt: options.firstAttempt })
  }
}

const readJson = (filePath: string): unknown => {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as unknown
  } catch (error) {
    throw new Error(
      'could not read JSON from ' +
        filePath +
        ': ' +
        (error instanceof Error ? error.message : String(error)),
      { cause: error }
    )
  }
}

const readTraceDirectory = (inputPath: string): unknown => {
  const entries = readdirSync(inputPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .filter((entry) => !entry.name.endsWith('.raw.json'))
    .filter((entry) => !entry.name.includes('evaluation'))
    .filter((entry) => !entry.name.includes('report'))
    .map((entry) => join(inputPath, entry.name))
    .sort()

  if (entries.length === 0) {
    throw new Error('fast performance capture produced no trace reports')
  }
  return mergePerformanceTraceReports(entries.map((filePath) => readJson(filePath)))
}

const readTraceInput = (inputPath: string): unknown => {
  const resolvedPath = resolve(inputPath)
  const stat = statSync(resolvedPath)
  return stat.isDirectory() ? readTraceDirectory(resolvedPath) : readJson(resolvedPath)
}

const createFastMetadata = (
  environment: FastGateEnvironment,
  input?: unknown,
  requireShards = false
): PerformanceGateReportMetadata => {
  resolveFastGateMode(environment)
  const provenance = readBenchmarkProvenance({
    repoRoot: resolve(currentDirectory, '../..'),
    runMode: FAST_GATE_MODE,
    warmState: 'mixed',
    environment,
    fixtureHashes: getFastFixtureHashes()
  })
  const rawShardSources = isRecord(input) ? input.shardSources : undefined
  if (requireShards || rawShardSources !== undefined) {
    const shards = validateFastGateShardSources(
      rawShardSources,
      requireShards ? provenance.sourceCommit : undefined
    )
    provenance.shards = shards
  }
  return {
    productVersion,
    suite: 'inkiva-desktop-fast-pr-smoke',
    level: 'P0',
    provenance,
    environment: {
      os: process.platform,
      cpu: process.arch,
      memory: Math.round(os.totalmem() / (1024 * 1024 * 1024)) + ' GB CI host',
      disk: 'CI workspace',
      gpu: 'CI virtual display',
      display: 'CI virtual display',
      power: 'CI',
      network: 'offline',
      runner: environment.INKIVA_PERF_RUNNER_LABEL?.trim() || FAST_GATE_MODE
    }
  }
}

interface CliOptions {
  inputPath: string
  thresholdsPath?: string
  outputPath: string
  reportOutputPath: string
  requireShards: boolean
  shard?: FastGateShard
  attempt: 1 | 2
  firstAttemptEvaluationPath?: string
}

const parseAttempt = (raw: string): 1 | 2 => {
  if (raw === '1') return 1
  if (raw === '2') return 2
  throw new Error('invalid --attempt value: ' + raw + '; expected 1 or 2')
}

const parseArgs = (args: string[]): CliOptions => {
  const options: Partial<CliOptions> & { requireShards: boolean; attempt: 1 | 2 } = {
    requireShards: false,
    attempt: 1
  }
  let attemptProvided = false
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === '--require-shards') {
      options.requireShards = true
      continue
    }
    const value = args[index + 1]
    if (argument === '--input' && value) options.inputPath = value
    else if (argument === '--thresholds' && value) options.thresholdsPath = value
    else if (argument === '--output' && value) options.outputPath = value
    else if (argument === '--report-output' && value) options.reportOutputPath = value
    else if (argument === '--shard' && value) {
      const parsed = parseFastGateShard(value)
      if (parsed === null) throw new Error('missing --shard value')
      options.shard = parsed
    } else if (argument === '--attempt' && value) {
      options.attempt = parseAttempt(value)
      attemptProvided = true
    } else if (argument === '--first-attempt-evaluation' && value) {
      options.firstAttemptEvaluationPath = value
    } else throw new Error('unknown or incomplete argument: ' + argument)
    index += 1
  }
  if (!options.inputPath || !options.outputPath || !options.reportOutputPath) {
    throw new Error(
      'usage: fast-runner.ts --input <trace-directory> --thresholds <thresholds-fast.json> --output <evaluation.json> --report-output <report.json> [--require-shards] [--shard <name> [--attempt <1|2>] [--first-attempt-evaluation <path>]]'
    )
  }
  if (!options.shard && (attemptProvided || options.firstAttemptEvaluationPath !== undefined)) {
    throw new Error('--attempt and --first-attempt-evaluation require --shard')
  }
  if (options.shard && options.requireShards) {
    throw new Error('--shard cannot be combined with --require-shards')
  }
  if (options.firstAttemptEvaluationPath !== undefined && options.attempt !== 2) {
    throw new Error('--first-attempt-evaluation requires --attempt 2')
  }
  return options as CliOptions
}

const readFirstAttemptProvenance = (filePath: string): FirstAttemptProvenance => {
  const parsed = readJson(resolve(filePath))
  if (!isRecord(parsed) || !isRecord(parsed.observed) || !Array.isArray(parsed.failures)) {
    throw new Error('first attempt evaluation JSON is invalid: ' + filePath)
  }
  return {
    rawArtifact: 'fast.attempt-1.raw.json',
    observed: parsed.observed as Record<string, number>,
    failures: parsed.failures as GateFailure[]
  }
}

const validateSingleShardMetadata = (
  input: unknown,
  shard: FastGateShard,
  expectedSourceCommit?: string
): void => {
  if (!isRecord(input) || !isRecord(input.shardMetadata)) {
    throw new Error('single-shard input is missing shardMetadata')
  }
  const meta = input.shardMetadata
  if (meta.shard !== shard) {
    throw new Error('shard metadata mismatch: expected ' + shard + ', got ' + String(meta.shard))
  }
  if (meta.graphicsBackend !== FAST_GATE_REQUIRED_GRAPHICS_BACKEND) {
    throw new Error(
      'shard ' +
        shard +
        ' graphicsBackend mismatch: expected ' +
        FAST_GATE_REQUIRED_GRAPHICS_BACKEND +
        ', got ' +
        String(meta.graphicsBackend)
    )
  }
  if (expectedSourceCommit && meta.sourceCommit !== expectedSourceCommit) {
    throw new Error(
      'shard ' +
        shard +
        ' sourceCommit mismatch: expected ' +
        expectedSourceCommit +
        ', got ' +
        String(meta.sourceCommit)
    )
  }
}

export const runFastPerformanceGateCli = (
  args: string[],
  environment: FastGateEnvironment = process.env as FastGateEnvironment
): PerformanceGateEvaluation | ShardGateEvaluation => {
  const options = parseArgs(args)
  if (options.thresholdsPath !== undefined && resolve(options.thresholdsPath) !== thresholdsPath) {
    throw new Error('only thresholds-fast.json may be used by the fast performance gate')
  }
  const input = readTraceInput(options.inputPath)
  const metadata = createFastMetadata(environment, input, options.requireShards)
  const report = createFastPerformanceGateReport(input, metadata)
  writePerformanceGateReport(options.reportOutputPath, report)

  let result: PerformanceGateEvaluation | ShardGateEvaluation
  if (options.shard) {
    validateSingleShardMetadata(input, options.shard, metadata.provenance?.sourceCommit)
    const firstAttempt = options.firstAttemptEvaluationPath
      ? readFirstAttemptProvenance(options.firstAttemptEvaluationPath)
      : undefined
    result = evaluateFastShardGate(report, options.shard, {
      attempt: options.attempt,
      firstAttempt
    })
    if (result.retried) {
      console.info(
        'Shard ' +
          options.shard +
          ' confirmation retry executed (attempt 2); attempt 1 raw artifact preserved as fast.attempt-1.raw.json'
      )
    }
  } else {
    result = evaluateFastPerformanceGate(report)
  }

  mkdirSync(dirname(options.outputPath), { recursive: true })
  writeFileSync(options.outputPath, JSON.stringify(result, null, 2) + '\n', 'utf8')
  for (const failure of result.failures) {
    console.error(
      '::error title=Fast performance gate failed::' + failure.code + ': ' + failure.detail
    )
  }
  return result
}

const isMainModule =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMainModule) {
  try {
    const result = runFastPerformanceGateCli(process.argv.slice(2))
    if (!result.passed) process.exitCode = 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
