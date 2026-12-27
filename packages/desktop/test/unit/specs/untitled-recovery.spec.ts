import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const sendBufferedState = vi.fn(() => Promise.resolve(true))
  const saveDraftSnapshot = vi.fn(async() => ({ status: 'committed', generation: 0, revision: 0 }))
  const discardDraftForTab = vi.fn(async() => 1)
  const invalidateSavedDraftForTab = vi.fn(async() => true)
  const w = globalThis as unknown as { window?: Record<string, unknown> }
  w.window ??= {}
  Object.assign(w.window, {
    path: { sep: '/', dirname: (value: string) => value.replace(/\/[^/]+$/, '') },
    fileUtils: { isSamePathSync: (a: string, b: string) => a === b },
    electron: {
      clipboard: { writeText: () => {} },
      ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn() }
    }
  })
  return { sendBufferedState, saveDraftSnapshot, discardDraftForTab, invalidateSavedDraftForTab }
})

vi.mock('@/store/bufferedState', () => ({
  commitSessionManifest: mocks.sendBufferedState,
  scheduleSessionManifestCommit: vi.fn(),
  cancelPendingManifestCommit: vi.fn(),
  scheduleDraftSave: vi.fn(),
  saveDraftForTab: vi.fn(async() => ({ status: 'committed', generation: 0, revision: 0 })),
  saveDraftSnapshot: mocks.saveDraftSnapshot,
  getDraftGenerationForTab: vi.fn(() => 0),
  clearEncryptedDraftForTab: vi.fn(async() => true),
  cancelDraftForTab: vi.fn(),
  discardDraftForTab: mocks.discardDraftForTab,
  reopenDraftForTab: vi.fn(async() => 1),
  invalidateSavedDraftForTab: mocks.invalidateSavedDraftForTab,
  seedRestoredDraftMetadata: vi.fn(),
  drainSessionV2: mocks.sendBufferedState,
  createSessionManifestPayload: vi.fn(() => null)
}))

import { useEditorStore } from '@/store/editor'
import { i18n } from '@/i18n'
import zhCN from '../../../static/locales/zh-CN.json'

const tab = (id: string, markdown: string, pathname = '') => ({
  id,
  filename: pathname ? pathname.split('/').pop() : 'Untitled-1',
  pathname,
  markdown,
  isSaved: !!pathname,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf',
  trimTrailingNewline: 3,
  adjustLineEndingOnSave: false,
  cursor: null,
  wordCount: { paragraph: 1, word: 2, character: markdown.length, all: markdown.length },
  muyaIndexCursor: null,
  scrollTop: 0,
  protectedAt: 1_790_000_000_000
})

