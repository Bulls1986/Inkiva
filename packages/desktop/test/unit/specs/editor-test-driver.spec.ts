import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SEMANTIC_SELECTORS,
  findPrivateMuSelectors,
  parseVirtualWindowAttr,
  validateSemanticContractProbe
} from '../../e2e/drivers/EditorTestDriver'

describe('EditorTestDriver semantic contract', () => {
  it('contains zero private .mu-* selectors inside EditorTestDriver.ts', () => {
    const driverPath = resolve(process.cwd(), 'test/e2e/drivers/EditorTestDriver.ts')
    const src = readFileSync(driverPath, 'utf8')
    const codeOnly = src
      .split('\n')
      .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      .join('\n')
    const hits = findPrivateMuSelectors(codeOnly)
    expect(hits).toEqual([])
  })

  it('builds contract-compliant semantic selectors', () => {
    expect(SEMANTIC_SELECTORS.editorRoot).toBe('[data-inkiva-editor-root="true"]')
    expect(SEMANTIC_SELECTORS.editorRootByKernel('inkivaya')).toBe(
      '[data-inkiva-editor-root="true"][data-inkiva-kernel="inkivaya"]'
    )
    expect(SEMANTIC_SELECTORS.blockByKind('table')).toBe('[data-block-kind="table"]')
    expect(SEMANTIC_SELECTORS.headingByLevel(2)).toBe(
      '[data-block-kind="heading"][data-heading-level="2"]'
    )
    expect(SEMANTIC_SELECTORS.blockByIndex(42)).toBe('[data-block-index="42"]')
  })

  it('parses data-virtual-window strictly and fails closed on bad values', () => {
    expect(parseVirtualWindowAttr('mounted=24,total=1580')).toEqual({
      mounted: 24,
      total: 1580,
      mountedRatio: 24 / 1580
    })
    expect(parseVirtualWindowAttr('24/1580')).toBeNull()
    expect(parseVirtualWindowAttr(null)).toBeNull()
  })

  it('validates semantic DOM contract probes accurately', () => {
    const good = validateSemanticContractProbe({
      hasEditorRoot: true,
      kernel: 'inkivaya',
      blockCount: 25,
      blocksWithKind: 25,
      blocksWithIndex: 25,
      virtualWindowAttr: 'mounted=25,total=2000',
      composingAttr: 'false'
    })
    expect(good.ok).toBe(true)

    const bad = validateSemanticContractProbe({
      hasEditorRoot: false,
      kernel: 'legacy',
      blockCount: 10,
      blocksWithKind: 4,
      blocksWithIndex: 10,
      virtualWindowAttr: '',
      composingAttr: null
    })
    expect(bad.ok).toBe(false)
    expect(bad.errors.length).toBeGreaterThanOrEqual(4)
  })
})
