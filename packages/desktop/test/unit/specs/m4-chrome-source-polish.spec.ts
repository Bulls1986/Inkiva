import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import COMMANDS from '../../../src/common/commands/constants'
import { loadViewCommands } from '../../../src/main/menu/actions/view'
import keybindingsDarwin from '../../../src/main/keyboard/keybindingsDarwin'
import keybindingsLinux from '../../../src/main/keyboard/keybindingsLinux'
import keybindingsWindows from '../../../src/main/keyboard/keybindingsWindows'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readDesktop = (relativePath: string): string =>
  readFileSync(resolve(desktopRoot, relativePath), 'utf8').replace(/\r\n/g, '\n')

const readRenderer = (relativePath: string): string =>
  readFileSync(resolve(rendererRoot, relativePath), 'utf8').replace(/\r\n/g, '\n')

const hexToRgb = (hex: string): [number, number, number] => {
  const clean = hex.replace('#', '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = relativeLuminance(fgHex)
  const l2 = relativeLuminance(bgHex)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const extractBlock = (css: string, selector: string): string => {
  const start = css.indexOf(selector)
  if (start === -1) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}

const extractTokenValue = (block: string, token: string): string => {
  const match = block.match(new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})`))
  return match?.[1] ?? ''
}

describe('Inkiva v0.8.0 M4 chrome slimming, source syntax highlight, welcome/status bar, fold commands & M1/M2 polish', () => {
  it('sets 38px chrome height, 26px statusbar height, and three-theme WCAG AA source syntax tokens', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    const indexCss = readRenderer('assets/styles/index.css')
    const darkTheme = readRenderer('assets/themes/dark.theme.css')

    expect(tokens).toContain('--titleBarHeight: 38px;')
    expect(tokens).toContain('--workspace-header-height: 38px;')
    expect(tokens).toContain('--status-bar-height: 26px;')
    expect(indexCss).toContain('--titleBarHeight: 38px;')
    expect(indexCss).toContain('--workspace-header-height: 38px;')
    expect(darkTheme).toContain('--titleBarHeight: 38px;')
    expect(darkTheme).toContain('--workspace-header-height: 38px;')

    const syntaxTokens = [
      '--source-syntax-heading',
      '--source-syntax-strong',
      '--source-syntax-em',
      '--source-syntax-link',
      '--source-syntax-url',
      '--source-syntax-code',
      '--source-syntax-quote',
      '--source-syntax-marker',
      '--source-syntax-comment',
      '--source-syntax-meta'
    ]
    const themes = [
      ['light', extractBlock(tokens, ':root {'), '#FFFFFF'],
      ['dark', extractBlock(tokens, ":root[data-inkiva-appearance='dark']"), '#1B1D21'],
      ['paper', extractBlock(tokens, ":root[data-inkiva-appearance='paper']"), '#F8F8F6']
    ] as const

    for (const [themeName, block, bgHex] of themes) {
      for (const token of syntaxTokens) {
        const value = extractTokenValue(block, token)
        expect(value, `${themeName} missing ${token}`).toMatch(/^#[0-9a-fA-F]{6}$/)
        expect(contrastRatio(value, bgHex), `${themeName} ${token} contrast`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('removes third-party railscasts theme from CodeMirror and binds syntax colors to source-syntax tokens', () => {
    const cmIndex = readRenderer('codeMirror/index.ts')
    const cmCss = readRenderer('codeMirror/index.css')
    const sourceCode = readRenderer('components/editorWithTabs/sourceCode.vue')
    const themeUtil = readRenderer('util/theme.ts')

    expect(cmIndex).not.toContain('railscasts')
    expect(themeUtil).not.toContain('railscasts')
    expect(sourceCode).not.toContain('railscasts')
    expect(cmCss).toContain('var(--source-syntax-heading)')
    expect(cmCss).toContain('var(--source-syntax-strong)')
    expect(cmCss).toContain('var(--source-syntax-em)')
    expect(cmCss).toContain('var(--source-syntax-link)')
    expect(cmCss).toContain('var(--source-syntax-url)')
    expect(cmCss).toContain('var(--source-syntax-code)')
    expect(cmCss).toContain('var(--source-syntax-quote)')
    expect(cmCss).toContain('var(--source-syntax-marker)')
    expect(cmCss).toContain('var(--source-syntax-comment)')
    expect(cmCss).toContain('var(--source-syntax-meta)')
  })

  it('unifies active tab indicator with sidebar, hides titlebar document status without an open file, and ships the bottom status bar', () => {
    const titleBar = readRenderer('components/titleBar/index.vue')
    const tabs = readRenderer('components/editorWithTabs/tabs.vue')
    const editorWithTabs = readRenderer('components/editorWithTabs/index.vue')
    const statusBarPath = resolve(rendererRoot, 'components/statusBar/EditorStatusBar.vue')
    const app = readRenderer('pages/app.vue')
    const viewMenu = readDesktop('src/main/menu/templates/view.ts')
    const enLocale = JSON.parse(readDesktop('static/locales/en.json')) as Record<string, unknown>
    const zhLocale = JSON.parse(readDesktop('static/locales/zh-CN.json')) as Record<string, unknown>

    expect(titleBar).toContain('v-if="showCustomTitleBar && filename"')
    expect(tabs).toContain('height: 2px;')
    expect(tabs).toContain('background: var(--color-accent);')
    expect(tabs).not.toContain('height: 7px;')
    expect(editorWithTabs).toContain("t('editor.degradedNotice')")
    expect(editorWithTabs).not.toContain('Large document mode keeps the full text editable')

    expect(existsSync(statusBarPath)).toBe(true)
    const statusBar = readRenderer('components/statusBar/EditorStatusBar.vue')
    expect(statusBar).toContain('editor-statusbar')
    expect(statusBar).toContain('statusbar-source-exit')
    expect(statusBar).toContain('var(--status-bar-height)')
    expect(app).toContain('EditorStatusBar')
    expect(viewMenu).toContain('view.toggle-statusbar')
    expect((enLocale.editor as Record<string, unknown>).degradedNotice).toBeTruthy()
    expect((zhLocale.editor as Record<string, unknown>).degradedNotice).toBeTruthy()
  })

  it('refactors Welcome screen with official SVG logo, single-click open, pushpin icon, and Open Folder button', () => {
    const recent = readRenderer('components/recent/index.vue')

    expect(recent).not.toContain('<Paperclip')
    expect(recent).not.toContain('class="welcome-mark"')
    expect(recent).toContain('data-testid="welcome-open-folder"')
    expect(recent).toContain('@click="openRecent(item)"')
    expect(recent).not.toContain('@dblclick.stop="openRecent(item)"')
    expect(recent).toContain('<svg')
    expect(recent).toContain('max-width: 560px')
  })

  it('registers first-class heading collapse commands across Muya bridge, menu, command palette, and keybindings', () => {
    const constants = readDesktop('src/common/commands/constants.ts')
    const descriptions = readRenderer('commands/descriptions.ts')
    const commandsIndex = readRenderer('commands/index.ts')
    const viewMenu = readDesktop('src/main/menu/templates/view.ts')
    const editor = readRenderer('components/editorWithTabs/editor.vue')

    expect(constants).toContain('VIEW_TOGGLE_SECTION_FOLD')
    expect(constants).toContain('VIEW_FOLD_ALL')
    expect(constants).toContain('VIEW_UNFOLD_ALL')
    expect(descriptions).toContain('view.toggle-section-fold')
    expect(descriptions).toContain('view.fold-all')
    expect(descriptions).toContain('view.unfold-all')
    expect(commandsIndex).toContain('view.toggle-section-fold')
    expect(commandsIndex).toContain('view.fold-all')
    expect(commandsIndex).toContain('view.unfold-all')
    expect(viewMenu).toContain('view.toggle-section-fold')
    expect(viewMenu).toContain('view.fold-all')
    expect(viewMenu).toContain('view.unfold-all')
    expect(editor).toContain('toggleCurrentHeadingCollapse')
    expect(editor).toContain('collapseAllHeadings')
    expect(editor).toContain('expandAllHeadings')
  })

  it('closes all 6 M1/M2 deferred non-blocking UI polish items', () => {
    const updateCard = readRenderer('components/updater/UpdateCard.vue')
    const updateStatusBar = readRenderer('components/updater/UpdateStatusBar.vue')
    const docIntel = readRenderer('components/sideBar/documentIntelligence.vue')
    const diffDialog = readRenderer('components/sideBar/HistoryDiffDialog.vue')

    expect(updateCard).toContain('margin-left: auto;')
    expect(updateCard).not.toMatch(/\.uc-link-btn\s*\{[^}]*margin-right:\s*auto/)
    expect(updateCard).toContain('var(--workspace-header-height')
    expect(updateCard).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[^}]*\.uc-progress-fill/)
    expect(updateStatusBar).toContain('background: var(--color-success-soft);')
    expect(updateStatusBar).toContain('background: var(--color-danger-soft);')
    expect(docIntel).toMatch(/\.restore-button--primary\s*\{[^}]*var\(--color-accent-solid\)/)
    expect(diffDialog).toMatch(/\.diff-hunk-copy\.copied\s*\{[^}]*var\(--color-success-text\)/)
    expect(docIntel).toMatch(/data-inkiva-appearance=['"]dark['"][\s\S]*?\.segmented-tab\.active[\s\S]*?1px solid var\(--border-subtle\)/)
  })

  it('defaults showStatusBar to true, toggles and persists statusBarVisibility, and registers view commands at runtime', () => {
    setActivePinia(createPinia())
    const send = vi.fn()
    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      inkiva: { env: { windowId: 7 } },
      electron: {
        ipcRenderer: { send, on: vi.fn() }
      }
    }

    const layoutStore = useLayoutStore()
    const preferencesStore = usePreferencesStore()
    const setPrefSpy = vi
      .spyOn(preferencesStore, 'SET_SINGLE_PREFERENCE')
      .mockResolvedValue({ ok: true, applied: {} })

    expect(layoutStore.showStatusBar).toBe(true)
    layoutStore.TOGGLE_LAYOUT_ENTRY('showStatusBar')
    expect(layoutStore.showStatusBar).toBe(false)
    expect(setPrefSpy).toHaveBeenCalledWith({ type: 'statusBarVisibility', value: false })

    const registered = new Map<string, (...args: unknown[]) => void>()
    loadViewCommands({
      add: (id: string, cb: (...args: unknown[]) => void) => {
        registered.set(id, cb)
      }
    } as Parameters<typeof loadViewCommands>[0])

    for (const cmd of [
      COMMANDS.VIEW_TOGGLE_STATUSBAR,
      COMMANDS.VIEW_TOGGLE_SECTION_FOLD,
      COMMANDS.VIEW_FOLD_ALL,
      COMMANDS.VIEW_UNFOLD_ALL
    ]) {
      expect(registered.has(cmd), `missing runtime view command ${cmd}`).toBe(true)
      expect(keybindingsWindows.has(cmd), `win keybinding ${cmd}`).toBe(true)
      expect(keybindingsLinux.has(cmd), `linux keybinding ${cmd}`).toBe(true)
      expect(keybindingsDarwin.has(cmd), `darwin keybinding ${cmd}`).toBe(true)
    }

    const mockSend = vi.fn()
    registered.get(COMMANDS.VIEW_FOLD_ALL)?.({ webContents: { send: mockSend } })
    expect(mockSend).toHaveBeenCalledWith('mt::execute-command-by-id', COMMANDS.VIEW_FOLD_ALL)
  })

  it('maintains WCAG AA >= 4.5:1 contrast across Light, Dark, and Paper for alpha-blended status pills and M1/M2 accents', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    const blendRgba = (fg: [number, number, number], alpha: number, bgHex: string): string => {
      const [br, bg, bb] = hexToRgb(bgHex)
      const ch = (f: number, b: number) => Math.round(f * alpha + b * (1 - alpha)).toString(16).padStart(2, '0')
      return `#${ch(fg[0], br)}${ch(fg[1], bg)}${ch(fg[2], bb)}`
    }
    const extractRgba = (block: string, token: string): [[number, number, number], number] | null => {
      const m = block.match(new RegExp(`${token}\\s*:\\s*rgb\\((\\d+)\\s+(\\d+)\\s+(\\d+)\\s*/\\s*(\\d+)%\\)`))
      if (!m) return null
      return [[Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4]) / 100]
    }

    const lightBlock = extractBlock(tokens, ':root {')
    const darkBlock = extractBlock(tokens, ":root[data-inkiva-appearance='dark']")
    const paperBlock = extractBlock(tokens, ":root[data-inkiva-appearance='paper']")

    const configs = [
      { name: 'light', chrome: '#F7F8FA', accent: '#084DB5', success: '#16794b', danger: '#b91c1c', accentSolid: '#0B63E5', block: lightBlock },
      { name: 'dark', chrome: '#181A1E', accent: '#4C9AFF', success: '#4ade80', danger: '#f87171', accentSolid: '#2563EB', block: darkBlock },
      { name: 'paper', chrome: '#F1F2F0', accent: '#084DB5', success: '#136D43', danger: '#b91c1c', accentSolid: '#0B63E5', block: paperBlock }
    ] as const

    for (const cfg of configs) {
      expect(extractTokenValue(cfg.block, '--color-accent-text')).toBe(cfg.accent)
      expect(extractTokenValue(cfg.block, '--color-success-text')).toBe(cfg.success)
    }

    for (const cfg of configs) {
      const accentSoft = extractRgba(cfg.block, '--color-accent-soft') ?? [[11, 99, 229], 0.08]
      const successSoft = extractRgba(cfg.block, '--color-success-soft') ?? [[31, 157, 98], 0.1]
      const dangerSoft = extractRgba(cfg.block, '--color-danger-soft') ?? [[214, 69, 69], 0.1]

      expect(
        contrastRatio(cfg.accent, blendRgba(accentSoft[0], accentSoft[1], cfg.chrome)),
        `${cfg.name} accent pill AA`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(cfg.success, blendRgba(successSoft[0], successSoft[1], cfg.chrome)),
        `${cfg.name} success pill AA`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(cfg.danger, blendRgba(dangerSoft[0], dangerSoft[1], cfg.chrome)),
        `${cfg.name} danger pill AA`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio('#FFFFFF', cfg.accentSolid),
        `${cfg.name} restore solid button AA`
      ).toBeGreaterThanOrEqual(4.5)
    }

    const statusBarSrc = readRenderer('components/statusBar/EditorStatusBar.vue')
    const enLocale = JSON.parse(readDesktop('static/locales/en.json')) as { statusBar?: Record<string, string> }
    const zhLocale = JSON.parse(readDesktop('static/locales/zh-CN.json')) as { statusBar?: Record<string, string> }
    expect(statusBarSrc).not.toMatch(/>\s*[A-Z]\s+\{\{/)
    for (const k of ['sourceModeExit', 'sourceLabel', 'focusLabel', 'typewriterLabel', 'wordCountSummary']) {
      expect(enLocale.statusBar?.[k]).toBeTruthy()
      expect(zhLocale.statusBar?.[k]).toBeTruthy()
    }
  })
})
