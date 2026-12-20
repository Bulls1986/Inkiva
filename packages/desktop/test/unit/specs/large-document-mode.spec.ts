import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES,
  getDocumentByteLength,
  shouldUseDegradedLargeDocumentMode
} from '../../../src/renderer/src/util/largeDocumentMode'

describe('large document degradation contract', () => {
  it('keeps the threshold byte-based and exclusive', () => {
    const below = 'x'.repeat(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES - 1)
    const at = 'x'.repeat(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES)
    const above = 'x'.repeat(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES + 1)

    expect(getDocumentByteLength(below)).toBe(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES - 1)
    expect(shouldUseDegradedLargeDocumentMode(below)).toBe(false)
    expect(shouldUseDegradedLargeDocumentMode(at)).toBe(false)
    expect(shouldUseDegradedLargeDocumentMode(above)).toBe(true)
  })

  it('counts UTF-8 bytes instead of JavaScript code units', () => {
    const markdown = '中'.repeat(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES / 3 + 1)

    expect(getDocumentByteLength(markdown)).toBeGreaterThan(EXTREME_DOCUMENT_DEGRADE_THRESHOLD_BYTES)
    expect(shouldUseDegradedLargeDocumentMode(markdown)).toBe(true)
  })

  it('keeps the 1 MB P3 envelope on the WYSIWYG path', () => {
    const markdown = 'x'.repeat(1024 * 1024)

    expect(shouldUseDegradedLargeDocumentMode(markdown)).toBe(false)
  })

  it('never mis-degrades Inkivaya documents above 2 MB while preserving Muya degradation', () => {
    const largeAsciiDoc = 'x'.repeat(Math.floor(2.1 * 1024 * 1024))
    const largeCjkDoc = '中'.repeat(Math.floor((2.1 * 1024 * 1024) / 3))

    expect(shouldUseDegradedLargeDocumentMode(largeAsciiDoc, 'muya')).toBe(true)
    expect(shouldUseDegradedLargeDocumentMode(largeCjkDoc, 'muya')).toBe(true)
    expect(shouldUseDegradedLargeDocumentMode(largeAsciiDoc, 'inkivaya')).toBe(false)
    expect(shouldUseDegradedLargeDocumentMode(largeCjkDoc, 'inkivaya')).toBe(false)

    const editorWithTabsDir = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs'
    )
    for (const file of ['index.vue', 'tabs.vue', 'splitDocumentPane.vue']) {
      const content = fs.readFileSync(path.join(editorWithTabsDir, file), 'utf8')
      expect(content).toContain('resolveActiveKernel')
      expect(content).toMatch(/shouldUseDegradedLargeDocumentMode\([^)]*activeKernel/)
    }
  })
})
