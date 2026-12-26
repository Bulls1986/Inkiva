import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.hoisted(() => {
  const w = globalThis as unknown as { window?: Record<string, unknown> }
  w.window ??= {}
  Object.assign(w.window, {
    path: {
      sep: '/',
      basename: (value: string) => value.replaceAll('\\', '/').split('/').at(-1) ?? '',
      dirname: (value: string) => {
        const normalized = value.replaceAll('\\', '/')
        return normalized.slice(0, Math.max(0, normalized.lastIndexOf('/'))) || '/'
      },
      join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
      relative: (from: string, to: string) =>
        to.startsWith(from.endsWith('/') ? from : from + '/')
          ? to.slice((from.endsWith('/') ? from : from + '/').length)
          : '../outside',
      isAbsolute: (value: string) => value.startsWith('/')
    },
    fileUtils: {
      isSamePathSync: (left: string, right: string) => left === right,
      isChildOfDirectory: (root: string, candidate: string) =>
        candidate.startsWith(root.endsWith('/') ? root : root + '/')
    },
    electron: {
      process: { platform: 'linux', env: {} },
      paths: {},
      ipcRenderer: { send: () => {}, on: () => {} }
    }
  })
})

vi.mock('element-plus', () => ({
  ElMessageBox: { confirm: vi.fn().mockResolvedValue('confirm') }
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))
vi.mock('@/store/bufferedState', () => ({
  commitSessionManifest: vi.fn(async() => ({ version: 2, windowId: 'win-1', revision: 1 })),
  scheduleSessionManifestCommit: vi.fn(),
  cancelPendingManifestCommit: vi.fn(),
  scheduleDraftSave: vi.fn(),
  saveDraftForTab: vi.fn(async() => ({ status: 'committed', generation: 0, revision: 0 })),
  cancelDraftForTab: vi.fn(),
  discardDraftForTab: vi.fn(async() => 1),
  reopenDraftForTab: vi.fn(async() => 1),
  invalidateSavedDraftForTab: vi.fn(async() => true),
  seedRestoredDraftMetadata: vi.fn(),
  drainSessionV2: vi.fn(async() => true),
  createSessionManifestPayload: vi.fn(() => null)
}))

import { ElMessageBox } from 'element-plus'
import { useEditorStore } from '@/store/editor'
import { useRecentDocumentsStore } from '@/store/recentDocuments'
import { usePreferencesStore } from '@/store/preferences'
import notice from '@/services/notification'

describe('file identity continuity', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(ElMessageBox.confirm).mockResolvedValue('confirm' as never)
    Object.assign(window, {
      DIRNAME: '',
      path: {
        basename: (value: string) => value.replaceAll('\\', '/').split('/').at(-1) ?? '',
        dirname: (value: string) => {
          const normalized = value.replaceAll('\\', '/')
          return normalized.slice(0, Math.max(0, normalized.lastIndexOf('/'))) || '/'
        },
        join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
        relative: (from: string, to: string) =>
          to.startsWith(from.endsWith('/') ? from : from + '/')
            ? to.slice((from.endsWith('/') ? from : from + '/').length)
            : '../outside',
        isAbsolute: (value: string) => value.startsWith('/')
      },
      fileUtils: {
        isSamePathSync: (left: string, right: string) => left === right,
        isChildOfDirectory: (root: string, candidate: string) =>
          candidate.startsWith(root.endsWith('/') ? root : root + '/')
      },
      electron: {
        process: { platform: 'linux', env: {} },
        paths: {},
        ipcRenderer: { send: vi.fn(), on: vi.fn() }
      }
    })
  })

  it('moves descendant tabs in place while preserving dirty draft and reading state', () => {
    const store = useEditorStore()
    const history = { stack: [{ id: 1, markdown: 'dirty' }], lastEditIndex: 0 }
    const tab = {
      id: 'tab-1',
      filename: 'draft.md',
      pathname: '/workspace/notes/draft.md',
      markdown: 'dirty draft',
      isSaved: false,
      scrollTop: 240,
      cursor: { line: 8 },
      history
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.currentFile = store.tabs[0] ?? null
    store.tabIdToIndex = { 'tab-1': 0 }

    const sameTab = store.currentFile
    const sameHistory = store.currentFile?.history
    ;(store.RENAME_IF_NEEDED as unknown as (input: {
      src: string
      dest: string
      pathKind: 'file' | 'directory'
    }) => void)({
      src: '/workspace/notes',
      dest: '/workspace/archive/notes',
      pathKind: 'directory'
    })

    expect(store.currentFile).toBe(sameTab)
    expect(store.currentFile).toMatchObject({
      id: 'tab-1',
      pathname: '/workspace/archive/notes/draft.md',
      filename: 'draft.md',
      markdown: 'dirty draft',
      isSaved: false,
      scrollTop: 240,
      cursor: { line: 8 }
    })
    expect(store.currentFile?.history).toBe(sameHistory)
    expect(window.DIRNAME).toBe('/workspace/archive/notes')
  })

  it('treats set-pathname identity moves as path changes, not save acknowledgements', async() => {
    const store = useEditorStore()
    const recentStore = useRecentDocumentsStore()
    const tab = {
      id: 'tab-1',
      filename: 'draft.md',
      pathname: '/workspace/notes/draft.md',
      markdown: 'dirty draft',
      isSaved: false,
      history: { stack: [], lastEditIndex: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.currentFile = store.tabs[0] ?? null
    store.tabIdToIndex = { 'tab-1': 0 }
    recentStore.items = [{
      pathname: '/workspace/notes/draft.md',
      kind: 'file',
      pinned: true,
      lastOpenedAt: 42
    }]
    const moveHistoryPath = vi.fn().mockResolvedValue(1)
    const prepareRenameRepair = vi.fn().mockResolvedValue({
      fromPath: '/workspace/notes/draft.md',
      toPath: '/workspace/archive/draft.md',
      changes: [],
      affectedFiles: [],
      linkCount: 0
    })
    Object.assign(window, {
      documentIntelligence: { moveHistoryPath, prepareRenameRepair }
    })
    const on = window.electron.ipcRenderer.on as unknown as ReturnType<typeof vi.fn>
    on.mockReset()

    store.LISTEN_FOR_SET_PATHNAME()
    const call = on.mock.calls.find((entry) => entry[0] === 'mt::set-pathname')
    expect(call).toBeTruthy()
    const handler = call?.[1] as (_event: unknown, fileInfo: unknown) => void
    const sameTab = store.currentFile

    handler(null, {
      id: 'tab-1',
      pathname: '/workspace/archive/draft.md',
      filename: 'draft.md',
      identityMove: {
        fromPath: '/workspace/notes/draft.md',
        pathKind: 'file'
      }
    })
    await Promise.resolve()

    expect(store.currentFile).toBe(sameTab)
    expect(store.currentFile).toMatchObject({
      pathname: '/workspace/archive/draft.md',
      markdown: 'dirty draft',
      isSaved: false
    })
    expect(recentStore.items).toEqual([
      {
        pathname: '/workspace/archive/draft.md',
        kind: 'file',
        pinned: true,
        lastOpenedAt: 42
      }
    ])
    expect(moveHistoryPath).toHaveBeenCalledWith({
      fromPath: '/workspace/notes/draft.md',
      toPath: '/workspace/archive/draft.md',
      pathKind: 'file'
    })
  })

  it('does not rewrite a moved document when user explicitly keeps references unchanged', async() => {
    const store = useEditorStore()
    const before = '[Outside](./outside.md)'
    const after = '[Outside](../notes/outside.md)'
    const src = '/workspace/notes/moved.md'
    const dest = '/workspace/archive/moved.md'
    const tab = {
      id: 'tab-reviewed',
      pathname: dest,
      filename: 'moved.md',
      markdown: before,
      isSaved: false,
      history: { stack: [], lastEditIndex: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.currentFile = store.tabs[0] ?? null
    store.tabIdToIndex = { 'tab-reviewed': 0 }
    const prepareRenameRepair = vi.fn().mockResolvedValue({
      fromPath: src,
      toPath: dest,
      linkCount: 1,
      affectedFiles: [src],
      changes: [{
        sourcePath: src,
        sourcePathAfter: dest,
        before,
        after,
        edits: [{ start: 11, end: 23, replacement: '../notes/outside.md' }]
      }]
    })
    Object.assign(window, {
      documentIntelligence: {
        getBacklinks: vi.fn().mockResolvedValue([]),
        prepareRenameRepair
      }
    })
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
    const count = await store.REPAIR_MOVED_REFERENCES({ src, dest })
    expect(count).toBe(0)
    expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
    expect(store.currentFile?.markdown).toBe(before)
    expect(store.currentFile?.pathname).toBe(dest)
    expect(prepareRenameRepair).toHaveBeenCalledWith({
      fromPath: src,
      toPath: dest,
      pathKind: 'file',
      includeResources: true,
      documents: [{ pathname: src, markdown: before }]
    })
  })
  it('recalculates the moved document own relative references as a dirty revision', async() => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = false
    const before = '[Guide](./guide.md)\n![Diagram](./images/diagram.png)'
    const after = '[Guide](../notes/guide.md)\n![Diagram](../notes/images/diagram.png)'
    const tab = {
      id: 'tab-1',
      filename: 'draft.md',
      pathname: '/workspace/notes/draft.md',
      markdown: before,
      isSaved: true,
      history: { stack: [], lastEditIndex: -1 },
      lastSavedHistoryId: -1,
      scrollTop: 180,
      cursor: { line: 2 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.currentFile = store.tabs[0] ?? null
    store.tabIdToIndex = { 'tab-1': 0 }

    const prepareRenameRepair = vi.fn().mockResolvedValue({
      fromPath: '/workspace/notes/draft.md',
      toPath: '/workspace/archive/draft.md',
      changes: [{
        sourcePath: '/workspace/notes/draft.md',
        sourcePathAfter: '/workspace/archive/draft.md',
        before,
        after,
        edits: [
          { start: 8, end: 18, replacement: '../notes/guide.md' },
          { start: 30, end: 50, replacement: '../notes/images/diagram.png' }
        ]
      }],
      affectedFiles: ['/workspace/notes/draft.md'],
      linkCount: 2
    })
    const getBacklinks = vi.fn().mockResolvedValue([{
      sourcePath: '/workspace/index.md',
      label: 'Draft',
      destination: './notes/draft.md',
      fragment: '',
      line: 3,
      start: 10,
      end: 35
    }])
    Object.assign(window, {
      documentIntelligence: {
        moveHistoryPath: vi.fn().mockResolvedValue(1),
        prepareRenameRepair,
        getBacklinks
      }
    })
    const on = window.electron.ipcRenderer.on as unknown as ReturnType<typeof vi.fn>
    on.mockReset()
    store.LISTEN_FOR_SET_PATHNAME()
    const call = on.mock.calls.find((entry) => entry[0] === 'mt::set-pathname')
    const handler = call?.[1] as (_event: unknown, fileInfo: unknown) => void

    handler(null, {
      id: 'tab-1',
      pathname: '/workspace/archive/draft.md',
      filename: 'draft.md',
      identityMove: {
        fromPath: '/workspace/notes/draft.md',
        pathKind: 'file'
      }
    })

    await vi.waitFor(() => {
      expect(store.currentFile?.markdown).toBe(after)
    })
    expect(store.currentFile).toMatchObject({
      pathname: '/workspace/archive/draft.md',
      isSaved: false,
      scrollTop: 180,
      cursor: { line: 2 }
    })
    expect(prepareRenameRepair).toHaveBeenCalledWith({
      fromPath: '/workspace/notes/draft.md',
      toPath: '/workspace/archive/draft.md',
      pathKind: 'file',
      includeResources: true,
      documents: [{ pathname: '/workspace/notes/draft.md', markdown: before }]
    })
    expect(notice.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Review inbound links',
        type: 'warning'
      })
    )
  })

  it('clears stale file_changed unlink notifications when RENAME_IF_NEEDED moves a tab (P0-2)', () => {
    const store = useEditorStore()
    const tab = {
      id: 'tab-unlink',
      filename: 'draft.md',
      pathname: '/workspace/notes/draft.md',
      markdown: 'content',
      isSaved: false,
      notifications: [
        { msg: 'removed', exclusiveType: 'file_changed', style: 'warn' },
        { msg: 'keep me', exclusiveType: 'other', style: 'info' }
      ],
      history: { stack: [], lastEditIndex: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.currentFile = store.tabs[0] ?? null

    store.RENAME_IF_NEEDED({
      src: '/workspace/notes/draft.md',
      dest: '/workspace/notes/renamed.md',
      pathKind: 'file'
    })

    expect(store.tabs[0]?.pathname).toBe('/workspace/notes/renamed.md')
    expect(store.tabs[0]?.notifications).toEqual([
      { msg: 'keep me', exclusiveType: 'other', style: 'info' }
    ])
  })

  it('marks descendant tabs unsaved on directory unlink and matches case-insensitively via isSamePathSync (P1-5)', () => {
    const store = useEditorStore()
    window.fileUtils.isSamePathSync = (left: string, right: string) =>
      left.toLowerCase() === right.toLowerCase()
    const childTab = {
      id: 'tab-child',
      filename: 'a.md',
      pathname: '/workspace/folder/a.md',
      isSaved: true
    }
    const siblingTab = {
      id: 'tab-sibling',
      filename: 'b.md',
      pathname: '/workspace/other/b.md',
      isSaved: true
    }
    const caseTab = {
      id: 'tab-case',
      filename: 'Case.md',
      pathname: '/workspace/Case.md',
      isSaved: true
    }
    store.tabs = [childTab, siblingTab, caseTab] as unknown as typeof store.tabs

    store.SET_SAVE_STATUS_WHEN_REMOVE({
      pathname: '/workspace/folder',
      isDirectory: true
    } as { pathname: string; isDirectory?: boolean })
    expect(store.tabs[0]?.isSaved).toBe(false)
    expect(store.tabs[1]?.isSaved).toBe(true)

    store.SET_SAVE_STATUS_WHEN_REMOVE({ pathname: '/workspace/case.md' })
    expect(store.tabs[2]?.isSaved).toBe(false)
  })
})
