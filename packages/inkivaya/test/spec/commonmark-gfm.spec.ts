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
const gfmFixturePath = resolve(here, 'fixtures/gfm-spec-0.29-gfm.json')
const req = createRequire(import.meta.url)

const EXPECTED_COMMONMARK_EXAMPLES = 652
const EXPECTED_GFM_EXAMPLES = 672

function loadCommonMarkExamples(): SpecExample[] {
  const cms = req('commonmark-spec') as { tests?: unknown }
  if (!Array.isArray(cms?.tests) || cms.tests.length === 0) {
    throw new Error('commonmark-spec loaded no test examples')
  }
  return cms.tests as SpecExample[]
}

function loadGfmExamples(fixturePath = gfmFixturePath): SpecExample[] {
  if (!existsSync(fixturePath)) {
    throw new Error(`Missing GFM spec fixture at ${fixturePath}`)
  }
  const parsed = JSON.parse(readFileSync(fixturePath, 'utf8')) as unknown
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`GFM spec fixture is empty or invalid at ${fixturePath}`)
  }
  return parsed as SpecExample[]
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
  it('throws instead of silently returning [] when GFM fixture is missing', () => {
    const missingPath = resolve(here, 'fixtures/__does-not-exist__.json')
    expect(() => loadGfmExamples(missingPath)).toThrow(/Missing GFM spec fixture/)
  })

  it('passes >= 93% of official CommonMark 0.31.2 examples (exact HTML equality)', () => {
    const examples = loadCommonMarkExamples()
    expect(examples.length).toBeGreaterThan(0)
    expect(examples.length).toBe(EXPECTED_COMMONMARK_EXAMPLES)
    const res = scoreSuite(examples, false)
    expect(res.rate, `CM 0.31 passed ${res.passed}/${res.total}`).toBeGreaterThanOrEqual(0.93)
  })

  it('passes >= 92% of official GFM 0.29-gfm examples (exact HTML equality)', () => {
    const examples = loadGfmExamples()
    expect(examples.length).toBeGreaterThan(0)
    expect(examples.length).toBe(EXPECTED_GFM_EXAMPLES)
    const res = scoreSuite(examples, true)
    expect(res.rate, `GFM 0.29 passed ${res.passed}/${res.total}`).toBeGreaterThanOrEqual(0.92)
  })
})
