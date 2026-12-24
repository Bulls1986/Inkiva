import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  ipcOn: new Map<string, (...args: unknown[]) => unknown>(),
  ipcHandle: new Map<string, (...args: unknown[]) => unknown>(),
  appOn: new Map<string, Array<(...args: unknown[]) => unknown>>(),
  showMessageBox: vi.fn(async(..._args: unknown[]) => ({ response: 0 })),
  openPath: vi.fn(async(..._args: unknown[]) => ''),
  openExternal: vi.fn(async(..._args: unknown[]) => undefined),
  showItemInFolder: vi.fn(),
  webContentsSend: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn()
}))

const mockWin = vi.hoisted(() => ({
  id: 1,
  isDestroyed: () => false,
  webContents: {
    id: 101,
    send: (...args: unknown[]) => state.webContentsSend(...args)
  }
}))

vi.mock('electron', () => ({
  app: {
    on: vi.fn((event: string, cb: (...args: unknown[]) => unknown) => {
      const list = state.appOn.get(event) ?? []
      list.push(cb)
      state.appOn.set(event, list)
    }),
    getPath: vi.fn(() => '/tmp'),
    getVersion: vi.fn(() => '0.17.0')
  },
  BrowserWindow: {
    fromWebContents: vi.fn(() => mockWin),
    getAllWindows: vi.fn(() => [mockWin])
  },
  dialog: {
    showMessageBox: (...args: unknown[]) => state.showMessageBox(...args),
    showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async() => ({ canceled: true, filePath: undefined }))
  },
  shell: {
    openPath: (...args: unknown[]) => state.openPath(...args),
    openExternal: (...args: unknown[]) => state.openExternal(...args),
    showItemInFolder: (...args: unknown[]) => state.showItemInFolder(...args)
  },
  clipboard: {
    writeText: vi.fn(async() => undefined),
    readText: vi.fn(async() => ''),
    availableFormats: vi.fn(() => []),
    readImage: vi.fn(() => ({ isEmpty: () => true }))
  },
  ipcMain: {
    on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
      state.ipcOn.set(channel, cb)
    }),
    handle: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
      state.ipcHandle.set(channel, cb)
    })
  }
}))

vi.mock('electron-log', () => ({
  default: {
    info: vi.fn(),
    warn: (...args: unknown[]) => state.logWarn(...args),
    error: (...args: unknown[]) => state.logError(...args),
    debug: vi.fn()
  }
}))

vi.mock('@hfelix/electron-localshortcut', () => ({
  electronLocalshortcut: {
    register: vi.fn(),
    unregister: vi.fn(),
    setKeyboardLayout: vi.fn()
  },
  isValidElectronAccelerator: (acc: string) =>
    typeof acc === 'string' && /^[A-Za-z0-9+_-]+$/.test(acc) && acc.length > 0
}))

