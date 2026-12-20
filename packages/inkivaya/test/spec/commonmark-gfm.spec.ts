import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderCommonMarkToHtml } from '../../src/headless'

interface SpecExample {
  readonly markdown: string
  readonly html: string
  readonly section: string
  readonly number: number
}

const here = fileURLToPath(new URL('.', import.meta.url))
const muyaDir = resolve(here, '../../../muya')
const gfmFixturePath = resolve(muyaDir, 'test/spec/fixtures/gfm-spec-0.29-gfm.json')
const req = createRequire(import.meta.url)

function loadCommonMarkExamples(): SpecExample[] {
  const muyaPkgPath = resolve(muyaDir, 'package.json')
  if (!existsSync(muyaPkgPath)) return []
  try {
    const muyaReq = createRequire(muyaPkgPath)
    const cms = muyaReq('commonmark-spec') as { tests: SpecExample[] }
    return cms.tests
  } catch {
    const fallback = resolve(muyaDir, 'node_modules/commonmark-spec/index.js')
    if (!existsSync(fallback)) return []
    const cms = req(fallback) as { tests: SpecExample[] }
    return cms.tests
  }
}

function loadGfmExamples(): SpecExample[] {
  if (!existsSync(gfmFixturePath)) return []
  return JSON.parse(readFileSync(gfmFixturePath, 'utf8')) as SpecExample[]
}

function scoreSuite(examples: readonly SpecExample[], gfm: boolean) {
  let passed = 0
  const failures: Array<{ number: number; section: string }> = []
  for (const ex of examples) {
    const md = ex.markdown.replaceAll('→', '\t')
    const expected = ex.html.replaceAll('→', '\t')
    const actual = renderCommonMarkToHtml(md, { gfm })
    if (actual === expected) {
      passed++
    } else {
      failures.push({ number: ex.number, section: ex.section })
    }
  }
  return {
    total: examples.length,
    passed,
    rate: examples.length > 0 ? passed / examples.length : 0,
    failures
  }
}

describe('CommonMark 0.31 & GFM 0.29 conformance', () => {
  it('passes >= 93% of official CommonMark 0.31.2 examples (exact HTML equality)', () => {
    const examples = loadCommonMarkExamples()
    expect(examples.length).toBeGreaterThanOrEqual(650)
    const res = scoreSuite(examples, false)
    expect(res.rate, `CM 0.31 passed ${res.passed}/${res.total}`).toBeGreaterThanOrEqual(0.93)
  })

  it('passes >= 92% of official GFM 0.29-gfm examples (exact HTML equality)', () => {
    const examples = loadGfmExamples()
    expect(examples.length).toBeGreaterThanOrEqual(650)
    const res = scoreSuite(examples, true)
    expect(res.rate, `GFM 0.29 passed ${res.passed}/${res.total}`).toBeGreaterThanOrEqual(0.92)
  })
})
