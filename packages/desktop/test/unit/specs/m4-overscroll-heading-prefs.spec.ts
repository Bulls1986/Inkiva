import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'

describe('BL-027a/c and M1 preference switches & styles', () => {
  it('uses unified --editorBottomOverscrollPadding variable in WYSIWYG and Source modes', () => {
    const editorVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    const sourceCodeVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/sourceCode.vue'),
      'utf8'
    )

    expect(editorVue).toContain('var(--editorBottomOverscrollPadding, 45vh)')
    expect(editorVue).toContain("value === true ? '45vh' : '64px'")
    expect(editorVue).toMatch(/\.typewriter\s+\.editor-component\s+\.mu-container\s*\{[^}]*padding-bottom:\s*0/)
    expect(sourceCodeVue).toContain('var(--editorBottomOverscrollPadding, 45vh)')
  })

  it('styles data-heading-number::before for H2-H6 only without CSS counters', () => {
    const blockSyntaxCss = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/assets/styles/blockSyntax.css'),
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
