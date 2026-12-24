import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import zhCN from '../../../static/locales/zh-CN.json'
import en from '../../../static/locales/en.json'
import { usePreferencesStore } from '@/store/preferences'
import { emitMarkdownArticleHtml } from '@inkiva/export-renderer'
import {
  DEFAULT_AUTO_REPLACE_PRESETS,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  validateAutoReplaceTrigger
} from '@shared/snippets/snippetEngine'

const schemaEntries = preferenceSchema as Record<string, { default?: unknown }>

describe('BL-137 & BL-139 preferences, i18n, and export alignment', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps BL-139 and BL-137 defaults aligned across schema, static json, and Pinia store (all disabled by default)', () => {
    const store = usePreferencesStore()

    expect(staticPreferences.strictDoubleTildeStrikethrough).toBe(false)
    expect(schemaEntries.strictDoubleTildeStrikethrough?.default).toBe(false)
    expect(store.strictDoubleTildeStrikethrough).toBe(false)

    expect(staticPreferences.autoReplaceEnabled).toBe(false)
    expect(schemaEntries.autoReplaceEnabled?.default).toBe(false)
    expect(store.autoReplaceEnabled).toBe(false)

    expect(staticPreferences.autoReplaceEnabledPresets).toEqual([...DEFAULT_AUTO_REPLACE_PRESETS])
    expect(schemaEntries.autoReplaceEnabledPresets?.default).toEqual([...DEFAULT_AUTO_REPLACE_PRESETS])
    expect(store.autoReplaceEnabledPresets).toEqual([...DEFAULT_AUTO_REPLACE_PRESETS])

    expect(staticPreferences.customAutoReplaceRules).toEqual([])
    expect(schemaEntries.customAutoReplaceRules?.default).toEqual([])
    expect(store.customAutoReplaceRules).toEqual([])
  })

  it('validates and normalizes custom auto-replace rules and preset IDs safely', () => {
    expect(normalizeAutoReplacePresets(['arrow', 'invalid', 'arrow', 'dash'])).toEqual([
      'arrow',
      'dash'
    ])
    expect(
      normalizeAutoReplaceRules([
        { id: '1', trigger: '(c)', replacement: '©' },
        { id: '2', trigger: '(c)', replacement: 'dup' },
        { id: '3', trigger: 'bad space', replacement: 'x' },
        { id: '4', trigger: 'ok', replacement: '' },
        null
      ])
    ).toEqual([{ id: '1', trigger: '(c)', replacement: '©', enabled: true }])

    expect(validateAutoReplaceTrigger('', [])).toBe('empty')
    expect(validateAutoReplaceTrigger('a b', [])).toBe('whitespace')
    expect(validateAutoReplaceTrigger('(c)', [{ id: '1', trigger: '(c)', replacement: '©' }])).toBe(
      'duplicate'
    )
    expect(validateAutoReplaceTrigger('(r)', [])).toBeNull()
  })

  it('forwards strictDoubleTildeStrikethrough in headless export emitter', () => {
    const strictHtml = emitMarkdownArticleHtml('3~5天到6~8天 ~~del~~', {
      strictDoubleTildeStrikethrough: true
    })
    expect(strictHtml).toContain('3~5天到6~8天')
    expect(strictHtml).toContain('<del>del</del>')
    expect(strictHtml).not.toContain('<del>5天到6</del>')
    expect(strictHtml).not.toContain('<sub>')
  })

  it('keeps approved zh-CN and en locale copy inside preferences.markdown.extensions and preferences.editor.writingBehavior', () => {
    const zhExt = (zhCN as { preferences: { markdown: { extensions: Record<string, unknown> } } })
      .preferences.markdown.extensions
    const enExt = (en as { preferences: { markdown: { extensions: Record<string, unknown> } } })
      .preferences.markdown.extensions
    expect(zhExt.strictDoubleTildeStrikethrough).toBe('仅双波浪号（~~）触发删除线')
    expect(zhExt.strictDoubleTildeStrikethroughNotes).toBe(
      '开启后，单个波浪号（如 ~100）会保留为普通符号，避免价格或约数误变成删除线。'
    )
    expect(enExt.strictDoubleTildeStrikethrough).toBe(
      'Require double tildes (~~) for strikethrough'
    )
    expect(enExt.strictDoubleTildeStrikethroughNotes).toBe(
      'Keep single tildes (such as ~100) as plain text so approximations are not formatted as strikethrough.'
    )

    const zhWb = (zhCN as { preferences: { editor: { writingBehavior: Record<string, unknown> } } })
      .preferences.editor.writingBehavior
    const enWb = (en as { preferences: { editor: { writingBehavior: Record<string, unknown> } } })
      .preferences.editor.writingBehavior
    expect(zhWb.autoReplaceEnabled).toBe('输入时自动替换智能符号')
    expect(zhWb.autoReplaceEnabledNotes).toBe(
      '仅限所见即所得模式，输入 --、->、... 等组合并按空格触发替换为排印符号；代码块、公式、Frontmatter 与 URL 内自动跳过，按一次撤销即可恢复原符号。'
    )
    expect(enWb.autoReplaceEnabled).toBe('Smart typography replacements while typing')
    expect(enWb.autoReplaceEnabledNotes).toBe(
      'Space-triggered typography replacements (WYSIWYG mode only) converting sequences like --, ->, and ... into symbols. Skipped in code, math, frontmatter, and URLs; press Undo once to revert.'
    )
  })
})
