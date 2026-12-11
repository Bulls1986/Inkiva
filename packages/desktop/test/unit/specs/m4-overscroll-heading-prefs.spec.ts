import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  computeEffectiveScrollRatio,
  resolveEffectiveScrollTop
} from '../../../src/renderer/src/util/editorLayout'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'

describe('BL-027a/c and M1 preference switches & styles', () => {
  it('deducts bottom overscroll padding when computing and restoring effective scroll ratio', () => {
    const container = {
      scrollTop: 500,
      scrollHeight: 2500,
      clientHeight: 1000
    } as unknown as HTMLElement

    // Effective scroll range without 500px overscroll padding is 2500 - 1000 - 500 = 1000px
    const ratio = computeEffectiveScrollRatio(container, 500)
    expect(ratio).toBe(0.5)

    // When overscroll is toggled off (64px padding, scrollHeight shrinks to 2064),
    // effective range is 2064 - 1000 - 64 = 1000px, restoring exact 500px scrollTop
    const smallerContainer = {
      scrollTop: 0,
      scrollHeight: 2064,
      clientHeight: 1000
    } as unknown as HTMLElement
    expect(resolveEffectiveScrollTop(smallerContainer, ratio, 64)).toBe(500)
  })

  it('uses unified --editorBottomOverscrollPadding variable in WYSIWYG and Source modes', () => {
    const editorVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    const sourceCodeVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/sourceCode.vue'),
      'utf8'
    )

    expect(editorVue).toContain('var(--editorBottomOverscrollPadding, 48vh)')
    expect(editorVue).toContain("value !== false ? '48vh' : '64px'")
    expect(sourceCodeVue).toContain('var(--editorBottomOverscrollPadding, 48vh)')
  })

  it('styles data-heading-number::before for H2-H6 only without CSS counters', () => {
    const blockSyntaxCss = fs.readFileSync(
      path.resolve(__dirname, '../../../../muya/src/assets/styles/blockSyntax.css'),
      'utf8'
    )

    expect(blockSyntaxCss).toContain(':is(h2, h3, h4, h5, h6)[data-heading-number]::before')
    const ruleStart = blockSyntaxCss.indexOf(':is(h2, h3, h4, h5, h6)[data-heading-number]::before')
    const ruleEnd = blockSyntaxCss.indexOf('}', ruleStart)
    const ruleBlock = blockSyntaxCss.slice(ruleStart, ruleEnd)
    expect(ruleBlock).toContain('content: attr(data-heading-number)')
    expect(ruleBlock).toContain('var(--markdown-text-muted')
    expect(ruleBlock).not.toContain('counter-increment')
  })

  it('mounts BL-027a/c and M1 preference switches in settings with EN/ZH locales', () => {
    const generalVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/prefComponents/general/index.vue'),
      'utf8'
    )
    const editorPrefVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/prefComponents/editor/index.vue'),
      'utf8'
    )

    expect(generalVue).toContain('autoReloadOnExternalChange')
    expect(generalVue).toContain('openFilesReadOnlyByDefault')
    expect(editorPrefVue).toContain('editorBottomOverscroll')
    expect(editorPrefVue).toContain('editorAutoNumberingHeadings')

    expect(enLocale.preferences.general.autoSave.autoReloadOnExternalChange).toBeTruthy()
    expect(zhLocale.preferences.general.autoSave.autoReloadOnExternalChange).toBeTruthy()
    expect(enLocale.preferences.general.autoSave.openFilesReadOnlyByDefault).toBeTruthy()
    expect(zhLocale.preferences.general.autoSave.openFilesReadOnlyByDefault).toBeTruthy()
    expect(enLocale.preferences.editor.misc.editorBottomOverscroll).toBeTruthy()
    expect(zhLocale.preferences.editor.misc.editorBottomOverscroll).toBeTruthy()
    expect(enLocale.preferences.editor.misc.editorAutoNumberingHeadings).toBeTruthy()
    expect(zhLocale.preferences.editor.misc.editorAutoNumberingHeadings).toBeTruthy()
  })
})
