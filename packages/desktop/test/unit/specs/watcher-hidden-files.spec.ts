import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const watchMock = vi.fn()
const createdWatchers: Array<Record<string, ReturnType<typeof vi.fn>>> = []

function fakeWatcher(): Record<string, ReturnType<typeof vi.fn>> {
  const watcher: Record<string, ReturnType<typeof vi.fn>> = {}
  watcher.on = vi.fn(() => watcher)
  watcher.close = vi.fn()
  watcher.add = vi.fn()
  watcher.unwatch = vi.fn()
  return watcher
}

vi.mock('chokidar', () => ({
  default: {
    watch: (...args: unknown[]) => {
      watchMock(...args)
      const watcher = fakeWatcher()
      createdWatchers.push(watcher)
      return watcher
    }
  }
}))

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

import Watcher from 'main_renderer/filesystem/watcher'
import schema from 'main_renderer/preferences/schema.json'

describe('BL-024 watcher hidden files & .git hard-ignore base', () => {
  let treeShowHiddenFiles = false
  let watcher: Watcher

  beforeEach(() => {
    treeShowHiddenFiles = false
    watchMock.mockClear()
    createdWatchers.length = 0
    const preferences = {
      getItem: vi.fn((key: string) => {
        if (key === 'treeShowHiddenFiles') return treeShowHiddenFiles
        if (key === 'treePathExcludePatterns') return []
        return false
      })
    }
    watcher = new Watcher(preferences as never)
  })

  afterEach(() => {
    watcher.close()
  })

  it('defines treeShowHiddenFiles in schema.json defaulting to false and keeps searchIncludeHidden independent', () => {
    const typedSchema = schema as Record<string, { type?: string; default?: unknown }>
    expect(typedSchema.treeShowHiddenFiles).toBeDefined()
    expect(typedSchema.treeShowHiddenFiles.type).toBe('boolean')
    expect(typedSchema.treeShowHiddenFiles.default).toBe(false)
    expect(typedSchema.searchIncludeHidden.default).toBe(false)
  })

  it('permanently hard-ignores .git regardless of treeShowHiddenFiles', () => {
    const win = { id: 1, webContents: { send: vi.fn() } }
    treeShowHiddenFiles = true
    watcher.watch(win as never, '/repo', 'dir')

    const options = watchMock.mock.calls[0]?.[1] as {
      ignored: (pathname: string, fileInfo?: { isDirectory: () => boolean }) => boolean
    }
    expect(options.ignored(path.join('/repo', '.git'))).toBe(true)
    expect(options.ignored(path.join('/repo', '.git', 'objects', 'aa'), { isDirectory: () => true })).toBe(true)
    expect(options.ignored(path.join('/repo', '.github', 'ISSUE_TEMPLATE.md'), { isDirectory: () => false })).toBe(false)
  })

  it('filters dot-files and dot-directories relative to watch root when treeShowHiddenFiles is false', () => {
    const win = { id: 1, webContents: { send: vi.fn() } }
    const hiddenRoot = path.join('/workspace', '.worktrees', 'my-repo')
    treeShowHiddenFiles = false
    watcher.watch(win as never, hiddenRoot, 'dir')

    const options = watchMock.mock.calls[0]?.[1] as {
      ignored: (pathname: string, fileInfo?: { isDirectory: () => boolean }) => boolean
    }

    // Root itself inside a dot-directory must NOT be ignored
    expect(options.ignored(hiddenRoot, { isDirectory: () => true })).toBe(false)
    expect(options.ignored(path.join(hiddenRoot, 'README.md'), { isDirectory: () => false })).toBe(false)

    // Dot-directories & dot-files inside root MUST be ignored when treeShowHiddenFiles is false
    expect(options.ignored(path.join(hiddenRoot, '.github'), { isDirectory: () => true })).toBe(true)
    expect(options.ignored(path.join(hiddenRoot, '.claude', 'guide.md'), { isDirectory: () => false })).toBe(true)
    expect(options.ignored(path.join(hiddenRoot, '.hidden.md'), { isDirectory: () => false })).toBe(true)
  })

  it('cleanly unwatches and re-watches active directory watchers when rewatchDirectories is called', () => {
    const win = { id: 1, webContents: { send: vi.fn() } }
    watcher.watch(win as never, '/repo', 'dir')
    watcher.watch(win as never, '/repo/README.md', 'file')

    expect(createdWatchers).toHaveLength(2)

    treeShowHiddenFiles = true
    const rewatched = (watcher as unknown as { rewatchDirectories: () => number }).rewatchDirectories()

    expect(rewatched).toBe(1)
    // Only the dir watcher was closed and re-created; file watcher stays untouched
    expect(createdWatchers[0].close).toHaveBeenCalledTimes(1)
    expect(createdWatchers[1].close).not.toHaveBeenCalled()
    expect(createdWatchers).toHaveLength(3)
  })
})
