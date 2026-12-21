/**
 * Inkivaya M0 10x-100x Automated Performance Gate Evaluator (G1-G7 / G3b).
 *
 * Aligns with:
 * - /Users/bulls/workspace/shared/Inkiva/inkivaya-m0/M0-ARCH-CONTRACT.md
 * - docs/performance/BASELINE-01-POST-ARCH-GOVERNANCE.md (Muya denominator)
 *
 * Zero external dependencies. Runs directly with Node >= 22.6 (or tsx):
 *   node perf/gate/inkivaya-m0-gates.ts --self-check
 *   node perf/gate/inkivaya-m0-gates.ts --input <samples.json> [--out <report.json>]
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export type GateStatus = 'PASS' | 'FAIL' | 'UNVERIFIED'

export interface GateThresholdRule {
  readonly id: string;
  readonly alias?: string;
  readonly title: string;
  readonly unit: 'ms' | 'fps' | 'mb' | 'count' | 'ratio';
  readonly stat: 'p50' | 'p95' | 'p99' | 'max' | 'min' | 'count_over_32ms' | 'sum';
  readonly operator: 'lte' | 'lt' | 'gte' | 'eq';
  readonly limit: number;
  readonly targetSpeedupMin?: number;
  readonly targetSpeedupMax?: number;
  readonly muyaBaselineValue?: number;
  readonly muyaBaselineSource?: string;
  readonly minimumSamples?: number;
}

/**
 * Authoritative Muya BASELINE-01 denominators (docs/performance/BASELINE-01-POST-ARCH-GOVERNANCE.md).
 * Kept strictly separated from Inkivaya candidate measurements.
 */
export const MUYA_BASELINE_01 = {
  source: 'docs/performance/BASELINE-01-POST-ARCH-GOVERNANCE.md',
  // 500K / 1M typing input latency (OpenGL clean range 48-72.8 ms p95; default 500K has 778,216 ms stalls)
  g1_input_500k_p50_ms: 40,
  g1_input_500k_p95_ms: 48, // OpenGL; default backend had 778,216 ms outlier stalls
  g1_input_1m_p50_ms: 56,
  g1_input_1m_p95_ms: 64.4, // default; OpenGL 72.8 ms
  g1_input_1m_max_ms: 72, // default; OpenGL 88 ms
  // Cold open to editable (500K / 1M)
  g2a_editable_500k_p95_ms: 221.5, // default; OpenGL 239.77 ms
  g2a_editable_1m_p95_ms: 527.18, // default; OpenGL 444.15 ms
  g2a_editable_1m_max_ms: 2531.4,
  // Mixed 8-tab cold switch (500K-a 575.72 ms, overall 1,685.72 ms, 1M 1,793.99 ms)
  g2b_mixed_8tab_p95_ms: 1685.72,
  g2b_mixed_8tab_1m_p95_ms: 1793.99,
  g2b_mixed_8tab_max_ms: 1841.4,
  // Save snapshot main thread (50K Fast Gate 210.25 ms; 500K 185.07 ms; 1M 203.10 ms)
  g3_save_500k_p95_ms: 185.07,
  g3_save_1m_p95_ms: 203.1,
  g3_save_50k_p95_ms: 210.25,
  // Current-document search (500K OpenGL 379.56 ms; 1M default 452.98 ms, OpenGL 461.30 ms)
  g3b_search_500k_p95_ms: 379.56,
  g3b_search_1m_p95_ms: 452.98,
  // Scroll FPS (500K default min 36.45, 1M default min 56.07, 1M OpenGL min 52.99)
  g4_scroll_500k_min_fps: 36.45,
  g4_scroll_1m_min_fps: 56.07,
} as const

