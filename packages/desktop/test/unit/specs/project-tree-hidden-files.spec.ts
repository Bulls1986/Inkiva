import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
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

const mockPrefs = reactive({
  treeShowHiddenFiles: false,
  preferencesHydrated: true,
  fileSortBy: 'title',
  fileSortOrder: 'asc'
})

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () => mockPrefs
}))

vi.mock('@/i18n', () => ({
  t: (key: string) => key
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

import { pruneHiddenNodes } from '@/store/treeCtrl'
import { useProjectStore } from '@/store/project'

describe('BL-024 project tree hidden files OFF-direction removal', () => {
  beforeEach(() => {
    ipcHandlers.clear()
    mockPrefs.treeShowHiddenFiles = false
    mockPrefs.preferencesHydrated = true
    setActivePinia(createPinia())
  })

  it('prunes dot-files and dot-folders recursively while preserving normal nodes and dot-named project roots', () => {
    const rootPathname = '/workspace/.dotroot'
    const tree = {
      pathname: rootPathname,
      name: '.dotroot',
      isDirectory: true as const,
      isFile: false as const,
      isMarkdown: false as const,
      folders: [
        {
          pathname: `${rootPathname}/.claude`,
          name: '.claude',
          isCollapsed: false,
          isDirectory: true as const,
          isFile: false as const,
          isMarkdown: false as const,
          folders: [],
          files: [
            {
              pathname: `${rootPathname}/.claude/guide.md`,
              name: 'guide.md',
              isDirectory: false as const,
              isFile: true as const,
              isMarkdown: true
            }
          ]
        },
        {
          pathname: `${rootPathname}/docs`,
          name: 'docs',
          isCollapsed: false,
          isDirectory: true as const,
          isFile: false as const,
          isMarkdown: false as const,
          folders: [
            {
              pathname: `${rootPathname}/docs/.private`,
              name: '.private',
              isCollapsed: true,
              isDirectory: true as const,
              isFile: false as const,
              isMarkdown: false as const,
              folders: [],
              files: []
            }
          ],
          files: [
            {
              pathname: `${rootPathname}/docs/.secret.md`,
              name: '.secret.md',
              isDirectory: false as const,
              isFile: true as const,
              isMarkdown: true
            },
            {
              pathname: `${rootPathname}/docs/guide.md`,
              name: 'guide.md',
              isDirectory: false as const,
              isFile: true as const,
              isMarkdown: true
            }
          ]
        }
      ],
      files: [
        {
          pathname: `${rootPathname}/.hidden-note.md`,
          name: '.hidden-note.md',
          isDirectory: false as const,
          isFile: true as const,
          isMarkdown: true
        },
        {
          pathname: `${rootPathname}/README.md`,
          name: 'README.md',
          isDirectory: false as const,
          isFile: true as const,
          isMarkdown: true
        }
      ]
    }

    pruneHiddenNodes(tree)

    expect(tree.files.map((f) => f.name)).toEqual(['README.md'])
    expect(tree.folders.map((f) => f.name)).toEqual(['docs'])
    expect(tree.folders[0].isCollapsed).toBe(false)
    expect(tree.folders[0].folders).toEqual([])
    expect(tree.folders[0].files.map((f) => f.name)).toEqual(['guide.md'])
  })

  it('removes hidden nodes when treeShowHiddenFiles switches to false, blocks late add resurrection, and restores cleanly on toggle back ON', async() => {
    mockPrefs.treeShowHiddenFiles = true
    const projectStore = useProjectStore()

    const repoRoot = path.resolve('/repo')
    projectStore.LISTEN_FOR_UPDATE_PROJECT()
    projectStore.OPEN_PROJECT(repoRoot, { scheduleBufferUpdate: false })

    const updateHandler = ipcHandlers.get('mt::update-object-tree')
    expect(updateHandler).toBeDefined()

    const emitTreeEvent = (type: string, pathname: string, isDirectory: boolean) => {
      const name = path.basename(pathname)
      updateHandler!(null, {
        type,
        change: isDirectory
          ? { pathname, name, isDirectory: true, isFile: false, isMarkdown: false }
          : { pathname, name, isDirectory: false, isFile: true, isMarkdown: true }
      })
    }

    emitTreeEvent('addDir', path.join(repoRoot, '.claude'), true)
    emitTreeEvent('add', path.join(repoRoot, '.claude', 'notes.md'), false)
    emitTreeEvent('addDir', path.join(repoRoot, '.github'), true)
    emitTreeEvent('add', path.join(repoRoot, '.hidden-note.md'), false)
    emitTreeEvent('add', path.join(repoRoot, 'README.md'), false)

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual(['.claude', '.github'])
      expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['.hidden-note.md', 'README.md'])
    })

    // Toggle OFF
    mockPrefs.treeShowHiddenFiles = false
    await vi.waitFor(() => {
      expect(projectStore.projectTree?.folders).toEqual([])
      expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['README.md'])
    }, { timeout: 500 })

    // Late add / addDir events while OFF must NOT resurrect hidden nodes
    emitTreeEvent('addDir', path.join(repoRoot, '.claude'), true)
    emitTreeEvent('add', path.join(repoRoot, '.hidden-note.md'), false)
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(projectStore.projectTree?.folders).toEqual([])
    expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['README.md'])

    // Toggle back ON: re-emitted events restore hidden nodes without duplicates
    mockPrefs.treeShowHiddenFiles = true
    emitTreeEvent('addDir', path.join(repoRoot, '.claude'), true)
    emitTreeEvent('addDir', path.join(repoRoot, '.github'), true)
    emitTreeEvent('add', path.join(repoRoot, '.hidden-note.md'), false)
    await vi.waitFor(() => {
      expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual(['.claude', '.github'])
      expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['.hidden-note.md', 'README.md'])
    })
  })

  it('cold start with persisted pref=true keeps hidden items that arrive before mt::user-preference hydrates', async() => {
    // Before hydration, renderer store still holds default false
    mockPrefs.treeShowHiddenFiles = false
    mockPrefs.preferencesHydrated = false
    const projectStore = useProjectStore()

    const repoRoot = path.resolve('/repo-cold-true')
    projectStore.LISTEN_FOR_UPDATE_PROJECT()
    projectStore.OPEN_PROJECT(repoRoot, { scheduleBufferUpdate: false })

    const updateHandler = ipcHandlers.get('mt::update-object-tree')
    expect(updateHandler).toBeDefined()

    const emitTreeEvent = (type: string, pathname: string, isDirectory: boolean) => {
      const name = path.basename(pathname)
      updateHandler!(null, {
        type,
        change: isDirectory
          ? { pathname, name, isDirectory: true, isFile: false, isMarkdown: false }
          : { pathname, name, isDirectory: false, isFile: true, isMarkdown: true }
      })
    }

    // Main process watcher already read persisted treeShowHiddenFiles=true and emits hidden nodes
    emitTreeEvent('addDir', path.join(repoRoot, '.claude'), true)
    emitTreeEvent('addDir', path.join(repoRoot, '.github'), true)
    emitTreeEvent('add', path.join(repoRoot, '.hidden-note.md'), false)
    emitTreeEvent('add', path.join(repoRoot, 'README.md'), false)

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.files.map((f) => f.name)).toContain('README.md')
    })

    // Asynchronous mt::user-preference hydration completes with treeShowHiddenFiles=true
    mockPrefs.treeShowHiddenFiles = true
    mockPrefs.preferencesHydrated = true
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(projectStore.projectTree?.folders.map((f) => f.name)).toEqual(['.claude', '.github'])
    expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['.hidden-note.md', 'README.md'])
  })

  it('cold start with persisted pref=false reconciles and blocks hidden items once hydration completes', async() => {
    mockPrefs.treeShowHiddenFiles = false
    mockPrefs.preferencesHydrated = false
    const projectStore = useProjectStore()

    const repoRoot = path.resolve('/repo-cold-false')
    projectStore.LISTEN_FOR_UPDATE_PROJECT()
    projectStore.OPEN_PROJECT(repoRoot, { scheduleBufferUpdate: false })

    const updateHandler = ipcHandlers.get('mt::update-object-tree')
    expect(updateHandler).toBeDefined()

    const emitTreeEvent = (type: string, pathname: string, isDirectory: boolean) => {
      const name = path.basename(pathname)
      updateHandler!(null, {
        type,
        change: isDirectory
          ? { pathname, name, isDirectory: true, isFile: false, isMarkdown: false }
          : { pathname, name, isDirectory: false, isFile: true, isMarkdown: true }
      })
    }

    emitTreeEvent('addDir', path.join(repoRoot, '.claude'), true)
    emitTreeEvent('add', path.join(repoRoot, '.hidden-note.md'), false)
    emitTreeEvent('add', path.join(repoRoot, 'README.md'), false)

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.files.map((f) => f.name)).toContain('README.md')
    })

    // Hydration completes with treeShowHiddenFiles=false -> must prune any pre-hydration hidden nodes
    mockPrefs.treeShowHiddenFiles = false
    mockPrefs.preferencesHydrated = true

    await vi.waitFor(() => {
      expect(projectStore.projectTree?.folders).toEqual([])
      expect(projectStore.projectTree?.files.map((f) => f.name)).toEqual(['README.md'])
    })

    // Subsequent hidden events after hydration are also blocked
    emitTreeEvent('addDir', path.join(repoRoot, '.github'), true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(projectStore.projectTree?.folders).toEqual([])
  })
})
