import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import searchVueRaw from '../../../src/renderer/src/components/sideBar/search.vue?raw'
import sourceCodeVueRaw from '../../../src/renderer/src/components/editorWithTabs/sourceCode.vue?raw'
import modalVueRaw from '../../../src/renderer/src/components/sideBar/BatchReplaceConfirmModal.vue?raw'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'

const stripCompiledImports = (code: string): string =>
  code
    .replace(/^\s*import\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')

const mocks = vi.hoisted(() => ({
  busEmit: vi.fn(),
  busOn: vi.fn(),
  busOff: vi.fn(),
  notify: vi.fn()
}))

vi.hoisted(() => {
  const w = globalThis as unknown as { window?: Record<string, unknown> }
  w.window ??= {}
  Object.assign(w.window, {
    path: {
      sep: '/',
      normalize: (value: string) => value.replace(/\\/g, '/'),
      basename: (value: string) => value.split(/[\\/]/).at(-1) ?? value,
      dirname: (value: string) => {
        const idx = value.lastIndexOf('/')
        return idx > 0 ? value.slice(0, idx) : '/'
      },
      join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
      relative: (from: string, to: string) => to.replace(from, '').replace(/^\//, '')
    },
    fileUtils: {
      isSamePathSync: (a: string, b: string) => a === b,
      isChildOfDirectory: (dir: string, file: string) => file.startsWith(`${dir}/`),
      MARKDOWN_INCLUSIONS: ['*.md', '*.markdown']
    },
    electron: {
      process: { platform: 'linux', env: {} },
      ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn(async() => true) }
    }
  })
})

vi.mock('@/bus', () => ({
  default: {
    emit: mocks.busEmit,
    on: mocks.busOn,
    off: mocks.busOff
  }
}))

vi.mock('@/services/notification', () => ({
  default: { notify: mocks.notify }
}))

import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { SyntheticHistory } from '@/components/editorWithTabs/syntheticHistory'
import {
  buildBatchReplaceSelections,
  buildMatchDiffParts,
  countSelectedBatchReplace,
  formatBatchReplaceSnapshotLabel,
  getFileSelectionState,
  initializeBatchReplaceSelection,
  summarizeBatchReplaceOutcomes,
  toggleBatchReplaceFileSelection,
  toggleBatchReplaceMatchSelection
} from '@/components/sideBar/batchReplaceState'
import type {
  BatchReplaceApplyResult,
  BatchReplaceFileSummary
} from '@shared/types/batchReplace'

const makePreviewFiles = (): BatchReplaceFileSummary[] => [
  {
    filePath: '/vault/README.md',
    relativePath: 'README.md',
    targetKind: 'clean-current-window',
    tabId: 'tab-clean',
    matches: [
      {
        id: 'm1',
        startOffset: 10,
        endOffset: 30,
        line: 14,
        column: 12,
        lineText: 'without a proprietary workspace.',
        matchText: 'proprietary workspace',
        replacementText: 'proprietary database'
      },
      {
        id: 'm2',
        startOffset: 50,
        endOffset: 70,
        line: 89,
        column: 4,
        lineText: 'no proprietary workspace lock-in',
        matchText: 'proprietary workspace',
        replacementText: 'proprietary database'
      }
    ]
  },
  {
    filePath: '/vault/docs/notes.md',
    relativePath: 'docs/notes.md',
    targetKind: 'dirty-current-window',
    tabId: 'tab-dirty',
    matches: [
      {
        id: 'm3',
        startOffset: 24,
        endOffset: 44,
        line: 42,
        column: 25,
        lineText: 'never turn folders into proprietary workspace',
        matchText: 'proprietary workspace',
        replacementText: 'proprietary database'
      }
    ]
  },
  {
    filePath: '/vault/docs/other.md',
    relativePath: 'docs/other.md',
    targetKind: 'unopened',
    matches: [
      {
        id: 'm4',
        startOffset: 8,
        endOffset: 28,
        line: 11,
        column: 8,
        lineText: 'legacy proprietary workspace note',
        matchText: 'proprietary workspace',
        replacementText: 'proprietary database'
      }
    ]
  }
]

describe('M4b batchReplaceState helpers', () => {
  it('initializes, toggles, and computes partial/indeterminate file selection cleanly', () => {
    const files = makePreviewFiles()
    let selection = initializeBatchReplaceSelection(files)

    expect(countSelectedBatchReplace(selection, files)).toMatchObject({
      fileCount: 3,
      matchCount: 4
    })
    expect(getFileSelectionState(selection, files[0]!)).toEqual({
      checked: true,
      indeterminate: false,
      selectedCount: 2
    })

    selection = toggleBatchReplaceMatchSelection(selection, '/vault/README.md', 'm2', false)
    expect(getFileSelectionState(selection, files[0]!)).toEqual({
      checked: false,
      indeterminate: true,
      selectedCount: 1
    })

    selection = toggleBatchReplaceFileSelection(selection, files[2]!, false)
    const summary = countSelectedBatchReplace(selection, files)
    expect(summary.fileCount).toBe(2)
    expect(summary.matchCount).toBe(2)
    expect(summary.dirtyFiles.map((f) => f.filePath)).toEqual(['/vault/docs/notes.md'])

    expect(buildBatchReplaceSelections(selection, files)).toEqual([
      { filePath: '/vault/README.md', selectedMatchIds: ['m1'] },
      { filePath: '/vault/docs/notes.md', selectedMatchIds: ['m3'] }
    ])
  })

  it('formats [Batch Replace] snapshot labels and match diff slices', () => {
    const label = formatBatchReplaceSnapshotLabel(new Date(2026, 11, 7, 9, 5))
    expect(label).toBe('[Batch Replace] 2026-12-07 09:05')

    const parts = buildMatchDiffParts({
      id: 'm1',
      startOffset: 0,
      endOffset: 21,
      line: 14,
      column: 11,
      lineText: 'without a proprietary workspace.',
      matchText: 'proprietary workspace',
      replacementText: 'proprietary database'
    })
    expect(parts).toEqual({
      prefix: 'without a ',
      matchText: 'proprietary workspace',
      replacementText: 'proprietary database',
      suffix: '.'
    })
  })

  it('summarizes partial failures and completed files from BatchReplaceApplyResult', () => {
    const applyResult: BatchReplaceApplyResult = {
      planId: 'plan-1',
      cancelledByShutdown: false,
      snapshotLabel: '[Batch Replace] 2026-12-07 09:05',
      openTabUpdates: [],
      outcomes: [
        {
          filePath: '/vault/README.md',
          relativePath: 'README.md',
          status: 'pending-tab-update',
          appliedMatches: 2
        },
        {
          filePath: '/vault/docs/readonly.md',
          relativePath: 'docs/readonly.md',
          status: 'failed',
          appliedMatches: 0,
          code: 'EPERM',
          reason: 'Read-only file'
        },
        {
          filePath: '/vault/docs/win2.md',
          relativePath: 'docs/win2.md',
          status: 'skipped',
          appliedMatches: 0,
          code: 'DIRTY_IN_OTHER_WINDOW',
          reason: 'Unsaved in another window'
        }
      ],
      updatedDiskCount: 0,
      updatedTabCount: 1,
      skippedCount: 1,
      failedCount: 1,
      cancelledCount: 0,
      totalAppliedMatches: 2
    }

    const summary = summarizeBatchReplaceOutcomes(applyResult)
    expect(summary.hasIssues).toBe(true)
    expect(summary.completedFileCount).toBe(1)
    expect(summary.totalTargetFiles).toBe(3)
    expect(summary.issueOutcomes.map((o) => o.relativePath)).toEqual([
      'docs/readonly.md',
      'docs/win2.md'
    ])
  })
})

describe('M4b editor store integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('collects saved/dirty path-backed tabs and applies dirty-draft vs sync-saved updates safely', () => {
    const store = useEditorStore()
    const cleanTab = {
      id: 'tab-clean',
      pathname: '/vault/README.md',
      filename: 'README.md',
      markdown: 'alpha before omega',
      isSaved: true,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      history: { stack: [], index: -1, lastEditIndex: -1, lastInitIndex: -1 },
      blocks: [{ name: 'paragraph', text: 'stale cached block' }]
    } as unknown as (typeof store.tabs)[number]

    const dirtyTab = {
      id: 'tab-dirty',
      pathname: '/vault/docs/notes.md',
      filename: 'notes.md',
      markdown: 'unsaved before draft',
      isSaved: false,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      history: { stack: [{ id: 1 }], index: 0, lastEditIndex: 0, lastInitIndex: -1 },
      blocks: [{ name: 'paragraph', text: 'stale dirty block' }]
    } as unknown as (typeof store.tabs)[number]

    const untitledTab = {
      id: 'tab-untitled',
      pathname: '',
      filename: 'Untitled-1',
      markdown: 'before',
      isSaved: false,
      history: { stack: [], index: -1, lastEditIndex: -1, lastInitIndex: -1 }
    } as unknown as (typeof store.tabs)[number]

    store.tabs = [cleanTab, dirtyTab, untitledTab]
    store.tabIdToIndex = { 'tab-clean': 0, 'tab-dirty': 1, 'tab-untitled': 2 }
    store.currentFile = dirtyTab

    expect(store.GET_OPEN_TABS_FOR_BATCH_REPLACE()).toEqual([
      {
        tabId: 'tab-clean',
        pathname: '/vault/README.md',
        markdown: 'alpha before omega',
        isSaved: true
      },
      {
        tabId: 'tab-dirty',
        pathname: '/vault/docs/notes.md',
        markdown: 'unsaved before draft',
        isSaved: false
      }
    ])
    expect(mocks.busEmit).toHaveBeenCalledWith('flush-active-editor')
    mocks.busEmit.mockClear()

    const result = store.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: 'tab-clean',
        pathname: '/vault/README.md',
        mode: 'sync-saved',
        expectedMarkdown: 'alpha before omega',
        nextMarkdown: 'alpha after omega',
        appliedMatchCount: 1
      },
      {
        tabId: 'tab-dirty',
        pathname: '/vault/docs/notes.md',
        mode: 'dirty-draft',
        expectedMarkdown: 'unsaved before draft',
        nextMarkdown: 'unsaved after draft',
        appliedMatchCount: 1
      },
      {
        tabId: 'tab-dirty',
        pathname: '/vault/docs/notes.md',
        mode: 'dirty-draft',
        expectedMarkdown: 'STALE_TEXT',
        nextMarkdown: 'should not apply',
        appliedMatchCount: 1
      }
    ])

    expect(result).toEqual({
      appliedCount: 2,
      skippedStaleCount: 1,
      updatedCurrentFile: true
    })

    expect(cleanTab.markdown).toBe('alpha after omega')
    expect(cleanTab.isSaved).toBe(true)
    expect(cleanTab.blocks).toBeUndefined()
    expect(store.durabilityByTabId['tab-clean']?.status).toBe('saved')

    expect(dirtyTab.markdown).toBe('unsaved after draft')
    expect(dirtyTab.isSaved).toBe(false)
    expect(dirtyTab.blocks).toBeUndefined()
    expect(store.durabilityByTabId['tab-dirty']?.status).toBe('unprotected')

    expect(mocks.busEmit).toHaveBeenCalledWith(
      'batch-replace-rebaseline-tab',
      {
        id: 'tab-clean',
        markdown: 'alpha after omega'
      }
    )
    expect(mocks.busEmit).toHaveBeenCalledWith(
      'file-changed',
      expect.objectContaining({
        id: 'tab-dirty',
        markdown: 'unsaved after draft',
        isBatchReplace: true,
        batchReplaceMode: 'dirty-draft'
      })
    )
  })
})

