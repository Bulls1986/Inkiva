import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { filterKeybindings } from '../../../src/renderer/src/prefComponents/keybindings/filterKeybindings'
import { matchesPreferenceQuery } from '../../../src/renderer/src/prefComponents/common/filterPreferences'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'

describe('BL-027d preferences and keybindings real-time search', () => {
  const sampleBindings = [
    {
      id: 'view.toggle-sidebar',
      description: '切换侧边栏',
      englishDescription: 'Toggle Sidebar',
      accelerator: 'Ctrl+J',
      type: 0 as const
    },
    {
      id: 'tabs.reopen-closed',
      description: '重新打开关闭的标签页',
      englishDescription: 'Reopen Closed Tab',
      accelerator: 'Ctrl+Shift+T',
      type: 0 as const
    },
    {
      id: 'file.save',
      description: '保存',
      englishDescription: 'Save',
      accelerator: 'Ctrl+S',
      type: 0 as const
    }
  ]

  it('filters keybindings by localized name, English name, command id, and accelerator', () => {
    expect(filterKeybindings(sampleBindings, '')).toHaveLength(3)
    expect(filterKeybindings(sampleBindings, '侧边栏').map((b) => b.id)).toEqual([
      'view.toggle-sidebar'
    ])
    expect(filterKeybindings(sampleBindings, 'reopen tab').map((b) => b.id)).toEqual([
      'tabs.reopen-closed'
    ])
    expect(filterKeybindings(sampleBindings, 'Ctrl+Shift+T').map((b) => b.id)).toEqual([
      'tabs.reopen-closed'
    ])
    expect(filterKeybindings(sampleBindings, 'nonexistent-shortcut-xyz')).toEqual([])
  })

  it('matches preference items across localized and English text', () => {
    const candidate = {
      text: '正文实时标题编号 自动为 H2-H6 渲染编号',
      englishText: 'Editor Live heading numbering'
    }

    expect(matchesPreferenceQuery(candidate, '')).toBe(true)
    expect(matchesPreferenceQuery(candidate, '标题编号')).toBe(true)
    expect(matchesPreferenceQuery(candidate, 'heading numbering')).toBe(true)
    expect(matchesPreferenceQuery(candidate, 'spellcheck')).toBe(false)
  })

  it('wires clearable search inputs and empty states in preference and keybinding views', () => {
    const preferenceVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/pages/preference.vue'),
      'utf8'
    )
    const keybindingsVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/prefComponents/keybindings/index.vue'),
      'utf8'
    )
    const sidebarVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/prefComponents/sideBar/index.vue'),
      'utf8'
    )

    expect(preferenceVue).toContain('data-testid="pref-page-search-input"')
    expect(preferenceVue).toContain('data-testid="pref-page-search-empty"')
    expect(preferenceVue).toContain('data-testid="pref-page-search-clear"')
    expect(preferenceVue).toContain('clearable')
    expect(keybindingsVue).toContain('data-testid="keybindings-search-input"')
    expect(keybindingsVue).toContain('data-testid="keybindings-search-empty"')
    expect(keybindingsVue).toContain('data-testid="keybindings-search-clear"')
    expect(keybindingsVue).toContain('englishDescription')
    expect(keybindingsVue).toContain('clearable')
    expect(sidebarVue).toContain('clearable')

    expect(enLocale.preferences.keybindings.searchPlaceholder).toBeTruthy()
    expect(zhLocale.preferences.keybindings.searchPlaceholder).toBeTruthy()
    expect(enLocale.preferences.keybindings.noMatches).toBeTruthy()
    expect(zhLocale.preferences.keybindings.noMatches).toBeTruthy()
    expect(enLocale.preferences.search.filterPagePlaceholder).toBeTruthy()
    expect(zhLocale.preferences.search.filterPagePlaceholder).toBeTruthy()
    expect(enLocale.preferences.search.noMatches).toBeTruthy()
    expect(zhLocale.preferences.search.noMatches).toBeTruthy()
    expect(enLocale.preferences.search.clearSearch).toBeTruthy()
    expect(zhLocale.preferences.search.clearSearch).toBeTruthy()
  })
})
