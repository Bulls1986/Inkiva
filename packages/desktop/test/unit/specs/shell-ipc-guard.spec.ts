import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const handleHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const onHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const openExternal = vi.fn(async() => undefined)
  const openPath = vi.fn(async() => '')
  const showItemInFolder = vi.fn()
  return { handleHandlers, onHandlers, openExternal, openPath, showItemInFolder }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.handleHandlers.set(channel, handler)
    },
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.onHandlers.set(channel, handler)
    }
  },
  shell: {
    openExternal: mocks.openExternal,
    openPath: mocks.openPath,
    showItemInFolder: mocks.showItemInFolder
  },
  clipboard: {
    writeText: vi.fn(async() => undefined),
    readText: vi.fn(async() => '')
  }
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

import { registerShellHandlers } from 'main_renderer/ipc/shell'

registerShellHandlers()

describe('shell IPC protocol and executable guards (D-1 / A-4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enforces http/https/mailto allowlist on both handle and on mt::shell::open-external', async() => {
    const handleFn = mocks.handleHandlers.get('mt::shell::open-external')
    const onFn = mocks.onHandlers.get('mt::shell::open-external')
    expect(handleFn).toBeTypeOf('function')
    expect(onFn).toBeTypeOf('function')

    for (const blocked of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '',
      '   ',
      'not-a-url',
      null,
      123
    ]) {
      await expect(handleFn?.({}, blocked)).resolves.toBe(false)
      onFn?.({}, blocked)
    }
    expect(mocks.openExternal).not.toHaveBeenCalled()

    for (const allowed of ['https://example.com', 'http://localhost:3000', 'mailto:hi@inkiva.net']) {
      await expect(handleFn?.({}, allowed)).resolves.toBe(true)
      onFn?.({}, allowed)
    }
    expect(mocks.openExternal).toHaveBeenCalledTimes(6)
  })

  it('blocks dangerous executable targets and invalid inputs in mt::shell::open-path', async() => {
    const openPathFn = mocks.handleHandlers.get('mt::shell::open-path')
    expect(openPathFn).toBeTypeOf('function')

    for (const blocked of [
      '/tmp/evil.sh',
      'C:\\Users\\a\\run.exe',
      '/tmp/run.command',
      '/Applications/Evil.app',
      '/tmp/payload.exe.',
      '',
      '   ',
      null
    ]) {
      const result = await openPathFn?.({}, blocked)
      expect(typeof result).toBe('string')
      expect((result as string).length).toBeGreaterThan(0)
    }
    expect(mocks.openPath).not.toHaveBeenCalled()

    await expect(openPathFn?.({}, '/tmp/notes.md')).resolves.toBe('')
    expect(mocks.openPath).toHaveBeenCalledWith('/tmp/notes.md')
  })
})