describe('M4b P1-336-01..03 renderer regression guards', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    const w = globalThis as unknown as { window?: Record<string, unknown> }
    if (w.window) {
      delete w.window.batchReplace
    }
  })

  it('P1-336-02: keeps dirty-draft strictly in-memory under autoSave=true by cancelling queue and skipping autosave', () => {
    vi.useFakeTimers()
    const preferencesStore = usePreferencesStore()
    preferencesStore.autoSave = true
    const store = useEditorStore()

    const dirtyTab = {
      id: 'tab-dirty-auto',
      pathname: '/vault/docs/auto.md',
      filename: 'auto.md',
      markdown: 'before draft',
      isSaved: false,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      history: { stack: [{ id: 1 }], index: 0, lastEditIndex: 0, lastInitIndex: -1 }
    } as unknown as (typeof store.tabs)[number]

    store.tabs = [dirtyTab]
    store.tabIdToIndex = { 'tab-dirty-auto': 0 }
    store.currentFile = dirtyTab

    const handleAutoSaveSpy = vi.spyOn(store, 'HANDLE_AUTO_SAVE')
    store.HANDLE_AUTO_SAVE({
      id: dirtyTab.id,
      revision: 1,
      filename: dirtyTab.filename,
      pathname: dirtyTab.pathname,
      markdown: dirtyTab.markdown,
      options: {} as never
    })
    handleAutoSaveSpy.mockClear()

    const sendMock = window.electron.ipcRenderer.send as ReturnType<typeof vi.fn>
    sendMock.mockClear()

    store.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: dirtyTab.id,
        pathname: dirtyTab.pathname,
        mode: 'dirty-draft',
        expectedMarkdown: 'before draft',
        nextMarkdown: 'after draft',
        appliedMatchCount: 1
      }
    ])

    expect(handleAutoSaveSpy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5000)
    const saveCalls = sendMock.mock.calls.filter(
      ([channel]) => channel === 'mt::save-tabs' || channel === 'mt::response-file-save'
    )
    expect(saveCalls).toHaveLength(0)
    expect(dirtyTab.markdown).toBe('after draft')
    expect(dirtyTab.isSaved).toBe(false)
  })

  it('P1-336-02: suppresses in-flight mt::update-file alerts during protection and clears stale file_changed banners on sync-saved', () => {
    const store = useEditorStore()
    const cleanTab = {
      id: 'tab-clean-protected',
      pathname: '/vault/docs/protected.md',
      filename: 'protected.md',
      markdown: 'disk before',
      isSaved: true,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      notifications: [
        {
          msg: 'External change',
          showConfirm: true,
          style: 'info',
          exclusiveType: 'file_changed',
          action: () => undefined
        }
      ],
      history: { stack: [], index: -1, lastEditIndex: -1, lastInitIndex: -1 }
    } as unknown as (typeof store.tabs)[number]

    store.tabs = [cleanTab]
    store.tabIdToIndex = { 'tab-clean-protected': 0 }
    store.LISTEN_FOR_FILE_CHANGE()

    const onMock = window.electron.ipcRenderer.on as ReturnType<typeof vi.fn>
    const updateFileHandler = onMock.mock.calls.find(
      ([channel]) => channel === 'mt::update-file'
    )?.[1] as ((_: unknown, payload: unknown) => void) | undefined
    expect(updateFileHandler).toBeTypeOf('function')

    store.BEGIN_BATCH_REPLACE_PROTECTION(['tab-clean-protected'])
    updateFileHandler?.(null, {
      type: 'change',
      change: {
        pathname: '/vault/docs/protected.md',
        data: { markdown: 'disk after' }
      }
    })
    expect(cleanTab.isSaved).toBe(true)
    expect(cleanTab.markdown).toBe('disk before')
    expect(cleanTab.notifications).toHaveLength(1)

    store.END_BATCH_REPLACE_PROTECTION(['tab-clean-protected'])

    store.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: 'tab-clean-protected',
        pathname: '/vault/docs/protected.md',
        mode: 'sync-saved',
        expectedMarkdown: 'disk before',
        nextMarkdown: 'disk before',
        appliedMatchCount: 0
      }
    ])
    expect(cleanTab.notifications).toHaveLength(0)
    expect(cleanTab.isSaved).toBe(true)
    expect(cleanTab.lastSavedHistoryId).toBe(0)
  })

  it('P1-336-03: re-anchors sync-saved tabs so undoing a clean batch replace marks the tab dirty while dirty-draft keeps prior baseline', () => {
    const store = useEditorStore()
    const cleanTab = {
      id: 'tab-sync-undo',
      pathname: '/vault/docs/undo.md',
      filename: 'undo.md',
      markdown: 'before token',
      isSaved: true,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      history: { stack: [{ id: 1 }], index: 0, lastEditIndex: 0, lastInitIndex: -1 }
    } as unknown as (typeof store.tabs)[number]

    store.tabs = [cleanTab]
    store.tabIdToIndex = { 'tab-sync-undo': 0 }
    store.currentFile = null

    store.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: 'tab-sync-undo',
        pathname: '/vault/docs/undo.md',
        mode: 'sync-saved',
        expectedMarkdown: 'before token',
        nextMarkdown: 'after token',
        appliedMatchCount: 1
      }
    ])

    expect(cleanTab.lastSavedHistoryId).toBe(0)
    expect(cleanTab.history.stack).toEqual([])
    expect(mocks.busEmit).toHaveBeenCalledWith('batch-replace-rebaseline-tab', {
      id: 'tab-sync-undo',
      markdown: 'after token'
    })

    const rebaselinedTracker = new SyntheticHistory('after token')
    store.LISTEN_FOR_CONTENT_CHANGE({
      id: 'tab-sync-undo',
      markdown: 'before token',
      history: rebaselinedTracker.build('before token', 1),
      preserveTrailingNewlines: true
    })
    expect(cleanTab.isSaved).toBe(false)

    store.LISTEN_FOR_CONTENT_CHANGE({
      id: 'tab-sync-undo',
      markdown: 'after token',
      history: rebaselinedTracker.build('after token', 2),
      preserveTrailingNewlines: true
    })
    expect(cleanTab.isSaved).toBe(true)

    // Verify dirty-draft mode does NOT emit batch-replace-rebaseline-tab
    mocks.busEmit.mockClear()
    const dirtyTab = {
      id: 'tab-dirty-no-rebaseline',
      pathname: '/vault/docs/dirty.md',
      filename: 'dirty.md',
      markdown: 'old dirty',
      isSaved: false,
      trimTrailingNewline: 1,
      lastSavedHistoryId: 0,
      history: { stack: [{ id: 1 }], index: 0, lastEditIndex: 0, lastInitIndex: -1 }
    } as unknown as (typeof store.tabs)[number]
    store.tabs.push(dirtyTab)
    store.tabIdToIndex[dirtyTab.id] = 1
    store.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: dirtyTab.id,
        pathname: dirtyTab.pathname,
        mode: 'dirty-draft',
        expectedMarkdown: 'old dirty',
        nextMarkdown: 'new dirty',
        appliedMatchCount: 1
      }
    ])
    expect(mocks.busEmit).not.toHaveBeenCalledWith('batch-replace-rebaseline-tab', expect.anything())
    expect(dirtyTab.isSaved).toBe(false)
  })

  it('P1-336-01: search.vue disables Apply during debounce via previewPending and aborts confirm on planId mismatch', async() => {
    vi.useFakeTimers()
    const { descriptor } = parse(searchVueRaw)
    const compiled = compileScript(descriptor, { id: 'search-p1-test' })
    const noImports = stripCompiledImports(compiled.content)
    const js = ts.transpileModule(noImports, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText

    let previewCounter = 0
    const validatePatternMock = vi.fn(async() => ({ valid: true, error: '' }))
    const previewMock = vi.fn(async() => {
      previewCounter += 1
      return {
        planId: `plan-${previewCounter}`,
        patternValid: true,
        files: makePreviewFiles(),
        totalMatches: 4,
        totalFiles: 3
      }
    })
    const applyMock = vi.fn(async() => ({
      planId: 'plan-1',
      cancelledByShutdown: false,
      snapshotLabel: '',
      openTabUpdates: [],
      outcomes: [],
      updatedDiskCount: 0,
      updatedTabCount: 0,
      skippedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      totalAppliedMatches: 0
    }))
    const cancelMock = vi.fn(async() => undefined)

    const w = globalThis as unknown as { window?: Record<string, unknown> }
    w.window ??= {}
    w.window.batchReplace = {
      validatePattern: validatePatternMock,
      preview: previewMock,
      apply: applyMock,
      cancel: cancelMock
    }

    const dialogState: {
      resolve:
        | ((decision: {
          confirmed: boolean
          createProtectionSnapshots: boolean
          snapshotLabel: string
        }) => void)
        | null
    } = { resolve: null }
    const openDialogMock = vi.fn(
      () =>
        new Promise<{
          confirmed: boolean
          createProtectionSnapshots: boolean
          snapshotLabel: string
        }>((resolve) => {
          dialogState.resolve = resolve
        })
    )

    const deps: Record<string, unknown> = {
      _defineComponent: (def: unknown) => def,
      ref,
      computed,
      watch,
      onMounted,
      onBeforeUnmount,
      nextTick,
      useI18n: () => ({ t: (key: string) => key }),
      useLayoutStore: () => ({ rightColumn: ref('search'), showSideBar: ref(true) }),
      useProjectStore: () => ({ projectTree: ref({ pathname: '/vault' }) }),
      useEditorStore: () => ({
        currentFile: ref(null),
        tabs: ref([]),
        GET_OPEN_TABS_FOR_BATCH_REPLACE: () => [],
        APPLY_BATCH_REPLACE_UPDATES: vi.fn(),
        BEGIN_BATCH_REPLACE_PROTECTION: vi.fn(),
        END_BATCH_REPLACE_PROTECTION: vi.fn(),
        UPDATE_CURRENT_FILE: vi.fn(),
        NOTIFY_SLIM_NOTIFICATION: vi.fn()
      }),
      usePreferencesStore: () => ({
        searchExclusions: ref([]),
        searchMaxFileSize: ref(''),
        searchIncludeHidden: ref(false),
        searchNoIgnore: ref(false),
        searchFollowSymlinks: ref(false)
      }),
      useDocumentIntelligenceStore: () => ({ REFRESH: vi.fn(async() => undefined) }),
      useNavigationHistoryStore: () => ({
        recordJump: vi.fn(),
        handlePathRenamed: vi.fn()
      }),
      buildNavigationAnchor: () => null,
      activeEditorHost: { value: null },
      isImeComposing: () => false,
      loadLastSearchScope: () => 'currentFolder',
      loadRecentSearches: () => [],
      MAX_DISPLAY_MATCHES: 500,
      pushRecentSearch: (list: string[], q: string) => [q, ...list.filter((x) => x !== q)].slice(0, 5),
      remapSearchResultsForPathChange: (results: unknown[]) => ({ changed: false, results }),
      resolveDefaultSearchScope: (hasFolder: boolean, saved?: string) => (hasFolder ? (saved ?? 'currentFolder') : 'currentDocument'),
      saveLastSearchScope: vi.fn(),
      saveRecentSearches: vi.fn(),
      searchBufferText: () => ({ total: 0, truncated: false, matches: [] }),
      toSearchMatchesFromCurrentDoc: () => [],
      truncateSearchResultsToMatchCap: (items: unknown[]) => ({ results: items, truncated: false }),
      storeToRefs: (storeObj: Record<string, unknown>) => storeObj,
      bus: { emit: vi.fn(), on: vi.fn(), off: vi.fn() },
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
      notice: { notify: vi.fn() },
      openBatchReplaceConfirmDialog: openDialogMock,
      SearchResultItem: {},
      RipgrepDirectorySearcher: class {
        search() {
          return { cancel: vi.fn() }
        }
      },
      FindCaseIcon: {},
      FindWordIcon: {},
      FindRegexIcon: {},
      VideoPause: {},
      buildBatchReplaceSelections,
      buildMatchDiffParts,
      countSelectedBatchReplace,
      getFileSelectionState,
      initializeBatchReplaceSelection,
      summarizeBatchReplaceOutcomes,
      toggleBatchReplaceFileSelection,
      toggleBatchReplaceMatchSelection,
      limitSearchResults: (items: unknown[]) => items,
      getEditorScrollInteractionRevision: () => 0,
      createIdleDeferredTask: (fn: () => void) => ({ schedule: fn, cancel: vi.fn() }),
      FOLDER_SEARCH_DEBOUNCE_MS: 300
    }

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      'exports',
      'module',
      `const { _defineComponent, ref, computed, watch, onMounted, onBeforeUnmount, nextTick,
        useLayoutStore, useProjectStore, useEditorStore, usePreferencesStore,
        useDocumentIntelligenceStore, useNavigationHistoryStore, buildNavigationAnchor,
        activeEditorHost, isImeComposing, loadLastSearchScope, loadRecentSearches,
        MAX_DISPLAY_MATCHES, pushRecentSearch, remapSearchResultsForPathChange,
        resolveDefaultSearchScope, saveLastSearchScope, saveRecentSearches,
        searchBufferText, toSearchMatchesFromCurrentDoc, truncateSearchResultsToMatchCap,
        storeToRefs, bus, log, notice,
        openBatchReplaceConfirmDialog, SearchResultItem, RipgrepDirectorySearcher,
        FindCaseIcon, FindWordIcon, FindRegexIcon, VideoPause, useI18n,
        buildBatchReplaceSelections, buildMatchDiffParts, countSelectedBatchReplace,
        getFileSelectionState, initializeBatchReplaceSelection, summarizeBatchReplaceOutcomes,
        toggleBatchReplaceFileSelection, toggleBatchReplaceMatchSelection,
        limitSearchResults, getEditorScrollInteractionRevision,
        createIdleDeferredTask, FOLDER_SEARCH_DEBOUNCE_MS } = __deps
      ${js}
      return module.exports`
    ) as (
      depsArg: Record<string, unknown>,
      exportsArg: object,
      moduleArg: object
    ) => {
      default: {
        setup: (
          props: unknown,
          ctx: { expose: () => void }
        ) => {
          keyword: { value: string }
          replacementText: { value: string }
          isReplaceExpanded: { value: boolean }
          previewResult: { value: { planId: string } | null }
          canApplyBatchReplace: { value: boolean }
          hasOpenedFolder: { value: boolean }
          toggleReplaceMode: () => void
          handleReplaceInput: () => void
          handleOpenConfirmReplace: () => Promise<void>
        }
      }
    }

    const mod = { exports: {} as Record<string, unknown> }
    const comp = factory(deps, mod.exports, mod).default
    const bindings = comp.setup({}, { expose: () => undefined })

    expect(bindings.hasOpenedFolder.value).toBe(true)
    bindings.keyword.value = 'proprietary workspace'
    bindings.replacementText.value = 'proprietary database'
    bindings.toggleReplaceMode()
    await Promise.resolve()
    await Promise.resolve()

    expect(bindings.previewResult.value?.planId).toBe('plan-1')
    expect(bindings.canApplyBatchReplace.value).toBe(true)

    bindings.replacementText.value = 'local notebook'
    bindings.handleReplaceInput()
    expect(bindings.canApplyBatchReplace.value).toBe(false)

    await vi.advanceTimersByTimeAsync(300)
    await Promise.resolve()
    expect(bindings.previewResult.value?.planId).toBe('plan-2')
    expect(bindings.canApplyBatchReplace.value).toBe(true)

    const confirmPromise = bindings.handleOpenConfirmReplace()
    await Promise.resolve()
    bindings.replacementText.value = 'changed mid modal'
    bindings.handleReplaceInput()
    await vi.advanceTimersByTimeAsync(300)
    await Promise.resolve()
    expect(bindings.previewResult.value?.planId).toBe('plan-3')

    dialogState.resolve?.({
      confirmed: true,
      createProtectionSnapshots: false,
      snapshotLabel: ''
    })
    await confirmPromise

    expect(applyMock).not.toHaveBeenCalled()
    expect(previewMock).toHaveBeenCalledTimes(4)
  })

  it('P1-336-03: sourceCode.vue uses operation+replaceRange on batch replace to preserve Undo stack and dirty-draft hasSourceEdits', () => {
    const { descriptor } = parse(sourceCodeVueRaw)
    const compiled = compileScript(descriptor, { id: 'source-code-p1-test' })
    const noImports = stripCompiledImports(compiled.content)
    const js = ts.transpileModule(noImports, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText

    const busHandlers = new Map<string, (payload: unknown) => void>()
    const hookState: { onBeforeUnmount: (() => void) | null } = { onBeforeUnmount: null }
    let cmValue = 'alpha before omega'
    const cm = {
      lineCount: () => cmValue.split('\n').length,
      getLine: (idx: number) => cmValue.split('\n')[idx] ?? '',
      getValue: () => cmValue,
      getCursor: () => ({ line: 0, ch: 0 }),
      listSelections: () => [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }],
      getScrollerElement: () => null,
      setSelection: vi.fn(),
      setValue: vi.fn((next: string) => {
        cmValue = next
      }),
      operation: vi.fn((fn: () => void) => fn()),
      replaceRange: vi.fn((next: string) => {
        cmValue = next
      }),
      on: vi.fn(),
      focus: vi.fn(),
      invalidateImageCache: vi.fn(),
      destroy: vi.fn()
    }

    const sourceUnmountedPayload: unknown[] = []
    const deps: Record<string, unknown> = {
      _defineComponent: (def: unknown) => def,
      ref,
      shallowRef,
      watch,
      onMounted: vi.fn(),
      onBeforeUnmount: (fn: () => void) => {
        hookState.onBeforeUnmount = fn
      },
      nextTick,
      useEditorStore: () => ({
        currentFile: null,
        listToc: [],
        MARK_CONTENT_DIRTY: vi.fn(() => 1),
        PERSIST_MUYA_INDEX_CURSOR: vi.fn(),
        LISTEN_FOR_CONTENT_CHANGE: vi.fn()
      }),
      usePreferencesStore: () => ({
        sourceCode: true,
        tabSize: 2,
        fontSize: 16,
        lineHeight: 1.6,
        autoPairBracket: true,
        autoPairMarkdownSyntax: true,
        autoPairQuote: true,
        spellcheckEnabled: false,
        footnote: true,
        isGitlabCompatibilityEnabled: true,
        trimUnnecessaryCodeBlockEmptyLines: false
      }),
      findMarkdownHeadingLine: () => 0,
      scrollSourceEditorToLine: vi.fn(),
      pickAuthorImageLocation: vi.fn(),
      bus: {
        emit: vi.fn((ev: string, payload: unknown) => {
          if (ev === 'file-changed') sourceUnmountedPayload.push(payload)
        }),
        on: vi.fn((ev: string, fn: (payload: unknown) => void) => busHandlers.set(ev, fn)),
        off: vi.fn()
      },
      storeToRefs: (obj: Record<string, unknown>) => obj,
      codeMirror: vi.fn(() => cm),
      setCursorAtFirstLine: vi.fn(),
      setTextDirection: vi.fn(),
      resolveSourceLanguageMode: () => 'markdown-math',
      useI18n: () => ({ t: (k: string) => k }),
      formatCjkMarkdown: (s: string) => ({ markdown: s, changed: false }),
      transformSelectedText: (s: string) => s,
      isMarkdownWysiwygTransitionSafe: () => true,
      getWordCount: () => ({ word: 3, character: 18, paragraph: 1 }),
      adjustCursor: vi.fn(),
      EXTREME_DOCUMENT_VIEWPORT_MARGIN: 100,
      SourceSnapshotScheduler: class {
        request() {}
        flush() {}
        dispose() {}
      },
      documentRevisionSnapshots: {
        currentRevision: () => 1,
        readMarkdown: () => cmValue,
        readWordCount: () => ({ word: 3, character: 18, paragraph: 1 }),
        getWordCount: () => ({ word: 3, character: 18, paragraph: 1 }),
        seedMarkdown: vi.fn()
      }
    }

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      'exports',
      'module',
      `const { _defineComponent, ref, shallowRef, watch, onMounted, onBeforeUnmount, nextTick,
        useEditorStore, usePreferencesStore, findMarkdownHeadingLine,
        scrollSourceEditorToLine, pickAuthorImageLocation, bus, storeToRefs,
        codeMirror, setCursorAtFirstLine, setTextDirection, resolveSourceLanguageMode,
        useI18n, formatCjkMarkdown, transformSelectedText,
        isMarkdownWysiwygTransitionSafe, getWordCount, adjustCursor,
        EXTREME_DOCUMENT_VIEWPORT_MARGIN, SourceSnapshotScheduler,
        documentRevisionSnapshots } = __deps
      ${js}
      return module.exports`
    ) as (
      depsArg: Record<string, unknown>,
      exportsArg: object,
      moduleArg: object
    ) => {
      default: {
        setup: (
          props: Record<string, unknown>,
          ctx: { expose: () => void }
        ) => {
          editor: { value: unknown }
          tabId: { value: string | null }
          handleFileChange: (payload: unknown) => void
        }
      }
    }

    const mod = { exports: {} as Record<string, unknown> }
    const comp = factory(deps, mod.exports, mod).default
    const bindings = comp.setup({ markdown: cmValue, cursor: null }, { expose: () => undefined })
    bindings.editor.value = cm
    bindings.tabId.value = 'tab-src'

    bindings.handleFileChange({
      id: 'tab-src',
      markdown: 'alpha after omega',
      isBatchReplace: true,
      batchReplaceMode: 'dirty-draft'
    })

    expect(cm.operation).toHaveBeenCalledTimes(1)
    expect(cm.replaceRange).toHaveBeenCalledWith(
      'alpha after omega',
      { line: 0, ch: 0 },
      { line: 0, ch: 18 },
      'batch-replace'
    )
    expect(cm.setValue).not.toHaveBeenCalled()

    hookState.onBeforeUnmount?.()
    expect(sourceUnmountedPayload.at(-1)).toMatchObject({ sourceEdited: true })
  })

  it('BatchReplaceConfirmModal setup resolves confirm/cancel with snapshot preference and formats dirtyFileNames', () => {
    const dialogState = ref<{ request: { dirtyFiles: Array<{ relativePath: string }>; snapshotLabel: string } } | null>({
      request: {
        dirtyFiles: [{ relativePath: 'a.md' }, { relativePath: 'dir/b.md' }],
        snapshotLabel: '[Batch Replace] 2026-12-24 12:00'
      }
    })
    const resolveDialog = vi.fn()
    const { descriptor } = parse(modalVueRaw)
    const compiled = compileScript(descriptor, { id: 'modal-behavior-test' })
    const js = ts.transpileModule(stripCompiledImports(compiled.content), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      'exports',
      'module',
      `const { _defineComponent, computed, ref, watch, useI18n, InkModal, batchReplaceDialogState, resolveBatchReplaceConfirmDialog } = __deps
      ${js}
      return module.exports`
    )
    const mod = { exports: {} as Record<string, unknown> }
    factory(
      {
        _defineComponent: (c: unknown) => c,
        computed,
        ref,
        watch,
        useI18n: () => ({ t: (k: string) => k }),
        InkModal: {},
        batchReplaceDialogState: dialogState,
        resolveBatchReplaceConfirmDialog: resolveDialog
      },
      mod.exports,
      mod
    )
    const bindings = (mod.exports.default as {
      setup: (p: unknown, ctx: { expose: () => void }) => {
        dirtyFileNames: { value: string }
        createProtectionSnapshots: { value: boolean }
        confirm: () => void
        cancel: () => void
      }
    }).setup({}, { expose: () => {} })

    expect(bindings.dirtyFileNames.value).toBe('a.md, dir/b.md')
    expect(bindings.createProtectionSnapshots.value).toBe(true)

    bindings.createProtectionSnapshots.value = false
    bindings.confirm()
    expect(resolveDialog).toHaveBeenCalledWith({
      confirmed: true,
      createProtectionSnapshots: false,
      snapshotLabel: '[Batch Replace] 2026-12-24 12:00'
    })

    bindings.cancel()
    expect(resolveDialog).toHaveBeenLastCalledWith({
      confirmed: false,
      createProtectionSnapshots: false,
      snapshotLabel: '[Batch Replace] 2026-12-24 12:00'
    })
  })
})

