import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { isEqualAccelerator } from 'common/keybinding'
import keybindingsDarwin from 'main_renderer/keyboard/keybindingsDarwin'
import keybindingsLinux from 'main_renderer/keyboard/keybindingsLinux'
import keybindingsWindows from 'main_renderer/keyboard/keybindingsWindows'
import { applyShortcutStyle, type ShortcutPlatform } from 'main_renderer/keyboard/shortcutStyles'

const { register, unregister } = vi.hoisted(() => ({
  register: vi.fn(),
  unregister: vi.fn()
}))

vi.mock('electron', () => ({
  shell: { openPath: vi.fn(), openExternal: vi.fn() }
}))

vi.mock('@hfelix/electron-localshortcut', () => ({
  electronLocalshortcut: {
    register,
    unregister,
    setKeyboardLayout: vi.fn()
  },
  isValidElectronAccelerator: () => true
}))

vi.mock('main_renderer/keyboard', () => ({
  getKeyboardInfo: () => ({ layout: {}, keymap: {} }),
  keyboardLayoutMonitor: { addListener: vi.fn() }
}))

vi.mock('main_renderer/menu/actions/view', () => ({
  toggleSectionFold: vi.fn(),
  foldAllSections: vi.fn(),
  unfoldAllSections: vi.fn(),
  toggleSplitEditor: vi.fn(),
  toggleTableOfContents: vi.fn(),
  togglePinOutlineRight: vi.fn(),
  typewriterMode: vi.fn(),
  focusMode: vi.fn(),
  sourceCodeMode: vi.fn(),
  toggleSidebar: vi.fn(),
  toggleTabbar: vi.fn(),
  toggleStatusbar: vi.fn(),
  reloadImages: vi.fn()
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string) => key
}))

import Keybindings from 'main_renderer/keyboard/shortcutHandler'
import viewMenuTemplate from 'main_renderer/menu/templates/view'

type CommandManagerArg = ConstructorParameters<typeof Keybindings>[0]
type AppEnvironmentArg = ConstructorParameters<typeof Keybindings>[1]

const tmpDirs: string[] = []

const makeKeybindings = (
  initialUserBindings?: Record<string, string>,
  shortcutStyle: 'marktext' | 'typora' = 'typora'
) => {
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m8-kb-'))
  tmpDirs.push(userDataPath)
  const keybindingsPath = path.join(userDataPath, 'keybindings.json')
  if (initialUserBindings) {
    fs.writeFileSync(keybindingsPath, JSON.stringify(initialUserBindings, null, 2), 'utf8')
  }
  const commandManager = {
    has: () => true,
    execute: vi.fn()
  } as unknown as CommandManagerArg
  const appEnvironment = {
    paths: { userDataPath },
    isDevMode: false
  } as unknown as AppEnvironmentArg
  return {
    kb: new Keybindings(commandManager, appEnvironment, shortcutStyle),
    keybindingsPath
  }
}

