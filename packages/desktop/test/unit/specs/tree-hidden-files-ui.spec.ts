import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isHiddenTreeItem } from '../../../src/renderer/src/components/sideBar/hiddenFiles'

const here = dirname(fileURLToPath(import.meta.url))
const renderer = resolve(here, '../../../src/renderer/src')
const localesDir = resolve(here, '../../../static/locales')

const readRenderer = (relativePath: string): string =>
  readFileSync(resolve(renderer, relativePath), 'utf8')

interface LocaleShape {
  sideBar: {
    tree: {
      showHiddenFiles: string
      hideHiddenFiles: string
    }
  }
  preferences: {
    general: {
      sidebar: {
        showHiddenFiles: string
        showHiddenFilesNotes: string
        searchIncludeHidden: string
        searchIncludeHiddenNotes: string
      }
    }
  }
  commands: {
    sidebar: {
      toggleHiddenFiles: string
    }
  }
  contextMenu: {
    sideBar: {
      toggleHiddenFiles: string
    }
  }
}

const readLocale = (file: string): LocaleShape =>
  JSON.parse(readFileSync(resolve(localesDir, file), 'utf8')) as LocaleShape

describe('M1 (BL-024) tree hidden files UI', () => {
  it('identifies dotfiles, dot-folders, and descendants inside dot-folders without dimming normal files under a dot-named root', () => {
    expect(isHiddenTreeItem('/repo/.claude', '/repo')).toBe(true)
    expect(isHiddenTreeItem('/repo/.claude/commands/review.md', '/repo')).toBe(true)
    expect(isHiddenTreeItem('/repo/.editorconfig', '/repo')).toBe(true)
    expect(isHiddenTreeItem('/repo/docs/README.md', '/repo')).toBe(false)
    expect(isHiddenTreeItem('C:\\Users\\dev\\.dotroot\\docs\\README.md', 'C:\\Users\\dev\\.dotroot')).toBe(false)
    expect(isHiddenTreeItem('C:\\Users\\dev\\.dotroot\\.github\\ci.yml', 'C:\\Users\\dev\\.dotroot')).toBe(true)
    expect(isHiddenTreeItem('.gitignore')).toBe(true)
    expect(isHiddenTreeItem('README.md')).toBe(false)
  })

  it('defines --tree-hidden-item-text and --tree-hidden-item-icon tokens across Light, Dark, and Paper themes', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')

    expect(tokens).toContain('--tree-hidden-item-text: #6E7885;')
    expect(tokens).toContain('--tree-hidden-item-icon: #919BA6;')
    expect(tokens).toContain('--tree-hidden-item-text: #87919E;')
    expect(tokens).toContain('--tree-hidden-item-icon: #6D7784;')
    expect(tokens).toContain('--tree-hidden-item-text: #7A8087;')
    expect(tokens).toContain('--tree-hidden-item-icon: #989EA4;')
  })

  it('wires the project-tree header eye/eye-off toggle button to treeShowHiddenFiles without touching searchIncludeHidden', () => {
    const tree = readRenderer('components/sideBar/tree.vue')

    expect(tree).toContain('tree-hidden-toggle')
    expect(tree).toContain('treeShowHiddenFiles')
    expect(tree).toContain(':aria-pressed="treeShowHiddenFiles"')
    expect(tree).toContain("type: 'treeShowHiddenFiles'")
    expect(tree).not.toContain('searchIncludeHidden')
  })

  it('applies low-saturation hidden-item styling in treeFolder, treeFile, and treeVirtualized', () => {
    const folder = readRenderer('components/sideBar/treeFolder.vue')
    const file = readRenderer('components/sideBar/treeFile.vue')
    const virtualized = readRenderer('components/sideBar/treeVirtualized.vue')

    for (const source of [folder, file, virtualized]) {
      expect(source).toContain('is-hidden-item')
      expect(source).toContain('isHiddenTreeItem')
      expect(source).toContain('var(--tree-hidden-item-text)')
    }
    expect(folder).toContain('var(--tree-hidden-item-icon)')
    expect(file).toContain('var(--tree-hidden-item-icon)')
    expect(virtualized).toContain('var(--tree-hidden-item-icon)')
  })

  it('exposes treeShowHiddenFiles and searchIncludeHidden independently in Preferences -> Sidebar', () => {
    const general = readRenderer('prefComponents/general/index.vue')

    expect(general).toContain('treeShowHiddenFiles')
    expect(general).toContain('searchIncludeHidden')
    expect(general).toContain("onSelectChange('treeShowHiddenFiles', value)")
    expect(general).toContain("onSelectChange('searchIncludeHidden', value)")
  })

  it('registers command palette and sidebar context menu toggle for hidden files', () => {
    const commands = readRenderer('commands/index.ts')
    const descriptions = readRenderer('commands/descriptions.ts')
    const menuItems = readRenderer('contextMenu/sideBar/menuItems.ts')
    const contextMenu = readRenderer('contextMenu/sideBar/index.ts')

    expect(commands).toContain("'sidebar.toggle-hidden-files'")
    expect(descriptions).toContain("'sidebar.toggle-hidden-files'")
    expect(menuItems).toContain('toggleHiddenFiles')
    expect(contextMenu).toContain('getToggleHiddenFiles')
  })

  it('provides en and zh-CN translations without forbidden workspace wording', () => {
    const en = readLocale('en.json')
    const zh = readLocale('zh-CN.json')

    for (const locale of [en, zh]) {
      expect(locale.sideBar.tree.showHiddenFiles).toBeTruthy()
      expect(locale.sideBar.tree.hideHiddenFiles).toBeTruthy()
      expect(locale.preferences.general.sidebar.showHiddenFiles).toBeTruthy()
      expect(locale.preferences.general.sidebar.showHiddenFilesNotes).toBeTruthy()
      expect(locale.preferences.general.sidebar.searchIncludeHidden).toBeTruthy()
      expect(locale.preferences.general.sidebar.searchIncludeHiddenNotes).toBeTruthy()
      expect(locale.commands.sidebar.toggleHiddenFiles).toBeTruthy()
      expect(locale.contextMenu.sideBar.toggleHiddenFiles).toBeTruthy()
    }

    const newStrings = [
      en.sideBar.tree.showHiddenFiles,
      en.sideBar.tree.hideHiddenFiles,
      en.preferences.general.sidebar.showHiddenFiles,
      en.preferences.general.sidebar.showHiddenFilesNotes,
      en.preferences.general.sidebar.searchIncludeHidden,
      en.preferences.general.sidebar.searchIncludeHiddenNotes,
      en.commands.sidebar.toggleHiddenFiles,
      en.contextMenu.sideBar.toggleHiddenFiles,
      zh.sideBar.tree.showHiddenFiles,
      zh.sideBar.tree.hideHiddenFiles,
      zh.preferences.general.sidebar.showHiddenFiles,
      zh.preferences.general.sidebar.showHiddenFilesNotes,
      zh.preferences.general.sidebar.searchIncludeHidden,
      zh.preferences.general.sidebar.searchIncludeHiddenNotes,
      zh.commands.sidebar.toggleHiddenFiles,
      zh.contextMenu.sideBar.toggleHiddenFiles
    ].join('\n')

    expect(newStrings.toLowerCase()).not.toContain('workspace')
    expect(newStrings).not.toContain('工作区')
  })
})
