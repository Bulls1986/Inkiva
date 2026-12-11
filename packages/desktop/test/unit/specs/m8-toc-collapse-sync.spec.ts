import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import fs from 'node:fs'
import path from 'node:path'
import { useEditorStore } from '@/store/editor'

const readDesktop = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../../../', relPath), 'utf8')

describe('M8 (BL-003c) TOC <-> editor fold sync and design tokens', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defines all 8 M8 semantic design tokens across Light, Dark, and Paper themes', () => {
    const css = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    const tokens = [
      '--heading-fold-resting-opacity',
      '--heading-fold-hover-opacity',
      '--heading-fold-coarse-opacity',
      '--heading-fold-collapsed-color',
      '--heading-fold-ellipsis-bg',
      '--heading-fold-ellipsis-text',
      '--toc-folded-badge-color',
      '--toc-folded-badge-bg'
    ]
    for (const token of tokens) {
      const matches = css.match(new RegExp(token, 'g')) ?? []
      expect(matches.length, `${token} should appear in Light, Dark, and Paper`).toBeGreaterThanOrEqual(3)
    }
  })

  it('syncs headingCollapseBySlug in editorStore cleanly', () => {
    const editorStore = useEditorStore()
    expect(editorStore.headingCollapseBySlug).toEqual({})

    editorStore.SET_HEADING_COLLAPSE_STATE([
      { key: 'collapsed-sec', level: 1, collapsed: true, collapsible: true },
      { key: 'expanded-sec', level: 1, collapsed: false, collapsible: true },
      { key: 'empty-sec', level: 2, collapsed: false, collapsible: false }
    ])

    expect(editorStore.headingCollapseBySlug).toEqual({
      'collapsed-sec': { collapsed: true, collapsible: true },
      'expanded-sec': { collapsed: false, collapsible: true },
      'empty-sec': { collapsed: false, collapsible: false }
    })
  })

  it('wires separate outline (+/-) and body fold/unfold controls, Option A shortcuts, and context menu in toc.vue & tocVirtualized.vue', () => {
    const tocVue = readDesktop('src/renderer/src/components/sideBar/toc.vue')
    const tocVirtualVue = readDesktop('src/renderer/src/components/sideBar/tocVirtualized.vue')
    const editorVue = readDesktop('src/renderer/src/components/editorWithTabs/editor.vue')
    const enLocale = JSON.parse(readDesktop('static/locales/en.json'))
    const zhLocale = JSON.parse(readDesktop('static/locales/zh-CN.json'))

    // Toolbar split: outline +/- vs body fold/unfold all
    expect(tocVue).toContain('data-testid="toc-expand-all"')
    expect(tocVue).toContain('data-testid="toc-collapse-all"')
    expect(tocVue).toContain('toc-toolbar-divider')
    expect(tocVue).toContain('data-testid="toc-fold-all-sections"')
    expect(tocVue).toContain('data-testid="toc-unfold-all-sections"')
    expect(tocVue).toContain("bus.emit('view:fold-all')")
    expect(tocVue).toContain("bus.emit('view:unfold-all')")

    // Option A shortcuts only (no deprecated Ctrl+Shift+[/])
    expect(tocVue).toContain('Ctrl+Alt+Shift+[')
    expect(tocVue).toContain('Ctrl+Alt+Shift+]')
    expect(tocVue).toContain('⌘⌥⇧[')
    expect(tocVue).toContain('⌘⌥⇧]')
    expect(tocVue).not.toContain('Ctrl+Shift+[')
    expect(tocVue).not.toContain('Ctrl+Shift+]')

    // Consistent node badges, fold buttons, and context menu across normal & virtualized TOC (without BL-003b drag reorder)
    for (const src of [tocVue, tocVirtualVue]) {
      expect(src).toContain('data-testid="toc-node-folded-badge"')
      expect(src).toContain('data-testid="toc-node-fold-btn"')
      expect(src).not.toContain('draggable="true"')
    }
    expect(tocVue).toContain('data-testid="toc-node-context-menu"')
    expect(tocVue).toContain('data-testid="toc-context-fold-toggle"')

    // Editor wiring
    expect(editorVue).toContain("registerBusHandler('view:set-heading-collapsed', handleSetHeadingCollapsed)")
    expect(editorVue).toContain('editorStore.SET_HEADING_COLLAPSE_STATE(')
    expect(editorVue).toContain('editor.value?.revealHeadingTarget(slug)')

    // Locales
    for (const key of [
      'foldAllSections',
      'unfoldAllSections',
      'foldedInEditor',
      'foldSectionInEditor',
      'unfoldSectionInEditor'
    ]) {
      expect(enLocale.sideBar.toc[key]).toBeTruthy()
      expect(zhLocale.sideBar.toc[key]).toBeTruthy()
    }
  })
})
