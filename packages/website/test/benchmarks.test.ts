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
  SYSTEM_B_META,
  V0161_L0_KERNEL_GATES,
  V0161_SPEED_HIGHLIGHTS,
  V0161_SPEED_META
} from '../src/lib/benchmarks'
import { postprocessStaticHtml } from '../scripts/postprocess-static-html.mjs'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')

test('benchmarks data keeps System A (21/21 real-device, PR #559) and System B (27/27 CI, Run 50824065422) isolated with verified provenance', () => {
  assert.equal(SYSTEM_A_META.passed, 21)
  assert.equal(SYSTEM_A_META.failed, 0)
  assert.equal(SYSTEM_A_META.unverified, 0)
  assert.match(SYSTEM_A_META.inkivayaCommit, /2b54f8ef/)
  assert.equal(SYSTEM_A_FULL_GATES.length, 21)
  assert.ok(SYSTEM_A_FULL_GATES.every((gate) => gate.status === 'PASS'))

  // Bar charts only plot metrics with explicit both-side absolute values.
  assert.equal(SYSTEM_A_BAR_METRICS.length, 4)
  for (const row of SYSTEM_A_BAR_METRICS) {
    assert.ok(row.legacyValue >= row.inkivayaValue, `${row.id} should show Inkivaya <= legacy`)
    assert.ok(row.inkivayaPercent >= 0 && row.inkivayaPercent <= 100)
    assert.ok(row.legacyPercent >= 0 && row.legacyPercent <= 100)
  }

  // Exact PR #559 verified numbers (never stale pre-PR559 prototype numbers or mixed CI/microbench data).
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

  // System B is strictly remote Linux SwiftShader CI 27/27 (Run 50824065422, PR #570 HEAD 63ab707f).
  assert.equal(SYSTEM_B_META.graphicsBackend, 'swiftshader')
  assert.equal(SYSTEM_B_META.runId, '50824065422')
  assert.equal(SYSTEM_B_META.sourceCommit, '63ab707f')
  assert.equal(SYSTEM_B_META.passed, 27)
  assert.equal(SYSTEM_B_META.total, 27)
  assert.equal(SYSTEM_B_FAST_GATES.length, 27)
  assert.ok(SYSTEM_B_FAST_GATES.every((gate) => gate.status === 'PASS'))

  // Key refreshed System B metrics & 3 new PR #565 gates.
  const bFirstScreen = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-document-first-screen-p95')
  const bEditable = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-document-editable-p95')
  const bInputMax = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-input-max')
  const bScrollP10 = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-document-scroll-fps-p10')
  const bSave50k = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-save-50k-p95')
  const bByteDrift = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-save-unchanged-byte-drift-count')
  const bHeapGrowth = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-memory-heap-growth-50-max')
  const bColdTab = SYSTEM_B_FAST_GATES.find((g) => g.id === 'fast-memory-cold-tab-bytes-max')
  assert.equal(bFirstScreen?.observed, '28.33')
  assert.equal(bEditable?.observed, '95.60')
  assert.equal(bInputMax?.observed, '3.20')
  assert.equal(bScrollP10?.observed, '59.9')
  assert.equal(bSave50k?.observed, '98.81')
  assert.equal(bByteDrift?.observed, '0')
  assert.equal(bHeapGrowth?.observed, '0.059')
  assert.equal(bColdTab?.observed, '38,048')

  // v0.16.1 performance upgrades independent data block (exact 3-col grid multiple, zero orphan cards).
  assert.equal(V0161_SPEED_META.version, '0.16.1')
  assert.equal(V0161_SPEED_META.mergeCommit, 'cc8ff6c0')
  assert.equal(V0161_SPEED_META.l0Passed, 13)
  assert.equal(V0161_SPEED_META.l0Total, 13)
  assert.equal(V0161_SPEED_META.kernelSourceBytes, 15849)
  assert.equal(V0161_SPEED_HIGHLIGHTS.length, 6)
  assert.equal(V0161_SPEED_HIGHLIGHTS.length % 3, 0)
  const highlightsText = JSON.stringify(V0161_SPEED_HIGHLIGHTS)
  assert.match(highlightsText, /146×/)
  assert.match(highlightsText, /223×/)
  assert.match(highlightsText, /283×/)
  assert.match(highlightsText, /-61\.2%/)
  assert.match(highlightsText, /-55\.8%/)
  assert.match(highlightsText, /62×–109×/)
  assert.match(highlightsText, /1\.0886 MB/)
  assert.match(highlightsText, /15,849 B/)
  assert.match(highlightsText, /120ms/)

  // L0 headless kernel gate summary (13/13 PASS, 490.6 ms).
  assert.equal(V0161_L0_KERNEL_GATES.length, 7)
  const l0Text = JSON.stringify(V0161_L0_KERNEL_GATES)
  assert.match(l0Text, /0\.0468/)
  assert.match(l0Text, /1\.9284/)
  assert.match(l0Text, /0\.0011/)
  assert.match(l0Text, /0\.6605 MB/)
  assert.match(l0Text, /L0-incremental-full-dom-rebuild/)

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
    M4_SUPPLEMENTARY_RECORD,
    V0161_SPEED_META,
    V0161_SPEED_HIGHLIGHTS,
    V0161_L0_KERNEL_GATES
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

test('homepage, compare pages, benchmarks page, seo, llms.txt, and bilingual READMEs reflect v0.16.1 27/27 gates without stale 24/24 or prohibited claims', async () => {
  const [homeSrc, perfSrc, benchSrc, cmpSrc, seoSrc, llmsTxt, readmeEn, readmeZh] = await Promise.all([
    readFile(path.join(WEBSITE_ROOT, 'src/components/QuietHomePage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/PerformanceSection.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/BenchmarksPage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/EditorComparisonPage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/lib/seo.ts'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'public/llms.txt'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, '../../README.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, '../../README.zh-CN.md'), 'utf8')
  ])

  assert.match(homeSrc, /PerformanceSection/)
  assert.match(homeSrc, /href="#performance"/)
  assert.match(perfSrc, /id="performance"/)
  assert.match(perfSrc, /role="tablist"/)
  assert.match(perfSrc, /27\/27/)
  assert.match(perfSrc, /v0\.16\.1/)
  assert.match(benchSrc, /27\/27/)
  assert.match(benchSrc, /V0161_SPEED_HIGHLIGHTS/)
  assert.match(benchSrc, /V0161_L0_KERNEL_GATES/)
  assert.match(cmpSrc, /\/benchmarks\//)
  assert.match(cmpSrc, /\/zh-CN\/benchmarks\//)
  assert.match(seoSrc, /27\/27/)
  assert.match(llmsTxt, /27\/27/)
  assert.match(llmsTxt, /v0\.16\.1/)

  assert.match(readmeEn, /Inkivaya/i)
  assert.match(readmeEn, /https:\/\/www\.inkiva\.net\/benchmarks\//)
  assert.match(readmeEn, /99\.23%/)
  assert.match(readmeEn, /96\.43%/)
  assert.match(readmeEn, /27\/27/)
  assert.match(readmeEn, /v0\.16\.1/)
  assert.match(readmeZh, /Inkivaya/)
  assert.match(readmeZh, /https:\/\/www\.inkiva\.net\/zh-CN\/benchmarks\//)
  assert.match(readmeZh, /99\.23%/)
  assert.match(readmeZh, /96\.43%/)
  assert.match(readmeZh, /27\/27/)
  assert.match(readmeZh, /v0\.16\.1/)

  for (const text of [perfSrc, benchSrc, seoSrc, llmsTxt, readmeEn, readmeZh]) {
    assert.doesNotMatch(text, /24\/24|50741228417/)
  }
  for (const text of [homeSrc, perfSrc, benchSrc, cmpSrc]) {
    assert.doesNotMatch(text, /zero\s+git\s+diff|零\s*git\s*diff/i)
  }
})
