import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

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
      ipcRenderer: { send: vi.fn(), on: vi.fn() }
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

const DESKTOP_ROOT = path.resolve(__dirname, '../../..')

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

    // sync-saved stays clean and matches disk so chokidar mt::update-file skips reload prompts
    expect(cleanTab.markdown).toBe('alpha after omega')
    expect(cleanTab.isSaved).toBe(true)
    expect(cleanTab.blocks).toBeUndefined()
    expect(store.durabilityByTabId['tab-clean']?.status).toBe('saved')

    // dirty-draft updates in memory only and preserves unsaved status
    expect(dirtyTab.markdown).toBe('unsaved after draft')
    expect(dirtyTab.isSaved).toBe(false)
    expect(dirtyTab.blocks).toBeUndefined()
    expect(store.durabilityByTabId['tab-dirty']?.status).toBe('unprotected')

    expect(mocks.busEmit).toHaveBeenCalledTimes(1)
    expect(mocks.busEmit).toHaveBeenCalledWith(
      'file-changed',
      expect.objectContaining({
        id: 'tab-dirty',
        markdown: 'unsaved after draft',
        isBatchReplace: true
      })
    )
  })
})

describe('M4b UI & localization contracts', () => {
  it('enforces M4 UI tokens, folder-gated expand arrow, modal portal, and zero Workspace branding', () => {
    const searchVue = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'src/renderer/src/components/sideBar/search.vue'),
      'utf8'
    )
    const modalVue = fs.readFileSync(
      path.join(
        DESKTOP_ROOT,
        'src/renderer/src/components/sideBar/BatchReplaceConfirmModal.vue'
      ),
      'utf8'
    )

    expect(searchVue).toContain('hasOpenedFolder')
    expect(searchVue).toContain('window.batchReplace')
    expect(searchVue).toContain('--diff-del-bg')
    expect(searchVue).toContain('--diff-add-bg')
    const searchTemplate = searchVue.split('</template>')[0] ?? ''
    expect(searchTemplate).not.toMatch(/工作区|Workspace/u)

    expect(modalVue).toContain('<Teleport to="body">')
    expect(modalVue).toContain('var(--z-modal)')
    expect(modalVue).toContain('createProtectionSnapshots')
    const modalTemplate = modalVue.split('</template>')[0] ?? ''
    expect(modalTemplate).not.toMatch(/工作区|Workspace/u)

    for (const locale of ['en.json', 'zh-CN.json']) {
      const parsed = JSON.parse(
        fs.readFileSync(path.join(DESKTOP_ROOT, 'static/locales', locale), 'utf8')
      ) as { sideBar: { search: Record<string, string> } }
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