afterEach(() => {
  register.mockClear()
  unregister.mockClear()
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('M8 (BL-003c) default section fold shortcuts', () => {
  it('assigns 3-platform default shortcuts for section fold commands', () => {
    expect(keybindingsWindows.get('view.toggle-section-fold')).toBe('Ctrl+[')
    expect(keybindingsWindows.get('view.fold-all')).toBe('Ctrl+Alt+Shift+[')
    expect(keybindingsWindows.get('view.unfold-all')).toBe('Ctrl+Alt+Shift+]')

    expect(keybindingsLinux.get('view.toggle-section-fold')).toBe('Ctrl+[')
    expect(keybindingsLinux.get('view.fold-all')).toBe('Ctrl+Alt+Shift+[')
    expect(keybindingsLinux.get('view.unfold-all')).toBe('Ctrl+Alt+Shift+]')

    expect(keybindingsDarwin.get('view.toggle-section-fold')).toBe('Command+Option+[')
    expect(keybindingsDarwin.get('view.fold-all')).toBe('Command+Option+Shift+[')
    expect(keybindingsDarwin.get('view.unfold-all')).toBe('Command+Option+Shift+]')
  })

  it('has zero duplicate accelerators across all 3 platforms in both marktext and typora styles', () => {
    const platforms: Array<{ platform: ShortcutPlatform; map: ReadonlyMap<string, string> }> = [
      { platform: 'win32', map: keybindingsWindows },
      { platform: 'linux', map: keybindingsLinux },
      { platform: 'darwin', map: keybindingsDarwin }
    ]

    for (const { platform, map } of platforms) {
      for (const style of ['marktext', 'typora'] as const) {
        const effective = applyShortcutStyle(map, style, platform)
        const expectedToggle = platform === 'darwin' ? 'Command+Option+[' : 'Ctrl+['
        const expectedFoldAll = platform === 'darwin' ? 'Command+Option+Shift+[' : 'Ctrl+Alt+Shift+['
        const expectedUnfoldAll = platform === 'darwin' ? 'Command+Option+Shift+]' : 'Ctrl+Alt+Shift+]'

        expect(effective.get('view.toggle-section-fold')).toBe(expectedToggle)
        expect(effective.get('view.fold-all')).toBe(expectedFoldAll)
        expect(effective.get('view.unfold-all')).toBe(expectedUnfoldAll)

        const foldIds = new Set(['view.toggle-section-fold', 'view.fold-all', 'view.unfold-all'])
        for (const foldId of foldIds) {
          const foldAccel = effective.get(foldId)!
          for (const [id, accelerator] of effective) {
            if (!accelerator || id === foldId) continue
            expect(
              isEqualAccelerator(foldAccel, accelerator),
              `[${platform}/${style}] ${foldId} (${foldAccel}) duplicates ${id} (${accelerator})`
            ).toBe(false)
          }
        }

        if (style === 'typora') {
          const seen = new Map<string, string>()
          for (const [id, accelerator] of effective) {
            if (!accelerator) continue
            const duplicate = [...seen].find(([existing]) => isEqualAccelerator(existing, accelerator))
            expect(
              duplicate,
              `[${platform}/${style}] ${id} (${accelerator}) duplicates ${duplicate?.[1] ?? ''}`
            ).toBeUndefined()
            seen.set(accelerator, id)
          }
        }
      }
    }
  })

  it('preserves existing user keybindings.json without overwriting custom or conflicting bindings', () => {
    const customConfig = {
      'view.toggle-section-fold': 'Ctrl+Alt+F',
      'file.open-file': 'Ctrl+Alt+Shift+['
    }
    const rawBefore = JSON.stringify(customConfig, null, 2)
    const { kb, keybindingsPath } = makeKeybindings(customConfig, 'typora')

    // User custom shortcut is kept, unbound fold command gets default, and user-claimed accelerator is not stolen.
    expect(kb.getAccelerator('view.toggle-section-fold')).toBe('Ctrl+Alt+F')
    expect(kb.getAccelerator('file.open-file')).toBe('Ctrl+Alt+Shift+[')
    expect(kb.getAccelerator('view.fold-all')).toBeNull()
    expect(kb.getAccelerator('view.unfold-all')).toBe(
      process.platform === 'darwin' ? 'Command+Option+Shift+]' : 'Ctrl+Alt+Shift+]'
    )

    // Disk file must remain untouched.
    expect(fs.readFileSync(keybindingsPath, 'utf8')).toBe(rawBefore)
  })

  it('populates Electron view menu accelerators from Keybindings defaults', () => {
    const { kb } = makeKeybindings(undefined, 'typora')
    const menu = viewMenuTemplate(kb)
    const submenu = (menu.submenu ?? []) as Array<{ label?: string; accelerator?: string }>

    const toggleItem = submenu.find(item => item.label === 'menu.view.toggleSectionFold')
    const foldAllItem = submenu.find(item => item.label === 'menu.view.foldAll')
    const unfoldAllItem = submenu.find(item => item.label === 'menu.view.unfoldAll')

    const expectedToggle = process.platform === 'darwin' ? 'Command+Option+[' : 'Ctrl+['
    const expectedFoldAll = process.platform === 'darwin' ? 'Command+Option+Shift+[' : 'Ctrl+Alt+Shift+['
    const expectedUnfoldAll = process.platform === 'darwin' ? 'Command+Option+Shift+]' : 'Ctrl+Alt+Shift+]'

    expect(toggleItem?.accelerator).toBe(expectedToggle)
    expect(foldAllItem?.accelerator).toBe(expectedFoldAll)
    expect(unfoldAllItem?.accelerator).toBe(expectedUnfoldAll)
  })
})