describe('US03 untitled crash recovery', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    i18n.global.locale.value = 'en'
  })

  it('keeps multiple untitled drafts as distinct ordered recovery candidates instead of opening them immediately', () => {
    const store = useEditorStore()
    store.RESTORE_BUFFERED_STATE({
      tabs: [tab('draft-a', '# Alpha'), tab('saved', '# Saved', '/docs/saved.md'), tab('draft-b', '# Beta')],
      currentFileId: 'draft-b',
      pinnedPathnames: [],
      restoreWarnings: []
    })

    expect(store.tabs.map((item) => item.pathname)).toEqual(['/docs/saved.md'])
    expect(store.pendingUntitledRecoveries.map((item) => item.markdown)).toEqual(['# Alpha', '# Beta'])
    expect(store.pendingUntitledRecoveries.map((item) => item.originalIndex)).toEqual([0, 2])
  })

  it('routes retained untitled drafts through the recovery center and de-duplicates pre-close snapshots', () => {
    const store = useEditorStore()
    store.RESTORE_BUFFERED_STATE({
      tabs: [tab('draft-a', '# Alpha'), tab('saved', '# Saved', '/docs/saved.md')],
      retainedRecoveryTabs: [tab('draft-a', '# Alpha'), tab('draft-b', '# Beta')],
      currentFileId: 'saved',
      pinnedPathnames: [],
      restoreWarnings: []
    })

    expect(store.tabs.map((item) => item.pathname)).toEqual(['/docs/saved.md'])
    expect(store.pendingUntitledRecoveries.map((item) => item.markdown)).toEqual([
      '# Alpha',
      '# Beta'
    ])
    expect(store.pendingUntitledRecoveries.map((item) => item.originalIndex)).toEqual([0, 2])
  })

  it('restores detached conflicts as visible unsaved tabs and preserves their origin on restart', () => {
    const store = useEditorStore()
    const pathname = '/docs/architecture.md'
    const copy = { pathname, ordinal: 1, protectedAt: 1_790_000_000_000 }
    const state = {
      tabs: [
        { ...tab('original', '# Original', pathname), isSaved: false },
        {
          ...tab('copy', '# Copy'),
          recoveredCopy: copy
        },
        {
          ...tab('copy-2', '# Later'),
          recoveredCopy: { pathname, ordinal: 2, protectedAt: 1_790_000_000_000 }
        }
      ],
      currentFileId: 'copy',
      restoreWarnings: []
    }

    store.RESTORE_BUFFERED_STATE(state)
    expect(store.tabs.map(({ markdown }) => markdown)).toEqual(['# Original', '# Copy', '# Later'])
    expect(store.tabs.map(({ filename }) => filename)).toEqual([
      'architecture.md', 'architecture.md (Recovered Copy)', 'architecture.md (Recovered Copy 2)'
    ])
    expect(store.currentFile).toMatchObject({ pathname: '', markdown: '# Copy', isSaved: false })
    expect(store.pendingUntitledRecoveries).toEqual([])

    store.RESTORE_BUFFERED_STATE(JSON.parse(JSON.stringify(store.CREATE_BUFFERED_STATE())))
    expect(store.currentFile).toMatchObject({
      pathname: '', markdown: '# Copy', isSaved: false, recoveredCopy: copy
    })

    store.SWITCH_TO_RECOVERED_COPY_ORIGINAL(pathname)
    expect(store.currentFile).toMatchObject({ pathname, markdown: '# Original', isSaved: false })

    i18n.global.setLocaleMessage('zh-CN', zhCN)
    i18n.global.locale.value = 'zh-CN'
    store.RESTORE_BUFFERED_STATE(state)
    expect(store.tabs.map(({ filename }) => filename)).toEqual([
      'architecture.md', 'architecture.md（恢复副本）', 'architecture.md（恢复副本 2）'
    ])
  })

  it('keeps a pending conflict retryable and reuses the open tab when protection succeeds', async() => {
    const store = useEditorStore()
    const draft = {
      ...tab('copy', ''),
      recoveredCopy: { pathname: '/docs/architecture.md', ordinal: 1 },
      encoding: { encoding: 'utf8', isBom: true }
    }
    // 1. Draft write failure must NOT mount the tab or commit the manifest.
    mocks.saveDraftSnapshot.mockResolvedValueOnce({ status: 'stale', generation: 0, revision: 0 })
    await expect(store.OPEN_RECOVERED_COPY(draft)).resolves.toBe(false)
    expect(store.tabs).toHaveLength(0)
    expect(mocks.discardDraftForTab).toHaveBeenCalledTimes(1)

    // 2. Manifest commit failure must roll back the tab and discard the draft.
    mocks.sendBufferedState.mockResolvedValue(false)
    await expect(store.OPEN_RECOVERED_COPY(draft)).resolves.toBe(false)
    expect(store.tabs).toHaveLength(0)
    expect(mocks.discardDraftForTab).toHaveBeenCalledTimes(2)

    // 3. Retry succeeds atomically and reuses the open tab on duplicate call.
    mocks.sendBufferedState.mockResolvedValue(true)
    await expect(store.OPEN_RECOVERED_COPY(draft)).resolves.toBe(true)
    const opened = store.currentFile
    expect(opened).toMatchObject({
      markdown: '', pathname: '', isSaved: false, encoding: { isBom: true }
    })
    await expect(store.OPEN_RECOVERED_COPY(draft)).resolves.toBe(true)
    expect(store.tabs).toEqual([opened])

    store.LISTEN_FOR_SET_PATHNAME()
    const on = vi.mocked(window.electron.ipcRenderer.on)
    const setPath = on.mock.calls.find(([channel]) => channel === 'mt::set-pathname')?.[1]
    expect(setPath).toBeTypeOf('function')
    if (!opened || !setPath) throw new Error('missing recovered tab or save acknowledgement handler')
    const newPath = '/docs/architecture-recovered.md'
    setPath({} as never, { id: opened.id, pathname: newPath, filename: 'architecture-recovered.md' })

    expect(mocks.invalidateSavedDraftForTab).toHaveBeenCalledWith(opened.id, expect.any(Number))
    store.RESTORE_BUFFERED_STATE(JSON.parse(JSON.stringify(store.CREATE_BUFFERED_STATE())))
    expect(store.tabs).toHaveLength(1)
    expect(store.currentFile).toMatchObject({ pathname: newPath, isSaved: true, markdown: '' })
    expect(store.currentFile?.recoveredCopy).toBeUndefined()
  })

  it('moves one recovery candidate into a new unsaved tab and removes it from future pending recovery snapshots', async() => {
    const store = useEditorStore()
    store.RESTORE_BUFFERED_STATE({
      tabs: [tab('draft-a', '# Alpha'), tab('draft-b', '# Beta')],
      currentFileId: 'draft-a',
      pinnedPathnames: [],
      restoreWarnings: []
    })

    const recoveredId = await store.RESTORE_UNTITLED_RECOVERY('draft-a')

    expect(recoveredId).toBeTruthy()
    expect(store.currentFile?.markdown).toBe('# Alpha')
    expect(store.currentFile?.pathname).toBe('')
    expect(store.pendingUntitledRecoveries.map((item) => item.id)).toEqual(['draft-b'])

    const snapshot = store.CREATE_BUFFERED_STATE()
    expect(snapshot?.tabs.filter((item) => item.markdown === '# Alpha')).toHaveLength(1)
    expect(snapshot?.tabs.filter((item) => item.markdown === '# Beta')).toHaveLength(1)
    expect(mocks.sendBufferedState).toHaveBeenCalled()
  })
})
