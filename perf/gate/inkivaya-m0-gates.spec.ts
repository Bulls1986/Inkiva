import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  INKIVAYA_M0_GATES,
  L0_KERNEL_GATE_IDS,
  buildMuyaBaseline01RawSeries,
  countUnchangedParagraphByteDrift,
  evaluateInkivayaM0Gates
} from './inkivaya-m0-gates.ts'

function buildHealthySeries(): Record<string, number[]> {
  const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
  return {
    'G1-typing-p50': rep(0.3),
    'G1-typing-p95': rep(1.1),
    'G1-typing-p99': rep(1.9),
    'G1-typing-max': rep(4.5),
    'G1-typing-over32ms': rep(1.2),
    'G2a-editable-p95': rep(14),
    'G2a-editable-max': rep(24),
    'G2b-mixed-8tab-p95': rep(12),
    'G3-save-main-p95': rep(0.8),
    'G3-save-git-drift': [0],
    'G7-search-p95': rep(5.5),
    'G4-scroll-min-fps': rep(59.8),
    'G4-scroll-blank-frames': [0],
    'G4-scroll-outline-drift': [0],
    'G4-scroll-consecutive-slow-pairs': [0],
    'G4-scroll-hard-spikes': [0],
    'G5-heap-delta-500k-mb': [14.2],
    'G5-cold-tab-mb': [1.4],
    'G6-ime-dropped-chars': [0],
    'G6-ime-caret-drift': [0],
    'G6-ime-ghost-chars': [0],
    'L0-incremental-full-dom-rebuild': [0]
  }
}