describe('M4b UI & localization contracts', () => {
  it('enforces M4 UI tokens, modal portal, and zero Workspace branding across locales and templates', () => {
    expect(searchVueRaw).toContain('--diff-del-bg')
    expect(searchVueRaw).toContain('--diff-add-bg')
    const searchTemplate = searchVueRaw.split('</template>')[0] ?? ''
    expect(searchTemplate).not.toMatch(/工作区|Workspace/u)

    expect(modalVueRaw).toContain('<InkModal')
    const modalTemplate = modalVueRaw.split('</template>')[0] ?? ''
    expect(modalTemplate).not.toMatch(/工作区|Workspace/u)

    for (const parsed of [enLocale, zhLocale] as Array<{ sideBar: { search: Record<string, string> } }>) {
      for (const [key, value] of Object.entries(parsed.sideBar.search)) {
        if (key.startsWith('replace')) {
          expect(value).not.toMatch(/工作区|Workspace/iu)
        }
      }
      expect(parsed.sideBar.search.replaceToggle).toBeTruthy()
      expect(parsed.sideBar.search.replacePlaceholder).toBeTruthy()
      expect(parsed.sideBar.search.replaceAction).toBeTruthy()
      expect(parsed.sideBar.search.replaceConfirmTitle).toBeTruthy()
      expect(parsed.sideBar.search.replaceProtectionLabel).toBeTruthy()
      expect(parsed.sideBar.search.replacePartialSummaryTitle).toBeTruthy()
    }
  })
})