export const INKIVAYA_M0_GATES: readonly GateThresholdRule[] = [
  // G1: Typing tail latency (500K/1M + 4,000-char rich Chinese paragraph + IME)
  {
    id: 'G1-typing-p50',
    title: 'G1 打字尾延迟 p50 (500K/1M + 4K富中文长段)',
    unit: 'ms',
    stat: 'p50',
    operator: 'lte',
    limit: 0.5,
    targetSpeedupMin: 20,
    targetSpeedupMax: 100,
    muyaBaselineValue: MUYA_BASELINE_01.g1_input_1m_p50_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G1-typing-p95',
    title: 'G1 打字尾延迟 p95 (500K/1M + 4K富中文长段)',
    unit: 'ms',
    stat: 'p95',
    operator: 'lte',
    limit: 1.5,
    targetSpeedupMin: 20,
    targetSpeedupMax: 100,
    muyaBaselineValue: MUYA_BASELINE_01.g1_input_1m_p95_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G1-typing-p99',
    title: 'G1 打字尾延迟 p99 (500K/1M + 4K富中文长段)',
    unit: 'ms',
    stat: 'p99',
    operator: 'lte',
    limit: 2.5,
    targetSpeedupMin: 20,
    targetSpeedupMax: 100,
    muyaBaselineValue: MUYA_BASELINE_01.g1_input_1m_max_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G1-typing-max',
    title: 'G1 打字尾延迟 max (500K/1M + 4K富中文长段)',
    unit: 'ms',
    stat: 'max',
    operator: 'lt',
    limit: 12,
    targetSpeedupMin: 6,
    targetSpeedupMax: 100,
    muyaBaselineValue: MUYA_BASELINE_01.g1_input_1m_max_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G1-typing-over32ms',
    title: 'G1 打字 >32ms 尖峰计数',
    unit: 'count',
    stat: 'count_over_32ms',
    operator: 'eq',
    limit: 0,
    minimumSamples: 20,
  },
  // G2a: Cold open to Editable (500K/1M)
  {
    id: 'G2a-editable-p95',
    title: 'G2a 冷开至 Editable p95 (500K/1M)',
    unit: 'ms',
    stat: 'p95',
    operator: 'lte',
    limit: 20,
    targetSpeedupMin: 11,
    targetSpeedupMax: 70,
    muyaBaselineValue: MUYA_BASELINE_01.g2a_editable_1m_p95_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G2a-editable-max',
    title: 'G2a 冷开至 Editable max (500K/1M)',
    unit: 'ms',
    stat: 'max',
    operator: 'lte',
    limit: 35,
    targetSpeedupMin: 11,
    targetSpeedupMax: 70,
    muyaBaselineValue: MUYA_BASELINE_01.g2a_editable_1m_max_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  // G2b: Mixed 8-Tab cold switch to 500K/1M
  {
    id: 'G2b-mixed-8tab-p95',
    title: 'G2b 混合 8-Tab 冷切 500K/1M p95',
    unit: 'ms',
    stat: 'p95',
    operator: 'lte',
    limit: 16,
    targetSpeedupMin: 35,
    targetSpeedupMax: 110,
    muyaBaselineValue: MUYA_BASELINE_01.g2b_mixed_8tab_p95_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  // G3: Save snapshot main thread latency + 0 Git drift
  {
    id: 'G3-save-main-p95',
    title: 'G3 保存快照主线程耗时 p95 (O(1) 移交)',
    unit: 'ms',
    stat: 'p95',
    operator: 'lte',
    limit: 2,
    targetSpeedupMin: 90,
    targetSpeedupMax: 110,
    muyaBaselineValue: MUYA_BASELINE_01.g3_save_1m_p95_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G3-save-git-drift',
    title: 'G3 未编辑段落字节漂移计数 (0 Git 漂移)',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  // G7 / G3b: In-document full-text search (first-screen hits)
  {
    id: 'G7-search-p95',
    alias: 'G3b-search-p95',
    title: 'G7/G3b 文档内全文检索首屏命中 p95 (500K/1M)',
    unit: 'ms',
    stat: 'p95',
    operator: 'lte',
    limit: 8,
    targetSpeedupMin: 45,
    targetSpeedupMax: 60,
    muyaBaselineValue: MUYA_BASELINE_01.g3b_search_1m_p95_ms,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  // G4: Continuous scroll FPS + 0 blank frames + 0 outline drift
  {
    id: 'G4-scroll-min-fps',
    title: 'G4 极限持续滚动 min FPS',
    unit: 'fps',
    stat: 'min',
    operator: 'gte',
    limit: 58,
    muyaBaselineValue: MUYA_BASELINE_01.g4_scroll_500k_min_fps,
    muyaBaselineSource: MUYA_BASELINE_01.source,
    minimumSamples: 20,
  },
  {
    id: 'G4-scroll-blank-frames',
    title: 'G4 滚动白屏帧计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  {
    id: 'G4-scroll-outline-drift',
    title: 'G4 滚动大纲漂移计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  {
    id: 'G4-scroll-consecutive-slow-pairs',
    title: 'G4 滚动连续慢帧对计数 (dt[i]>17.5 && dt[i+1]>17.5)',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  {
    id: 'G4-scroll-hard-spikes',
    title: 'G4 滚动单帧硬尖峰计数 (dt>25ms)',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  // G5: Memory residency (stricter brief limit <= 18 MB; contract <= 20 MB, cold tab < 2 MB)
  {
    id: 'G5-heap-delta-500k-mb',
    title: 'G5 单开 500K V8 堆净增量 (MB)',
    unit: 'mb',
    stat: 'max',
    operator: 'lte',
    limit: 18,
    minimumSamples: 1,
  },
  {
    id: 'G5-cold-tab-mb',
    title: 'G5 冷 Tab 驻留内存上限 (MB)',
    unit: 'mb',
    stat: 'max',
    operator: 'lt',
    limit: 2,
    minimumSamples: 1,
  },
  // G6: CJK IME zero drop / zero caret drift contract
  {
    id: 'G6-ime-dropped-chars',
    title: 'G6 中文 IME 吞字计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  {
    id: 'G6-ime-caret-drift',
    title: 'G6 中文 IME 光标漂移计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  {
    id: 'G6-ime-ghost-chars',
    title: 'G6 中文 IME 幽灵字符计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
  // L0: Headless kernel incremental DOM patching contract
  {
    id: 'L0-incremental-full-dom-rebuild',
    title: 'L0 局部编辑全量 DOM 重建/rootEl 替换计数',
    unit: 'count',
    stat: 'sum',
    operator: 'eq',
    limit: 0,
    minimumSamples: 1,
  },
]

export const L0_KERNEL_GATE_IDS: readonly string[] = [
  'G1-typing-p50',
  'G1-typing-p95',
  'G1-typing-p99',
  'G1-typing-max',
  'G1-typing-over32ms',
  'G2a-editable-p95',
  'G2a-editable-max',
  'G2b-mixed-8tab-p95',
  'G3-save-main-p95',
  'G3-save-git-drift',
  'G7-search-p95',
  'G5-cold-tab-mb',
  'L0-incremental-full-dom-rebuild',
]

export interface EvaluateGatesOptions {
  /** Restrict evaluation to a subset of gate IDs (e.g. L0_KERNEL_GATE_IDS). */
  readonly gateIds?: readonly string[];
}

export interface RawMetricSamples {
  /** Map from gate ID (e.g. "G1-typing-p50") OR metric series key to raw numeric samples. */
  readonly series: Readonly<Record<string, readonly number[]>>;
}

export interface EvaluatedGateResult {
  readonly id: string;
  readonly alias?: string;
  readonly title: string;
  readonly unit: string;
  readonly stat: string;
  readonly sampleCount: number;
  readonly observed: number | null;
  readonly operator: string;
  readonly limit: number;
  readonly status: GateStatus;
  readonly muyaBaseline?: number;
  readonly speedupX?: number | null;
  readonly targetSpeedupRange?: readonly [number, number];
  readonly reason?: string;
}

export interface GateEvaluationReport {
  readonly schemaVersion: 1;
  readonly kernel: string;
  readonly evaluatedAt: string;
  readonly overall: 'PASS' | 'FAIL';
  readonly passed: number;
  readonly failed: number;
  readonly unverified: number;
  readonly gates: EvaluatedGateResult[];
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN
  const idx = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))]
}

function computeStat(raw: readonly number[], stat: GateThresholdRule['stat']): number {
  const sorted = [...raw].sort((a, b) => a - b)
  switch (stat) {
    case 'p50':
      return percentile(sorted, 50)
    case 'p95':
      return percentile(sorted, 95)
    case 'p99':
      return percentile(sorted, 99)
    case 'max':
      return sorted[sorted.length - 1]
    case 'min':
      return sorted[0]
    case 'count_over_32ms':
      return raw.filter((v) => v > 32).length
    case 'sum':
      return raw.reduce((acc, v) => acc + v, 0)
  }
}

function compareValue(observed: number, operator: GateThresholdRule['operator'], limit: number): boolean {
  switch (operator) {
    case 'lte':
      return observed <= limit
    case 'lt':
      return observed < limit
    case 'gte':
      return observed >= limit
    case 'eq':
      return observed === limit
  }
}

/**
 * Verifies unchanged-paragraph byte equality between original and saved Markdown buffers
 * to guarantee 0 Git drift on untouched regions.
 */
export function countUnchangedParagraphByteDrift(
  originalParagraphs: readonly string[],
  savedParagraphs: readonly string[],
  editedIndices: ReadonlySet<number>
): number {
  let driftCount = 0
  const len = Math.max(originalParagraphs.length, savedParagraphs.length)
  for (let i = 0; i < len; i++) {
    if (editedIndices.has(i)) continue
    const origBuf = Buffer.from(originalParagraphs[i] ?? '', 'utf8')
    const savedBuf = Buffer.from(savedParagraphs[i] ?? '', 'utf8')
    if (!origBuf.equals(savedBuf)) {
      driftCount += 1
    }
  }
  return driftCount
}

export function evaluateInkivayaM0Gates(
  input: RawMetricSamples,
  kernel = 'unknown',
  options?: EvaluateGatesOptions
): GateEvaluationReport {
  const results: EvaluatedGateResult[] = []
  let passed = 0
  let failed = 0
  let unverified = 0
  const allowedIds = options?.gateIds ? new Set(options.gateIds) : null
  const activeRules = allowedIds
    ? INKIVAYA_M0_GATES.filter((rule) => allowedIds.has(rule.id))
    : INKIVAYA_M0_GATES

  for (const rule of activeRules) {
    const raw = input.series[rule.id] ?? (rule.alias ? input.series[rule.alias] : undefined)
    const minSamples = rule.minimumSamples ?? 20

    if (!raw || raw.length === 0) {
      unverified += 1
      results.push({
        id: rule.id,
        alias: rule.alias,
        title: rule.title,
        unit: rule.unit,
        stat: rule.stat,
        sampleCount: 0,
        observed: null,
        operator: rule.operator,
        limit: rule.limit,
        status: 'UNVERIFIED',
        muyaBaseline: rule.muyaBaselineValue,
        reason: 'Missing raw samples (fail-closed)',
      })
      continue
    }

    if (raw.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      failed += 1
      results.push({
        id: rule.id,
        alias: rule.alias,
        title: rule.title,
        unit: rule.unit,
        stat: rule.stat,
        sampleCount: raw.length,
        observed: null,
        operator: rule.operator,
        limit: rule.limit,
        status: 'FAIL',
        muyaBaseline: rule.muyaBaselineValue,
        reason: 'Non-finite or invalid sample value',
      })
      continue
    }

    if (raw.length < minSamples) {
      unverified += 1
      results.push({
        id: rule.id,
        alias: rule.alias,
        title: rule.title,
        unit: rule.unit,
        stat: rule.stat,
        sampleCount: raw.length,
        observed: null,
        operator: rule.operator,
        limit: rule.limit,
        status: 'UNVERIFIED',
        muyaBaseline: rule.muyaBaselineValue,
        reason: `Insufficient samples: got ${raw.length}, need >= ${minSamples}`,
      })
      continue
    }

    const observed = Number(computeStat(raw, rule.stat).toFixed(4))
    const ok = compareValue(observed, rule.operator, rule.limit)

    let speedupX: number | null = null
    if (rule.muyaBaselineValue !== undefined && observed > 0) {
      speedupX =
        rule.unit === 'fps'
          ? Number((observed / rule.muyaBaselineValue).toFixed(2))
          : Number((rule.muyaBaselineValue / observed).toFixed(2))
    }

    if (ok) passed += 1
    else failed += 1

    results.push({
      id: rule.id,
      alias: rule.alias,
      title: rule.title,
      unit: rule.unit,
      stat: rule.stat,
      sampleCount: raw.length,
      observed,
      operator: rule.operator,
      limit: rule.limit,
      status: ok ? 'PASS' : 'FAIL',
      muyaBaseline: rule.muyaBaselineValue,
      speedupX,
      targetSpeedupRange:
        rule.targetSpeedupMin !== undefined && rule.targetSpeedupMax !== undefined
          ? [rule.targetSpeedupMin, rule.targetSpeedupMax]
          : undefined,
      reason: ok ? undefined : `Threshold missed: ${observed} ${rule.operator} ${rule.limit}`,
    })
  }

  return {
    schemaVersion: 1,
    kernel,
    evaluatedAt: new Date().toISOString(),
    overall: failed === 0 && unverified === 0 ? 'PASS' : 'FAIL',
    passed,
    failed,
    unverified,
    gates: results,
  }
}

/**
 * Generates a synthetic raw series matching Muya BASELINE-01 1M/500K numbers
 * so `--self-check` can confirm the gate suite flags real Muya bottlenecks as FAIL.
 */
export function buildMuyaBaseline01RawSeries(): RawMetricSamples {
  const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
  return {
    series: {
      'G1-typing-p50': rep(MUYA_BASELINE_01.g1_input_1m_p50_ms),
      'G1-typing-p95': rep(MUYA_BASELINE_01.g1_input_1m_p95_ms),
      'G1-typing-p99': rep(MUYA_BASELINE_01.g1_input_1m_max_ms),
      'G1-typing-max': rep(MUYA_BASELINE_01.g1_input_1m_max_ms),
      'G1-typing-over32ms': rep(48),
      'G2a-editable-p95': rep(MUYA_BASELINE_01.g2a_editable_1m_p95_ms),
      'G2a-editable-max': rep(MUYA_BASELINE_01.g2a_editable_1m_max_ms),
      'G2b-mixed-8tab-p95': rep(MUYA_BASELINE_01.g2b_mixed_8tab_p95_ms),
      'G3-save-main-p95': rep(MUYA_BASELINE_01.g3_save_1m_p95_ms),
      'G3-save-git-drift': [0],
      'G7-search-p95': rep(MUYA_BASELINE_01.g3b_search_1m_p95_ms),
      'G4-scroll-min-fps': rep(MUYA_BASELINE_01.g4_scroll_500k_min_fps),
      'G4-scroll-blank-frames': [0],
      'G4-scroll-outline-drift': [0],
      'G4-scroll-consecutive-slow-pairs': [0],
      'G4-scroll-hard-spikes': [0],
      'G5-heap-delta-500k-mb': [24],
      'G5-cold-tab-mb': [8],
      'G6-ime-dropped-chars': [0],
      'G6-ime-caret-drift': [0],
      'G6-ime-ghost-chars': [0],
      'L0-incremental-full-dom-rebuild': [0],
    },
  }
}

function runCli(): void {
  const args = process.argv.slice(2)
  if (args.includes('--self-check')) {
    const report = evaluateInkivayaM0Gates(buildMuyaBaseline01RawSeries(), 'muya-baseline-01')
    console.log(JSON.stringify(report, null, 2))
    // Expected: Muya BASELINE-01 must FAIL the 10x-100x hard gates (proving Red-before-Green).
    if (report.overall !== 'FAIL' || report.failed === 0) {
      process.exitCode = 1
    }
    return
  }

  const inputIdx = args.indexOf('--input')
  if (inputIdx === -1 || !args[inputIdx + 1]) {
    console.error('Usage: inkivaya-m0-gates.ts --self-check | --input <samples.json> [--out <report.json>] [--kernel <name>]')
    process.exitCode = 2
    return
  }

  const inputPath = resolve(args[inputIdx + 1])
  const payload = JSON.parse(readFileSync(inputPath, 'utf8')) as RawMetricSamples & { kernel?: string }
  const kernelIdx = args.indexOf('--kernel')
  const kernel = (kernelIdx !== -1 && args[kernelIdx + 1]) || payload.kernel || 'inkivaya'
  const report = evaluateInkivayaM0Gates(payload, kernel)

  const outIdx = args.indexOf('--out')
  if (outIdx !== -1 && args[outIdx + 1]) {
    writeFileSync(resolve(args[outIdx + 1]), JSON.stringify(report, null, 2) + '\n', 'utf8')
  }
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = report.overall === 'PASS' ? 0 : 1
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isDirectExecution) {
  runCli()
}