describe('Inkivaya M0 10x-100x performance gate suite', () => {
  it('fails closed on Muya BASELINE-01 (proving Red before Green)', () => {
    const report = evaluateInkivayaM0Gates(buildMuyaBaseline01RawSeries(), 'muya-baseline-01')
    assert.equal(report.overall, 'FAIL')
    assert.ok(report.failed >= 11, `expected >=11 failing gates on Muya baseline, got ${report.failed}`)

    const byId = new Map(report.gates.map((g) => [g.id, g]))
    assert.equal(byId.get('G1-typing-p50')?.status, 'FAIL')
    assert.equal(byId.get('G1-typing-p95')?.status, 'FAIL')
    assert.equal(byId.get('G1-typing-p99')?.status, 'FAIL')
    assert.equal(byId.get('G1-typing-max')?.status, 'FAIL')
    assert.equal(byId.get('G1-typing-over32ms')?.status, 'FAIL')
    assert.equal(byId.get('G2a-editable-p95')?.status, 'FAIL')
    assert.equal(byId.get('G2b-mixed-8tab-p95')?.status, 'FAIL')
    assert.equal(byId.get('G3-save-main-p95')?.status, 'FAIL')
    assert.equal(byId.get('G7-search-p95')?.status, 'FAIL')
    assert.equal(byId.get('G4-scroll-min-fps')?.status, 'FAIL')
    assert.equal(byId.get('G5-heap-delta-500k-mb')?.status, 'FAIL')
  })

  it('passes when Inkivaya meets all G1-G7 hard gates and reports speedup multipliers', () => {
    const series = buildHealthySeries()
    const { 'G7-search-p95': searchSamples, ...rest } = series
    const report = evaluateInkivayaM0Gates(
      {
        series: {
          ...rest,
          'G3b-search-p95': searchSamples // verify alias G3b -> G7 works
        }
      },
      'inkivaya'
    )
    assert.equal(report.overall, 'PASS')
    assert.equal(report.passed, INKIVAYA_M0_GATES.length)
    assert.equal(report.failed, 0)
    assert.equal(report.unverified, 0)

    const byId = new Map(report.gates.map((g) => [g.id, g]))
    assert.ok((byId.get('G1-typing-p50')?.speedupX ?? 0) >= 100)
    assert.ok((byId.get('G2b-mixed-8tab-p95')?.speedupX ?? 0) >= 100)
    assert.ok((byId.get('G3-save-main-p95')?.speedupX ?? 0) >= 100)
    assert.ok((byId.get('G7-search-p95')?.speedupX ?? 0) >= 45)
  })

  it('fails closed on missing metrics or insufficient samples', () => {
    const report = evaluateInkivayaM0Gates(
      { series: { 'G1-typing-p50': [0.2, 0.3] } },
      'inkivaya-partial'
    )
    assert.equal(report.overall, 'FAIL')
    assert.ok(report.unverified === INKIVAYA_M0_GATES.length)
  })

  it('fails closed on G6 IME ghost characters', () => {
    const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
    const report = evaluateInkivayaM0Gates(
      {
        series: {
          'G1-typing-p50': rep(0.3),
          'G1-typing-p95': rep(1.1),
          'G1-typing-p99': rep(1.9),
          'G1-typing-max': rep(4.5),
          'G1-typing-over32ms': rep(1.2),
          'G2a-editable-p95': rep(14),
          'G2a-editable-max': rep(24),
          'G2b-mixed-8tab-p95': rep(12),
          'G3-save-main-p95': rep(0.8),
          'G3-save-git-drift': [0],
          'G7-search-p95': rep(5.5),
          'G4-scroll-min-fps': rep(59.8),
          'G4-scroll-blank-frames': [0],
          'G4-scroll-outline-drift': [0],
          'G4-scroll-consecutive-slow-pairs': [0],
          'G4-scroll-hard-spikes': [0],
          'G5-heap-delta-500k-mb': [14.2],
          'G5-cold-tab-mb': [1.4],
          'G6-ime-dropped-chars': [0],
          'G6-ime-caret-drift': [0],
          'G6-ime-ghost-chars': [1]
        }
      },
      'inkivaya-ghost'
    )
    assert.equal(report.overall, 'FAIL')
    const byId = new Map(report.gates.map((g) => [g.id, g]))
    assert.equal(byId.get('G6-ime-ghost-chars')?.status, 'FAIL')
  })

  it('detects byte drift on untouched paragraphs while ignoring edited indices', () => {
    const orig = ['第一段 **加粗**', '第二段 *斜体*', '第三段 `code`']
    const cleanSave = ['第一段 **加粗**', '第二段 *已修改*', '第三段 `code`']
    const driftedSave = ['第一段 __加粗__', '第二段 *已修改*', '第三段 `code`']

    assert.equal(countUnchangedParagraphByteDrift(orig, cleanSave, new Set([1])), 0)
    assert.equal(countUnchangedParagraphByteDrift(orig, driftedSave, new Set([1])), 1)
  })

  it('fails closed on G4 consecutive slow frame pairs and hard spike frames', () => {
    const rep = (val: number, n = 20) => Array.from({ length: n }, () => val)
    const baseSeries = {
      'G1-typing-p50': rep(0.3),
      'G1-typing-p95': rep(1.1),
      'G1-typing-p99': rep(1.9),
      'G1-typing-max': rep(4.5),
      'G1-typing-over32ms': rep(1.2),
      'G2a-editable-p95': rep(14),
      'G2a-editable-max': rep(24),
      'G2b-mixed-8tab-p95': rep(12),
      'G3-save-main-p95': rep(0.8),
      'G3-save-git-drift': [0],
      'G7-search-p95': rep(5.5),
      'G4-scroll-min-fps': rep(59.8),
      'G4-scroll-blank-frames': [0],
      'G4-scroll-outline-drift': [0],
      'G4-scroll-consecutive-slow-pairs': [0],
      'G4-scroll-hard-spikes': [0],
      'G5-heap-delta-500k-mb': [14.2],
      'G5-cold-tab-mb': [1.4],
      'G6-ime-dropped-chars': [0],
      'G6-ime-caret-drift': [0],
      'G6-ime-ghost-chars': [0]
    }

    const slowPairReport = evaluateInkivayaM0Gates(
      { series: { ...baseSeries, 'G4-scroll-consecutive-slow-pairs': [1] } },
      'inkivaya-slow-pair'
    )
    assert.equal(slowPairReport.overall, 'FAIL')
    assert.equal(
      slowPairReport.gates.find((g) => g.id === 'G4-scroll-consecutive-slow-pairs')?.status,
      'FAIL'
    )

    const hardSpikeReport = evaluateInkivayaM0Gates(
      { series: { ...baseSeries, 'G4-scroll-hard-spikes': [1] } },
      'inkivaya-hard-spike'
    )
    assert.equal(hardSpikeReport.overall, 'FAIL')
    assert.equal(
      hardSpikeReport.gates.find((g) => g.id === 'G4-scroll-hard-spikes')?.status,
      'FAIL'
    )
  })

  it('rejects L0-incremental-full-dom-rebuild, G3-save-git-drift, and G5-cold-tab-mb >= 2MB', () => {
    const base = buildHealthySeries()

    const driftReport = evaluateInkivayaM0Gates(
      { series: { ...base, 'G3-save-git-drift': [1] } },
      'inkivaya-drift'
    )
    assert.equal(driftReport.overall, 'FAIL')
    assert.equal(driftReport.gates.find((g) => g.id === 'G3-save-git-drift')?.status, 'FAIL')

    const rebuildReport = evaluateInkivayaM0Gates(
      { series: { ...base, 'L0-incremental-full-dom-rebuild': [1] } },
      'inkivaya-rebuild'
    )
    assert.equal(rebuildReport.overall, 'FAIL')
    assert.equal(
      rebuildReport.gates.find((g) => g.id === 'L0-incremental-full-dom-rebuild')?.status,
      'FAIL'
    )

    const coldTabReport = evaluateInkivayaM0Gates(
      { series: { ...base, 'G5-cold-tab-mb': [2] } },
      'inkivaya-cold-tab'
    )
    assert.equal(coldTabReport.overall, 'FAIL')
    assert.equal(coldTabReport.gates.find((g) => g.id === 'G5-cold-tab-mb')?.status, 'FAIL')
  })

  it('evaluates only L0_KERNEL_GATE_IDS when gateIds option is provided', () => {
    const base = buildHealthySeries()
    const l0Only: Record<string, number[]> = {}
    for (const id of L0_KERNEL_GATE_IDS) {
      l0Only[id] = base[id]
    }
    const report = evaluateInkivayaM0Gates({ series: l0Only }, 'inkivaya-l0', {
      gateIds: L0_KERNEL_GATE_IDS
    })
    assert.equal(report.overall, 'PASS')
    assert.equal(report.gates.length, L0_KERNEL_GATE_IDS.length)
    assert.equal(report.unverified, 0)
    assert.equal(report.failed, 0)
  })
})
