import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInkivayaMicrobench } from '../../packages/inkivaya/bench/m0-microbench.ts'
import {
  L0_KERNEL_GATE_IDS,
  evaluateInkivayaM0Gates,
  type GateEvaluationReport,
  type RawMetricSamples
} from './inkivaya-m0-gates.ts'

export const DEFAULT_L0_MAX_DURATION_MS = 15_000

export interface L0GateFailure {
  readonly gateId: string
  readonly status: 'FAIL' | 'UNVERIFIED'
  readonly observed: number | null
  readonly operator: string
  readonly limit: number
  readonly unit: string
  readonly reason: string
}

export interface L0KernelGateOptions {
  readonly samples?: RawMetricSamples
  readonly maxDurationMs?: number
  readonly quiet?: boolean
}

export interface L0KernelGateResult {
  readonly report: GateEvaluationReport
  readonly durationMs: number
  readonly passed: boolean
  readonly budgetExceeded: boolean
  readonly failures: L0GateFailure[]
}

export function runL0KernelGate(options: L0KernelGateOptions = {}): L0KernelGateResult {
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_L0_MAX_DURATION_MS
  const startedAt = performance.now()
  const samples = options.samples ?? runInkivayaMicrobench({ silent: options.quiet ?? false })
  const report = evaluateInkivayaM0Gates(samples, 'inkivaya-l0', {
    gateIds: L0_KERNEL_GATE_IDS
  })
  const durationMs = performance.now() - startedAt
  const budgetExceeded = durationMs > maxDurationMs

  const failures: L0GateFailure[] = report.gates
    .filter((g) => g.status !== 'PASS')
    .map((g) => ({
      gateId: g.id,
      status: g.status === 'FAIL' ? 'FAIL' : 'UNVERIFIED',
      observed: g.observed,
      operator: g.operator,
      limit: g.limit,
      unit: g.unit,
      reason: g.reason ?? `${g.status}: observed=${g.observed} ${g.operator} ${g.limit}`
    }))

  return {
    report,
    durationMs,
    passed: report.overall === 'PASS' && !budgetExceeded,
    budgetExceeded,
    failures
  }
}

function runCli(): void {
  const result = runL0KernelGate({ quiet: false })

  console.log('\n=== L0 Headless Kernel Gate Summary ===')
  for (const gate of result.report.gates) {
    const obs = gate.observed === null ? 'null' : `${gate.observed}${gate.unit}`
    console.log(
      `[${gate.status.padEnd(10)}] ${gate.id.padEnd(32)} observed=${obs.padEnd(12)} rule=${gate.operator} ${gate.limit}${gate.unit} (n=${gate.sampleCount})`
    )
  }
  console.log(
    `\nElapsed: ${result.durationMs.toFixed(1)}ms (budget: ${DEFAULT_L0_MAX_DURATION_MS}ms) | passed=${result.report.passed} failed=${result.report.failed} unverified=${result.report.unverified}`
  )

  if (!result.passed) {
    if (result.budgetExceeded) {
      console.error(
        `[FAIL] L0-duration-budget: observed=${result.durationMs.toFixed(1)}ms > limit=${DEFAULT_L0_MAX_DURATION_MS}ms`
      )
    }
    for (const f of result.failures) {
      const obs = f.observed === null ? 'null' : `${f.observed}${f.unit}`
      console.error(
        `[${f.status}] ${f.gateId}: observed=${obs} expected ${f.operator} ${f.limit}${f.unit} (${f.reason})`
      )
    }
    process.exitCode = 1
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isDirectExecution) {
  runCli()
}
