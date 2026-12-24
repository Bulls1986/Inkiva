import { describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  dialog: { showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] })) },
  ipcMain: {
    handle: (name: string, callback: (...args: unknown[]) => unknown) => {
      handlers.set(name, callback)
    }
  }
}))

import { registerFsHandlers } from '../../../src/main/ipc/fs'

describe('R5-4-1 IPC fs channel removal and path validation guards', () => {
  registerFsHandlers()

  const invoke = async(name: string, ...args: unknown[]): Promise<unknown> => {
    const handler = handlers.get(name)
    if (!handler) throw new Error(`Missing IPC handler ${name}`)
    return handler(undefined, ...args)
  }

  it('removes mt::fs::empty-dir handler completely', () => {
    expect(handlers.has('mt::fs::empty-dir')).toBe(false)
  })

  it('rejects empty, null-byte, root, and relative paths on mutating fs IPC channels', async() => {
    const invalidPaths: unknown[] = [
      '',
      '   ',
      null,
      123,
      '/tmp/evil\0.md',
      '/',
      '///',
      'C:\\',
      'C:/',
      '../escape.md',
      'relative/file.md'
    ]

    for (const badPath of invalidPaths) {
      await expect(invoke('mt::fs::output-file', badPath, 'x')).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::write-file', badPath, 'x')).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::write-file-new', badPath, 'x')).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::unlink', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::ensure-dir', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::move', badPath, '/tmp/dest.md')).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::move', '/tmp/src.md', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::copy', badPath, '/tmp/dest.md')).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::copy-new', '/tmp/src.md', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::is-file', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::is-directory', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::stat', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::read-file', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::path-exists', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::readdir', badPath)).rejects.toThrow(/path/i)
      await expect(invoke('mt::fs::is-executable', badPath)).rejects.toThrow(/path/i)
    }
  })
})