vi.mock('main_renderer/keyboard', () => ({
  getKeyboardInfo: () => ({ layout: {}, keymap: {} }),
  keyboardLayoutMonitor: { addListener: vi.fn() }
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key}:${JSON.stringify(params)}` : key
}))

vi.mock('main_renderer/menu/actions/inkiva', () => ({
  userSetting: vi.fn()
}))

vi.mock('ced', () => ({
  default: () => 'UTF-8'
}))

vi.mock('main_renderer/menu/actions/view', () => ({
  showTabBar: vi.fn()
}))

import 'main_renderer/menu/actions/file'
import { registerShellHandlers } from 'main_renderer/ipc/shell'
import { registerEncryptionHandlers } from 'main_renderer/ipc/encryption'
import { registerFsHandlers } from 'main_renderer/ipc/fs'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import Keybindings from 'main_renderer/keyboard/shortcutHandler'
import {
  GitReadOnlyService,
  GIT_MAX_STDERR_BYTES
} from 'main_renderer/git/gitReadOnlyService'

const tmpDirs: string[] = []
const makeTmp = (prefix = 'inkiva-v017-r2-a-'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

beforeEach(() => {
  state.showMessageBox.mockReset().mockResolvedValue({ response: 0 })
  state.openPath.mockReset().mockResolvedValue('')
  state.openExternal.mockReset().mockResolvedValue(undefined)
  state.showItemInFolder.mockReset()
  state.webContentsSend.mockReset()
  state.logWarn.mockReset()
  state.logError.mockReset()
  state.appOn.clear()
  state.ipcHandle.clear()
  // Do NOT clear ipcOn before capturing module-load mt::format-link-click handler
})

afterEach(() => {
  documentEncryptionSessions.clearAll()
  vi.restoreAllMocks()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('v0.17.0 R2 Stream A: security hardening', () => {
  it('mt::format-link-click warns with real target name for benign-extension symlink to executable', async() => {
    const handler = state.ipcOn.get('mt::format-link-click')
    expect(handler).toBeTypeOf('function')

    const dir = makeTmp()
    const payloadPath = path.join(dir, 'payload.command')
    const symlinkPath = path.join(dir, 'report.pdf')
    fs.writeFileSync(payloadPath, '#!/bin/sh\necho hi\n', { mode: 0o755 })
    fs.symlinkSync(payloadPath, symlinkPath)
    const realPayloadPath = fs.realpathSync(payloadPath)

    // Cancel -> must prompt with real executable name and NOT call shell.openPath
    state.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await handler!(
      { sender: mockWin.webContents },
      { data: { href: './report.pdf' }, dirname: dir }
    )
    expect(state.showMessageBox).toHaveBeenCalledTimes(1)
    const dialogOpts = (state.showMessageBox.mock.calls as unknown[][])[0]?.[1] as {
      detail?: string
    }
    expect(dialogOpts?.detail).toContain('payload.command')
    expect(state.openPath).not.toHaveBeenCalled()

    // Confirm -> opens resolved realPath
    state.showMessageBox.mockResolvedValueOnce({ response: 1 })
    await handler!(
      { sender: mockWin.webContents },
      { data: { href: './report.pdf' }, dirname: dir }
    )
    expect(state.showMessageBox).toHaveBeenCalledTimes(2)
    expect(state.openPath).toHaveBeenCalledWith(realPayloadPath)
  })

  it('mt::format-link-click warns for symlink pointing to .sh script and rejects null-byte paths', async() => {
    const handler = state.ipcOn.get('mt::format-link-click')
    expect(handler).toBeTypeOf('function')

    const dir = makeTmp()
    const scriptPath = path.join(dir, 'helper.sh')
    const symlinkPath = path.join(dir, 'archive.zip')
    fs.writeFileSync(scriptPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    fs.symlinkSync(scriptPath, symlinkPath)

    state.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await handler!(
      { sender: mockWin.webContents },
      { data: { href: './archive.zip' }, dirname: dir }
    )
    expect(state.showMessageBox).toHaveBeenCalledTimes(1)
    const dialogOpts = (state.showMessageBox.mock.calls as unknown[][])[0]?.[1] as {
      detail?: string
    }
    expect(dialogOpts?.detail).toContain('helper.sh')
    expect(state.openPath).not.toHaveBeenCalled()

    await handler!(
      { sender: mockWin.webContents },
      { data: { href: 'evil\0.pdf' }, dirname: dir }
    )
    expect(state.openPath).not.toHaveBeenCalled()
  })

  it('mt::format-link-click opens benign regular files without warning dialog', async() => {
    const handler = state.ipcOn.get('mt::format-link-click')
    expect(handler).toBeTypeOf('function')

    const dir = makeTmp()
    const pdfPath = path.join(dir, 'guide.pdf')
    fs.writeFileSync(pdfPath, '%PDF-1.4\n', 'utf8')
    const realPdfPath = fs.realpathSync(pdfPath)

    await handler!(
      { sender: mockWin.webContents },
      { data: { href: './guide.pdf' }, dirname: dir }
    )
    expect(state.showMessageBox).not.toHaveBeenCalled()
    expect(state.openPath).toHaveBeenCalledWith(realPdfPath)
  })

  it('mt::shell::show-item validates path input and rejects non-string, empty, null-byte, and relative paths', () => {
    registerShellHandlers()
    const showItemHandler = state.ipcOn.get('mt::shell::show-item')
    expect(showItemHandler).toBeTypeOf('function')

    for (const badPath of [undefined, null, 42, '', '   ', '/tmp/a\0b.md', 'relative/file.md']) {
      showItemHandler!({}, badPath)
    }
    expect(state.showItemInFolder).not.toHaveBeenCalled()

    const dir = makeTmp()
    const validFile = path.join(dir, 'ok.md')
    showItemHandler!({}, validFile)
    expect(state.showItemInFolder).toHaveBeenCalledTimes(1)
    expect(state.showItemInFolder).toHaveBeenCalledWith(validFile)
  })

  it('mt::shell::open-path rejects invalid paths and symlinks pointing to executables', async() => {
    registerShellHandlers()
    const openPathHandler = state.ipcHandle.get('mt::shell::open-path')
    expect(openPathHandler).toBeTypeOf('function')

    for (const badPath of ['', '   ', 'rel/path.md', '/tmp/bad\0.md', null]) {
      await expect(openPathHandler!({}, badPath)).resolves.toBe('Invalid path')
    }

    const dir = makeTmp()
    const target = path.join(dir, 'run.command')
    const link = path.join(dir, 'readme.pdf')
    fs.writeFileSync(target, '#!/bin/sh\n', { mode: 0o755 })
    fs.symlinkSync(target, link)
    await expect(openPathHandler!({}, link)).resolves.toBe('Blocked executable file')
    expect(state.openPath).not.toHaveBeenCalled()
  })
})

describe('v0.17.0 R2 Stream A: real handler behavior tests', () => {
  it('registerEncryptionHandlers clears encryption sessions on will-quit, not before-quit', () => {
    registerEncryptionHandlers()
    expect(state.appOn.has('before-quit')).toBe(false)
    const willQuitListeners = state.appOn.get('will-quit') ?? []
    expect(willQuitListeners.length).toBeGreaterThanOrEqual(1)

    const derivedKey = Buffer.alloc(32, 7)
    documentEncryptionSessions.setSession({
      windowId: 1,
      tabId: 'tab-enc',
      pathname: '/tmp/secret.md',
      derivedKey,
      salt: Buffer.alloc(16, 1),
      scrypt: { N: 16384, r: 8, p: 1, dkLen: 32 }
    })
    expect(documentEncryptionSessions.getSession('tab-enc')).toBeDefined()

    for (const listener of willQuitListeners) {
      listener()
    }
    expect(documentEncryptionSessions.getSession('tab-enc')).toBeUndefined()
    expect(derivedKey.every((b) => b === 0)).toBe(true)
  })

  it('registerFsHandlers rejects invalid paths on stat, read-file, path-exists, readdir, and is-executable', async() => {
    registerFsHandlers()
    const channels = [
      'mt::fs::stat',
      'mt::fs::read-file',
      'mt::fs::path-exists',
      'mt::fs::readdir',
      'mt::fs::is-executable'
    ]
    const badPaths = ['', 'relative/file.md', '/tmp/a\0b.md', '/']
    for (const ch of channels) {
      const handler = state.ipcHandle.get(ch)
      expect(handler, `missing handler for ${ch}`).toBeTypeOf('function')
      for (const bad of badPaths) {
        await expect(async() => await handler!({}, bad), `${ch} should reject ${JSON.stringify(bad)}`).rejects.toThrow(
          /Invalid filesystem/
        )
      }
    }
  })

  it('Keybindings.setUserKeybindings rejects duplicate accelerators before writing keybindings.json', async() => {
    const dir = makeTmp('inkiva-v017-kb-')
    const kb = new Keybindings(
      { has: () => true, execute: vi.fn() } as never,
      { paths: { userDataPath: dir }, isDevMode: false } as never
    )
    const saveSpy = vi.spyOn(kb, '_saveUserKeybindings')

    const dupResult = await kb.setUserKeybindings(
      new Map([
        ['file.new-tab', 'CmdOrCtrl+K'],
        ['file.open-file', 'CmdOrCtrl+K']
      ])
    )
    expect(dupResult).toBe(false)
    expect(saveSpy).not.toHaveBeenCalled()
    expect(fs.existsSync(kb.configPath)).toBe(false)

    const validResult = await kb.setUserKeybindings(
      new Map([
        ['file.new-tab', 'CmdOrCtrl+Alt+N'],
        ['file.open-file', 'CmdOrCtrl+Alt+O']
      ])
    )
    expect(validResult).toBe(true)
    expect(saveSpy).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(kb.configPath)).toBe(true)
  })

  it('GitReadOnlyService spawns detached on POSIX and caps stderr buffer at GIT_MAX_STDERR_BYTES', async() => {
    const dir = makeTmp('inkiva-v017-git-')
    let observedOpts: { detached?: boolean; shell?: boolean } | undefined
    const spawnFn = vi.fn((_bin: string, _args: readonly string[], opts: { detached?: boolean; shell?: boolean }) => {
      observedOpts = opts
      const child = new EventEmitter() as EventEmitter & {
        pid: number
        stdout: EventEmitter
        stderr: EventEmitter
        kill: () => boolean
      }
      child.pid = 42424
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      queueMicrotask(() => {
        // Emit > GIT_MAX_STDERR_BYTES in multiple chunks to verify capping
        const chunk = Buffer.alloc(16 * 1024, 0x78)
        for (let i = 0; i < 10; i++) {
          child.stderr.emit('data', chunk)
        }
        child.emit('close', 128)
      })
      return child
    })

    const svc = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const res = await (svc as unknown as {
      _execGit: (cwd: string, args: readonly string[], timeoutMs: number) => Promise<{ stderr: string }>
    })._execGit(dir, ['rev-parse', '--show-toplevel'], 2000)

    expect(spawnFn).toHaveBeenCalledTimes(1)
    expect(observedOpts?.shell).toBe(false)
    expect(observedOpts?.detached).toBe(process.platform !== 'win32')
    expect(Buffer.byteLength(res.stderr, 'utf8')).toBeLessThanOrEqual(GIT_MAX_STDERR_BYTES)
  })
})
