import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { getReopenClosed } from '@/contextMenu/tabs/menuItems'

const readDesktop = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../../../', relPath), 'utf8')

describe('M2 (BL-025a/b/c) tabs UI integration', () => {
  it('defines --split-dropzone-bg and --split-dropzone-border across Light, Dark, and Paper themes', () => {
    const css = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    for (const token of ['--split-dropzone-bg', '--split-dropzone-border']) {
      const matches = css.match(new RegExp(token, 'g')) ?? []
      expect(matches.length, `${token} should appear in Light, Dark, and Paper`).toBeGreaterThanOrEqual(3)
    }
  })

  it('exposes reopenClosed tab context menu item with shortcut accelerator and empty-stack disabled state', () => {
    const disabledItem = getReopenClosed(false)
    const enabledItem = getReopenClosed(true)

    expect(disabledItem.id).toBe('reopenClosedTab')
    expect(disabledItem.enabled).toBe(false)
    expect(enabledItem.enabled).toBe(true)
    expect(enabledItem).toHaveProperty('accelerator', 'CmdOrCtrl+Shift+T')
  })

  it('wires 3-state open policy controls and unsaved-tab protection note in Preferences -> General', () => {
    const generalVue = readDesktop('src/renderer/src/prefComponents/general/index.vue')
    const enLocale = JSON.parse(readDesktop('static/locales/en.json'))
    const zhLocale = JSON.parse(readDesktop('static/locales/zh-CN.json'))

    expect(generalVue).toContain('sidebarOpenMode')
    expect(generalVue).toContain('externalOpenMode')
    expect(generalVue).toContain('newTabPosition')
    expect(generalVue).toContain('sidebarOpenModeProtectionNote')

    for (const key of [
      'sidebarOpenMode',
      'sidebarOpenModeNewTab',
      'sidebarOpenModeReplaceCurrent',
      'sidebarOpenModeProtectionNote',
      'externalOpenMode',
      'externalOpenModeCurrentWindowTab',
      'externalOpenModeNewWindow',
      'newTabPosition',
      'newTabPositionRightOfCurrent',
      'newTabPositionEnd'
    ]) {
      expect(enLocale.preferences.general.window[key]).toBeTruthy()
      expect(zhLocale.preferences.general.window[key]).toBeTruthy()
    }
  })

  it('wires lightweight read-only split dropzone guide & right-25% preview in editorWithTabs/index.vue & tabs.vue', () => {
    const editorWithTabsVue = readDesktop('src/renderer/src/components/editorWithTabs/index.vue')
    const tabsVue = readDesktop('src/renderer/src/components/editorWithTabs/tabs.vue')

    expect(tabsVue).toContain('TABS::drag-state')
    expect(editorWithTabsVue).toContain('evaluateTabSplitDropZone')
    expect(editorWithTabsVue).toContain('resolveTabDropAction')
    expect(editorWithTabsVue).toContain('data-testid="split-dropzone-guide"')
    expect(editorWithTabsVue).toContain('data-testid="split-dropzone-preview"')
    expect(editorWithTabsVue).toContain('layoutStore.SET_LAYOUT(action.layoutPatch)')
  })
})
