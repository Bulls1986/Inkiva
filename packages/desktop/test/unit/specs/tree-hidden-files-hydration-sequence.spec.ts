import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import path from 'node:path'

const ipcHandlers = new Map<string, (_e: unknown, payload: unknown) => void>()

vi.stubGlobal('window', {
  electron: {
    ipcRenderer: {
      on: vi.fn((channel: string, handler: (_e: unknown, payload: unknown) => void) => {
        ipcHandlers.set(channel, handler)
      }),
      send: vi.fn(),
      invoke: vi.fn()
    },
    process: {
      env: { NODE_ENV: 'test' }
    }
  },
  path: {
    normalize: (p: string) => path.normalize(p),
    basename: (p: string) => path.basename(p),
    dirname: (p: string) => path.dirname(p),
    isAbsolute: (p: string) => path.isAbsolute(p),
    relative: (from: string, to: string) => path.relative(from, to)
  }
})

vi.mock('@/i18n', () => ({
  t: (key: string) => key,
  setLanguage: vi.fn()
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    UPDATE_CURRENT_FILE: vi.fn(),
    SET_SAVE_STATUS_WHEN_REMOVE: vi.fn()
  })
}))

vi.mock('@/store/layout', () => ({
  useLayoutStore: () => ({
    rightColumn: 'toc',
    SET_LAYOUT: vi.fn(),
    DISPATCH_LAYOUT_MENU_ITEMS: vi.fn()
  })
}))

vi.mock('@/store/recentDocuments', () => ({
  useRecentDocumentsStore: () => ({
    RECORD_FOLDER: vi.fn()
  })
}))

vi.mock('@/store/bufferedState', () => ({
  debouncedSendBufferedState: vi.fn()
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn() }
}))

vi.mock('@/services/assetsRenameDialog', () => ({
  runAssetsGuardedRename: vi.fn()
}))

vi.mock('@/util/fileSystem', () => ({
  create: vi.fn(),
  paste: vi.fn(),
  rename: vi.fn()
}))

vi.mock('@/store/help', () => ({
  getFileStateFromData: vi.fn()
}))

import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'

describe('BL-024 cold start stepped hydration sequence (userData -> full prefs)', () => {
  beforeEach(() => {
    ipcHandlers.clear()
    setActivePinia(createPinia())
  })

  function emitTreeEvent(repoRoot: string, type: string, relPath: string, isDirectory: boolean) {
    const updateHandler = ipcHandlers.get('mt::update-object-tree')
    if (!updateHandler) throw new Error('mt::update-object-tree handler not registered')
    const pathname = path.join(repoRoot, relPath)
    const name = path.basename(pathname)
    updateHandler(null, {
      type,
      change: isDirectory
        ? { pathname, name, isDirectory: true, isFile: false, isMarkdown: false }
        : { pathname, name, isDirectory: false, isFile: true, isMarkdown: true }
    })
  }

  it('preserves hidden items when userData arrives on mt::user-preference before full prefs (treeShowHiddenFiles=true)', async() => {
    const preferencesStore = usePreferencesStore()
    const projectStore = useProjectStore()

    preferencesStore.ASK_FOR_USER_PREFERENCE()
    projectStore.LISTEN_FOR_UPDATE_PROJECT()

    const repoRoot = path.resolve('/repo-stepped-true')
    projectStore.OPEN_PROJECT(repoRoot, { scheduleBufferUpdate: false })

    // Watcher starts scanning with persisted treeShowHiddenFiles=true
    emitTreeEvent(repoRoot, 'addDir', '.claude', true)
    emitTreeEvent(repoRoot, 'addDir', '.github', true)
    emitTreeEvent(repoRoot, 'add', '.hidden-note.md', false)
    emitTreeEvent(repoRoot, 'add', 'README.md', false)

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.files.map((f) => f.name)).toContain('README.md')
    })

    const prefHandler = ipcHandlers.get('mt::user-preference')
    if (!prefHandler) throw new Error('mt::user-preference handler not registered')

    // Step 1 (earlier tick): userData payload arrives without treeShowHiddenFiles
    prefHandler(null, {
      imageFolderPath: '/tmp/images',
      screenshotFolderPath: '/tmp/screenshots',
      webImages: {},
      cloudImages: {},
      currentUploader: 'none',
      picgoAppPath: ''
    })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(preferencesStore.preferencesHydrated).toBe(false)
    expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual(['.claude', '.github'])
    expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['.hidden-note.md', 'README.md'])

    // Step 2 (later tick): full preferences arrive with treeShowHiddenFiles=true
    prefHandler(null, {
      autoSave: false,
      treeShowHiddenFiles: true
    })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(preferencesStore.preferencesHydrated).toBe(true)
    expect(preferencesStore.treeShowHiddenFiles).toBe(true)
    expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual(['.claude', '.github'])
    expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['.hidden-note.md', 'README.md'])
  })

  it('prunes hidden items once full prefs arrive with treeShowHiddenFiles=false after userData', async() => {
    const preferencesStore = usePreferencesStore()
    const projectStore = useProjectStore()

    preferencesStore.ASK_FOR_USER_PREFERENCE()
    projectStore.LISTEN_FOR_UPDATE_PROJECT()

    const repoRoot = path.resolve('/repo-stepped-false')
    projectStore.OPEN_PROJECT(repoRoot, { scheduleBufferUpdate: false })

    emitTreeEvent(repoRoot, 'addDir', '.claude', true)
    emitTreeEvent(repoRoot, 'add', '.hidden-note.md', false)
    emitTreeEvent(repoRoot, 'add', 'README.md', false)

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.files.map((f) => f.name)).toContain('README.md')
    })

    const prefHandler = ipcHandlers.get('mt::user-preference')
    if (!prefHandler) throw new Error('mt::user-preference handler not registered')

    // Step 1: userData payload arrives without treeShowHiddenFiles
    prefHandler(null, {
      imageFolderPath: '/tmp/images',
      screenshotFolderPath: '/tmp/screenshots'
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(preferencesStore.preferencesHydrated).toBe(false)

    // Step 2: full preferences arrive with treeShowHiddenFiles=false
    prefHandler(null, {
      autoSave: false,
      treeShowHiddenFiles: false
    })
    await vi.waitFor(() => {
      expect(preferencesStore.preferencesHydrated).toBe(true)
      expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual([])
      expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['README.md'])
    })
  })
})
