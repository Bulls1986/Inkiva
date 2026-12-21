import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  M4_SUPPLEMENTARY_RECORD,
  SYSTEM_A_BAR_METRICS,
  SYSTEM_A_FULL_GATES,
  SYSTEM_A_META,
  SYSTEM_B_FAST_GATES,
  SYSTEM_B_META
} from '../src/lib/benchmarks'
import { postprocessStaticHtml } from '../scripts/postprocess-static-html.mjs'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')

test('benchmarks data keeps System A (21/21 real-device) and System B (24/24 CI) isolated with verified provenance', () => {
  assert.equal(SYSTEM_A_META.passed, 21)
  assert.equal(SYSTEM_A_META.failed, 0)
  assert.equal(SYSTEM_A_META.unverified, 0)
  assert.equal(SYSTEM_A_FULL_GATES.length, 21)
  assert.ok(SYSTEM_A_FULL_GATES.every((gate) => gate.status === 'PASS'))

  // Bar charts only plot metrics with explicit both-side absolute values.
  assert.equal(SYSTEM_A_BAR_METRICS.length, 4)
  for (const row of SYSTEM_A_BAR_METRICS) {
    assert.ok(row.legacyValue >= row.inkivayaValue, `${row.id} should show Inkivaya <= legacy`)
    assert.ok(row.inkivayaPercent >= 0 && row.inkivayaPercent <= 100)
    assert.ok(row.legacyPercent >= 0 && row.legacyPercent <= 100)
  }

  // Exact PR #559 verified numbers (never stale pre-PR559 prototype numbers).
  const g2b = SYSTEM_A_FULL_GATES.find((g) => g.id === 'G2b-mixed-8tab-p95')
  const g2a = SYSTEM_A_FULL_GATES.find((g) => g.id === 'G2a-editable-p95')
  const g1p95 = SYSTEM_A_FULL_GATES.find((g) => g.id === 'G1-typing-p95')
  const g3Drift = SYSTEM_A_FULL_GATES.find((g) => g.id === 'G3-save-git-drift')
  const g5Cold = SYSTEM_A_FULL_GATES.find((g) => g.id === 'G5-cold-tab-mb')
  assert.equal(g2b?.inkivayaRun1, '6.9 ms')
  assert.equal(g2b?.inkivayaRun2, '6.9 ms')
  assert.equal(g2b?.legacyMuya, '255.8 ms')
  assert.equal(g2a?.inkivayaRun1, '16.1 ms')
  assert.equal(g2a?.inkivayaRun2, '15.1 ms')
  assert.equal(g2a?.legacyMuya, '261.1 ms')
  assert.equal(g1p95?.inkivayaRun1, '0.2 ms')
  assert.equal(g1p95?.legacyMuya, '0.8 ms')
  assert.equal(g3Drift?.inkivayaRun1, '0 count')
  assert.equal(g3Drift?.legacyMuya, '1,740 count')
  assert.equal(g5Cold?.inkivayaRun1, '0.511 MB')
  assert.equal(g5Cold?.legacyMuya, '3.541 MB')

  // System B is strictly remote Linux SwiftShader CI 24/24.
  assert.equal(SYSTEM_B_META.graphicsBackend, 'swiftshader')
  assert.equal(SYSTEM_B_META.passed, 24)
  assert.equal(SYSTEM_B_META.total, 24)
  assert.equal(SYSTEM_B_FAST_GATES.length, 24)

  // Supplementary historical M4 record stays clearly separated.
  assert.equal(M4_SUPPLEMENTARY_RECORD.commonMarkPercent, '99.23%')
  assert.equal(M4_SUPPLEMENTARY_RECORD.gfmPercent, '96.43%')
  assert.equal(M4_SUPPLEMENTARY_RECORD.megaDocSpeedup, '1.72×')
  assert.equal(M4_SUPPLEMENTARY_RECORD.soakCrashes, 0)
})

test('benchmarks data excludes unmeasured competitor scores and prohibited zero-git-diff phrasing', () => {
  const corpus = JSON.stringify({
    SYSTEM_A_META,
    SYSTEM_A_BAR_METRICS,
    SYSTEM_A_FULL_GATES,
    SYSTEM_B_META,
    SYSTEM_B_FAST_GATES,
    M4_SUPPLEMENTARY_RECORD
  })
  assert.doesNotMatch(corpus, /Typora|Obsidian|Zettlr/i)
  assert.doesNotMatch(corpus, /zero\s+git\s+diff|零\s*git\s*diff/i)
})

test('postprocessStaticHtml rewrites /zh-CN/benchmarks/index.html to lang="zh-CN" and keeps English benchmarks lang="en"', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bench-html-'))
  try {
    await mkdir(path.join(dir, 'zh-CN', 'benchmarks'), { recursive: true })
    await mkdir(path.join(dir, 'benchmarks'), { recursive: true })
    const zhBench = path.join(dir, 'zh-CN', 'benchmarks', 'index.html')
    const enBench = path.join(dir, 'benchmarks', 'index.html')
    const sample = '<!DOCTYPE html><html lang="en" data-theme="quiet-paper"><head><title>Benchmarks</title></head><body></body></html>'
    await Promise.all([writeFile(zhBench, sample, 'utf8'), writeFile(enBench, sample, 'utf8')])

    const updated = await postprocessStaticHtml(dir)
    assert.equal(updated, 1)
    assert.match(await readFile(zhBench, 'utf8'), /<html lang="zh-CN"/)
    assert.match(await readFile(enBench, 'utf8'), /<html lang="en"/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('homepage, compare pages, and bilingual READMEs link cleanly to Inkivaya benchmarks without prohibited claims', async () => {
  const [homeSrc, perfSrc, cmpSrc, readmeEn, readmeZh] = await Promise.all([
    readFile(path.join(WEBSITE_ROOT, 'src/components/QuietHomePage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/PerformanceSection.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/EditorComparisonPage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, '../../README.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, '../../README.zh-CN.md'), 'utf8')
  ])

  assert.match(homeSrc, /PerformanceSection/)
  assert.match(homeSrc, /href="#performance"/)
  assert.match(perfSrc, /id="performance"/)
  assert.match(perfSrc, /role="tablist"/)
  assert.match(cmpSrc, /\/benchmarks\//)
  assert.match(cmpSrc, /\/zh-CN\/benchmarks\//)

  assert.match(readmeEn, /Inkivaya/i)
  assert.match(readmeEn, /https:\/\/www\.inkiva\.net\/benchmarks\//)
  assert.match(readmeEn, /99\.23%/)
  assert.match(readmeEn, /96\.43%/)
  assert.match(readmeZh, /Inkivaya/)
  assert.match(readmeZh, /https:\/\/www\.inkiva\.net\/zh-CN\/benchmarks\//)
  assert.match(readmeZh, /99\.23%/)
  assert.match(readmeZh, /96\.43%/)

  for (const text of [homeSrc, perfSrc, cmpSrc]) {
    assert.doesNotMatch(text, /zero\s+git\s+diff|零\s*git\s*diff/i)
  }
})
