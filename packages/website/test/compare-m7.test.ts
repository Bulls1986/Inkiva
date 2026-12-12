import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  COMPARISON_DIMENSIONS,
  COMPARISON_FEATURE_GATES,
  M3_AST_WHITELIST_BOUNDARIES,
  MARKTEXT_COMPARISON_COPY,
  TYPORA_COMPARISON_COPY,
  VERIFIED_AT_ISO,
  buildCompareMarkdownSafetyCopy
} from '../src/lib/comparisons'
import { postprocessStaticHtml } from '../scripts/postprocess-static-html.mjs'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')

test('comparisons module locks centralized verification date, 10 dimensions, and zero blank assessments', () => {
  assert.equal(VERIFIED_AT_ISO, '2026-12-12')
  assert.equal(COMPARISON_DIMENSIONS.length, 10)
  assert.equal(COMPARISON_FEATURE_GATES.gitZeroDiffClaimEnabled, false)
  assert.equal(M3_AST_WHITELIST_BOUNDARIES.length, 5)

  for (const row of COMPARISON_DIMENSIONS) {
    for (const locale of ['en', 'zh-CN'] as const) {
      const cells = [row[locale].inkiva, row[locale].typora, row[locale].marktext]
      for (const cell of cells) {
        assert.doesNotMatch(`${cell.lead} ${cell.sub}`, /not assessed here|本次不作结论/i)
      }
    }
  }

  for (const copy of [TYPORA_COMPARISON_COPY, MARKTEXT_COMPARISON_COPY]) {
    assert.equal(copy.en.faqs.length, 5)
    assert.equal(copy['zh-CN'].faqs.length, 5)
    const corpus = JSON.stringify(copy)
    assert.doesNotMatch(corpus, /zero\s+git\s+diff|零\s*git\s*diff/i)
    assert.doesNotMatch(corpus, /discontinue|archived|unmaintained|已停更/i)
  }

  const safetyOff = buildCompareMarkdownSafetyCopy('en', false)
  assert.doesNotMatch(safetyOff, /zero\s+git\s+diff/i)
})

test('postprocessStaticHtml rewrites static <html lang="en" to lang="zh-CN" under zh-CN outputs only', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-static-html-'))
  try {
    await mkdir(path.join(dir, 'zh-CN', 'compare', 'marktext'), { recursive: true })
    await mkdir(path.join(dir, 'docs', 'zh-CN', 'installation'), { recursive: true })
    await mkdir(path.join(dir, 'compare', 'typora'), { recursive: true })

    const zhHome = path.join(dir, 'zh-CN', 'index.html')
    const zhCmp = path.join(dir, 'zh-CN', 'compare', 'marktext', 'index.html')
    const zhDoc = path.join(dir, 'docs', 'zh-CN', 'installation', 'index.html')
    const enCmp = path.join(dir, 'compare', 'typora', 'index.html')

    const sample = '<!DOCTYPE html><html lang="en" data-theme="quiet-paper"><head><title>Test</title></head><body></body></html>'
    await Promise.all([zhHome, zhCmp, zhDoc, enCmp].map((p) => writeFile(p, sample, 'utf8')))

    const count = await postprocessStaticHtml(dir)
    assert.equal(count, 3)

    for (const zhFile of [zhHome, zhCmp, zhDoc]) {
      const content = await readFile(zhFile, 'utf8')
      assert.match(content, /^<!DOCTYPE html><html lang="zh-CN"/)
    }
    const enContent = await readFile(enCmp, 'utf8')
    assert.match(enContent, /^<!DOCTYPE html><html lang="en"/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('homepage, workflow copy, and 4 EN/ZH high-traffic docs satisfy wording and symmetric compare links', async () => {
  const [homeSrc, workflowSrc] = await Promise.all([
    readFile(path.join(WEBSITE_ROOT, 'src/components/QuietHomePage.tsx'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'src/components/DocumentWorkflow.tsx'), 'utf8')
  ])

  assert.doesNotMatch(homeSrc, /proprietary workspace/i)
  assert.doesNotMatch(workflowSrc, /proprietary workspace|私有工作区/i)

  const enDocs = [
    'content/docs/README.md',
    'content/docs/end-user/INSTALLATION.md',
    'content/docs/end-user/EXPORT.md',
    'content/docs/end-user/FAQ.md'
  ]
  for (const rel of enDocs) {
    const md = await readFile(path.join(WEBSITE_ROOT, rel), 'utf8')
    assert.match(md, /\/compare\/typora\//, `${rel} missing /compare/typora/`)
    assert.match(md, /\/compare\/marktext\//, `${rel} missing /compare/marktext/`)
    assert.doesNotMatch(md, /\/docs\/key-bindings-linux/)
  }

  const zhDocs = [
    'content/docs/zh-CN/introduction.md',
    'content/docs/zh-CN/installation.md',
    'content/docs/zh-CN/export.md',
    'content/docs/zh-CN/faq.md'
  ]
  for (const rel of zhDocs) {
    const md = await readFile(path.join(WEBSITE_ROOT, rel), 'utf8')
    assert.match(md, /\/zh-CN\/compare\/typora\//, `${rel} missing /zh-CN/compare/typora/`)
    assert.match(md, /\/zh-CN\/compare\/marktext\//, `${rel} missing /zh-CN/compare/marktext/`)
    assert.doesNotMatch(md, /\/docs\/key-bindings-linux/)
  }
})
