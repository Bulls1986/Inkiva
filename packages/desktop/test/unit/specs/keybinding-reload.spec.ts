import { describe, it, expect, vi, afterEach } from 'vitest'
import os from 'os'
import path from 'path'
import fs from 'fs'

// Main-process slice: instantiate the real `Keybindings` against a temp config
// dir and a fake window, then verify that saving new user keybindings applies
// them live (re-registers shortcuts) rather than only persisting to disk.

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

import Keybindings from 'main_renderer/keyboard/shortcutHandler'

type CommandManagerArg = ConstructorParameters<typeof Keybindings>[0]
type AppEnvironmentArg = ConstructorParameters<typeof Keybindings>[1]
type WinArg = Parameters<Keybindings['registerEditorKeyHandlers']>[0]

const tmpDirs: string[] = []

const makeKeybindings = (shortcutStyle?: 'marktext' | 'typora') => {
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-keybindings-'))
  tmpDirs.push(userDataPath)
  const commandManager = {
    has: () => true,
    execute: vi.fn()
  } as unknown as CommandManagerArg
  const appEnvironment = {
    paths: { userDataPath },
    isDevMode: false
  } as unknown as AppEnvironmentArg
  return new Keybindings(commandManager, appEnvironment, shortcutStyle)
}

afterEach(() => {
  register.mockClear()
  unregister.mockClear()
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Keybindings.setUserKeybindings live re-registration (#3681)', () => {
  it('re-registers shortcuts on open windows so changes apply without a restart', async() => {
    const kb = makeKeybindings()
    const win = { isDestroyed: () => false } as unknown as WinArg
    register.mockClear()
    unregister.mockClear()

    const NEW_ACCEL = 'CmdOrCtrl+Alt+Shift+S'
    await kb.setUserKeybindings(new Map([['file.save', NEW_ACCEL]]), [win])

    // The active key map reflects the new binding immediately.
    expect(kb.getAccelerator('file.save')).toBe(NEW_ACCEL)
    // The changed accelerator is registered live on the open window.
    expect(register).toHaveBeenCalledWith(win, NEW_ACCEL, expect.any(Function))
    // The previously registered accelerators were torn down first.
    expect(unregister).toHaveBeenCalled()
  })

  it('skips destroyed windows', async() => {
    const kb = makeKeybindings()
    const win = { isDestroyed: () => true } as unknown as WinArg
    register.mockClear()

    await kb.setUserKeybindings(new Map([['file.save', 'CmdOrCtrl+Alt+Shift+S']]), [win])

    expect(register).not.toHaveBeenCalled()
  })

  it('uses Typora shortcuts when no persisted style is provided', () => {
    const kb = makeKeybindings()

    expect(kb.getShortcutStyle()).toBe('typora')
    expect(kb.getAccelerator('paragraph.heading-1')).toBe(
      process.platform === 'darwin' ? 'Command+1' : 'Ctrl+1'
    )
  })

  it('switches presets live without changing custom keybindings', async() => {
    const kb = makeKeybindings('marktext')
    const win = { isDestroyed: () => false } as unknown as WinArg
    const customAccelerator = 'Ctrl+Alt+Shift+K'

    await kb.setUserKeybindings(new Map([['format.hyperlink', customAccelerator]]))
    register.mockClear()
    unregister.mockClear()

    expect(kb.setShortcutStyle('typora', [win])).toBe(true)
    expect(kb.getShortcutStyle()).toBe('typora')
    expect(kb.getAccelerator('format.hyperlink')).toBe(customAccelerator)
    expect(kb.getUserKeybindings().get('format.hyperlink')).toBe(customAccelerator)
    expect(kb.getAccelerator('paragraph.heading-1')).toBe('Ctrl+1')
    expect(unregister).toHaveBeenCalled()
    expect(register).toHaveBeenCalledWith(win, customAccelerator, expect.any(Function))

    expect(kb.setShortcutStyle('marktext', [win])).toBe(true)
    expect(kb.getAccelerator('format.hyperlink')).toBe(customAccelerator)
    expect(kb.getUserKeybindings().get('format.hyperlink')).toBe(customAccelerator)
  })

  it('R5-5-1: keeps in-memory keybindings unchanged and cleans temp file when atomic save fails', async() => {
    const kb = makeKeybindings('marktext')
    const win = { isDestroyed: () => false } as unknown as WinArg
    const initialAccel = 'Ctrl+Alt+Shift+K'
    expect(await kb.setUserKeybindings(new Map([['format.hyperlink', initialAccel]]), [win])).toBe(true)
    expect(kb.getAccelerator('format.hyperlink')).toBe(initialAccel)

    const fsPromises = await import('fs/promises')
    const writeFileSpy = vi.spyOn(fsPromises.default, 'writeFile')
    const renameSpy = vi.spyOn(fsPromises.default, 'rename').mockRejectedValueOnce(new Error('EACCES'))
    register.mockClear()
    unregister.mockClear()

    try {
      const ok = await kb.setUserKeybindings(new Map([['format.hyperlink', 'Ctrl+Alt+Shift+J']]), [win])
      expect(ok).toBe(false)
      expect(renameSpy).toHaveBeenCalledTimes(1)
      expect(writeFileSpy).toHaveBeenCalled()
      // Memory state and live registrations remain at the previous valid binding.
      expect(kb.getUserKeybindings().get('format.hyperlink')).toBe(initialAccel)
      expect(kb.getAccelerator('format.hyperlink')).toBe(initialAccel)
      expect(register).not.toHaveBeenCalled()
      expect(unregister).not.toHaveBeenCalled()
      // No leftover .tmp file in config dir.
      const entries = fs.readdirSync(path.dirname(kb.configPath))
      expect(entries.filter((name) => name.endsWith('.tmp'))).toEqual([])
    } finally {
      writeFileSpy.mockRestore()
      renameSpy.mockRestore()
    }
  })

  it('R5-5-1: rejects null and array payloads in _loadUserKeybindingsFromDisk', () => {
    const kb = makeKeybindings('marktext')
    fs.writeFileSync(kb.configPath, 'null', 'utf8')
    expect(kb._loadUserKeybindingsFromDisk()).toBeNull()

    fs.writeFileSync(kb.configPath, '["CmdOrCtrl+S"]', 'utf8')
    expect(kb._loadUserKeybindingsFromDisk()).toBeNull()
  })

  it('R5-5-1: preserves existing keys and userKeybindings when disk keybindings.json contains duplicates', async() => {
    const kb = makeKeybindings('marktext')
    const win = { isDestroyed: () => false } as unknown as WinArg
    const initialAccel = 'Ctrl+Alt+Shift+K'
    expect(await kb.setUserKeybindings(new Map([['format.hyperlink', initialAccel]]), [win])).toBe(true)

    const dupPayload = JSON.stringify({
      'file.save': 'Ctrl+Alt+Shift+D',
      'file.save-as': 'Ctrl+Alt+Shift+D'
    })
    fs.writeFileSync(kb.configPath, dupPayload, 'utf8')
    register.mockClear()
    unregister.mockClear()

    kb._reloadKeybindings([win])

    expect(kb.getAccelerator('format.hyperlink')).toBe(initialAccel)
    expect(kb.getUserKeybindings().get('format.hyperlink')).toBe(initialAccel)
    expect(register).not.toHaveBeenCalled()
    expect(unregister).not.toHaveBeenCalled()
  })
})
