import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type HandlerMap = Record<string, Array<(...args: unknown[]) => unknown>>
const handlersByWatcher: HandlerMap[] = []

function createFakeWatcher() {
  const handlers: HandlerMap = {}
  const watcher = {
    on(event: string, cb: (...args: unknown[]) => unknown) {
      handlers[event] ??= []
      handlers[event].push(cb)
      return watcher
    },
    close: vi.fn(),
    add: vi.fn(),
    unwatch: vi.fn()
  }
  handlersByWatcher.push(handlers)
  return watcher
}

vi.mock('chokidar', () => ({
  default: {
    watch: () => createFakeWatcher()
  }
}))

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

import Watcher from 'main_renderer/filesystem/watcher'

describe('watcher SHA-256 baseline deduplication (AC-M1-07)', () => {
  let tempDir: string
  let filePath: string
  let watcher: Watcher

  beforeEach(async() => {
    handlersByWatcher.length = 0
    tempDir = await mkdtemp(path.join(tmpdir(), 'inkiva-watcher-sha256-'))
    filePath = path.join(tempDir, 'note.md')
    await writeFile(filePath, '# Hello\n\nInitial content\n', 'utf8')
    const preferences = {
      getItem: vi.fn(() => false),
      getAll: vi.fn(() => ({
        endOfLine: 'lf',
        autoGuessEncoding: true,
        trimTrailingNewline: 2,
        autoNormalizeLineEndings: false
      })),
      getPreferredEol: vi.fn(() => 'lf')
    }
    watcher = new Watcher(preferences as never)
  })

  afterEach(async() => {
    watcher.close()
    await rm(tempDir, { recursive: true, force: true })
  })

  it('drops change events when raw file SHA-256 matches the baseline (mtime/identical rewrite)', async() => {
    const send = vi.fn()
    const win = { id: 1, webContents: { send } }
    watcher.watch(win as never, filePath, 'file')
    await watcher.refreshFileBaseline(filePath)

    // Rewrite identical bytes (e.g. cloud drive touch/rewrite)
    await writeFile(filePath, '# Hello\n\nInitial content\n', 'utf8')
    const handlers = handlersByWatcher[0]
    for (const cb of handlers.change ?? []) {
      await cb(filePath)
    }
    // Wait for batcher flush
    await new Promise((resolve) => setTimeout(resolve, 60))

    expect(send).not.toHaveBeenCalledWith('mt::update-file', expect.anything())
  })

  it('emits mt::update-file when raw file SHA-256 changes and updates baseline', async() => {
    const send = vi.fn()
    const win = { id: 1, webContents: { send } }
    watcher.watch(win as never, filePath, 'file')
    await watcher.refreshFileBaseline(filePath)

    await writeFile(filePath, '# Hello\n\nModified by AI agent\n', 'utf8')
    const handlers = handlersByWatcher[0]
    for (const cb of handlers.change ?? []) {
      await cb(filePath)
    }
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledWith(
        'mt::update-file',
        expect.objectContaining({
          type: 'change',
          change: expect.objectContaining({ pathname: filePath })
        })
      )
    }, { timeout: 1000 })

    // Subsequent identical rewrite must be dropped against the updated baseline
    send.mockClear()
    await writeFile(filePath, '# Hello\n\nModified by AI agent\n', 'utf8')
    for (const cb of handlers.change ?? []) {
      await cb(filePath)
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(send).not.toHaveBeenCalledWith('mt::update-file', expect.anything())
  })
})
