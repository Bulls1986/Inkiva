import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { IFileState } from '@shared/types/files'
import type {
  LocalHistoryEntry,
  LocalHistorySnapshot
} from '@shared/types/documentIntelligence'
import {
  DocumentIntelligenceCoordinator,
  type DocumentIntelligenceApi
} from '@/services/documentIntelligence'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'

vi.mock('@/store/editor', async() => {
  const { defineStore } = await import('pinia')
  return {
    useEditorStore: defineStore('editor', {
      state: (): { tabs: IFileState[]; currentFile: IFileState | null; loaded: unknown[] } => ({
        tabs: [],
        currentFile: null,
        loaded: []
      }),
      actions: {
        loadChange(payload: unknown) {
          this.loaded.push(payload)
        }
      }
    })
  }
})

vi.mock('@/store/project', async() => {
  const { defineStore } = await import('pinia')
  return {
    useProjectStore: defineStore('project', {
      state: (): { projectTree: { pathname: string } | null } => ({
        projectTree: null
      })
    })
  }
})

vi.mock('@/services/performance/runtime', () => ({
  rendererPerformance: {
    recordSample: vi.fn()
  }
}))

describe('M2 Slice 3: coordinator checkpoint/unsaved-restore, tokens, and menu wiring', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const w = globalThis as unknown as { window?: Record<string, unknown> }
    w.window ??= {}
    Object.assign(w.window, {
      path: { sep: '/' },
      electron: {
        ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn() }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('defines M2 diff tokens across Light, Dark, and Paper in design-tokens.css', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    for (const token of [
      '--diff-add-bg',
      '--diff-add-accent',
      '--diff-add-word-bg',
      '--diff-del-bg',
      '--diff-del-accent',
      '--diff-del-word-bg'
    ]) {
      expect(css).toContain(token)
    }
    expect(css).toContain('#EAF7F0')
    expect(css).toContain('#1A2E25')
    expect(css).toContain('#E6F2EB')
  })

  it('creates, renames, and deletes manual checkpoints via coordinator', async() => {
    const snapshots = new Map<string, LocalHistorySnapshot>()
    const api: DocumentIntelligenceApi = {
      indexWorkspace: vi.fn(async(rootPath) => ({
        rootPath,
        indexedFiles: 0,
        skippedFiles: 0,
        complete: true
      })),
      refreshWorkspaceFile: vi.fn(async() => undefined),
      indexDocument: vi.fn(async() => undefined),
      removeDocument: vi.fn(async() => undefined),
      getBacklinks: vi.fn(async() => []),
      getBrokenMarkdownLinks: vi.fn(async() => ({
        rootPath: null,
        findings: [],
        checkedTargets: 0,
        complete: true,
        stale: false
      })),
      createSnapshot: vi.fn(async(req) => {
        const entry: LocalHistorySnapshot = {
          id: `cp-${snapshots.size + 1}`,
          filePath: req.filePath,
          createdAt: 100,
          reason: req.reason ?? 'unknown',
          ...(req.label ? { label: req.label } : {}),
          size: req.content.length,
          content: req.content
        }
        snapshots.set(entry.id, entry)
        return entry
      }),
      listSnapshots: vi.fn(async() =>
        Array.from(snapshots.values()).map(({ content: _c, ...rest }) => rest)
      ),
      getSnapshot: vi.fn(async(_filePath, id) => snapshots.get(id) ?? null),
      deleteSnapshot: vi.fn(async(_filePath, id) => snapshots.delete(id)),
      renameSnapshot: vi.fn(async(req) => {
        const current = snapshots.get(req.id)!
        const updated = { ...current, label: req.label }
        snapshots.set(req.id, updated)
        const { content: _c, ...entry } = updated
        return entry
      }),
      restoreSnapshot: vi.fn(async(req) => snapshots.get(req.id)!),
      moveHistoryPath: vi.fn(async() => 0)
    }

    const coordinator = new DocumentIntelligenceCoordinator({ api }) as unknown as DocumentIntelligenceCoordinator & {
      createCheckpoint: (label: string) => Promise<LocalHistoryEntry | null>
      renameCheckpoint: (id: string, label: string) => Promise<LocalHistoryEntry | null>
      deleteCheckpoint: (id: string) => Promise<boolean>
    }

    coordinator.updateDocuments(
      [{ id: 'doc-1', pathname: '/docs/a.md', markdown: '# V1', isSaved: false }],
      'doc-1'
    )

    const created = await coordinator.createCheckpoint('  Initial Cut  ')
    expect(created).toMatchObject({ reason: 'manual', label: 'Initial Cut' })

    const renamed = await coordinator.renameCheckpoint(created!.id, 'Revised Cut')
    expect(renamed).toMatchObject({ id: created!.id, label: 'Revised Cut' })

    expect(await coordinator.deleteCheckpoint(created!.id)).toBe(true)
    expect(coordinator.getState().history).toHaveLength(0)

    coordinator.dispose()
  })

  it('auto-protects unsaved edits before restoring through the Pinia store and exposes File -> Local History entry', async() => {
    const snapshots = new Map<string, LocalHistorySnapshot>([
      [
        'old-v1',
        {
          id: 'old-v1',
          filePath: '/docs/note.md',
          createdAt: 100,
          reason: 'autosave',
          size: 4,
          content: '# V1'
        }
      ]
    ])
    const api = {
      indexWorkspace: vi.fn(async(rootPath: string | null) => ({
        rootPath,
        indexedFiles: 0,
        skippedFiles: 0,
        complete: true
      })),
      refreshWorkspaceFile: vi.fn(async() => undefined),
      indexDocument: vi.fn(async() => undefined),
      removeDocument: vi.fn(async() => undefined),
      getBacklinks: vi.fn(async() => []),
      getBrokenMarkdownLinks: vi.fn(async() => ({
        rootPath: null,
        findings: [],
        checkedTargets: 0,
        complete: true,
        stale: false
      })),
      createSnapshot: vi.fn(async(req: { filePath: string; content: string; reason?: string }) => {
        const entry: LocalHistorySnapshot = {
          id: 'protected-dirty',
          filePath: req.filePath,
          createdAt: 200,
          reason: (req.reason ?? 'before-restore') as LocalHistorySnapshot['reason'],
          size: req.content.length,
          content: req.content
        }
        snapshots.set(entry.id, entry)
        return entry
      }),
      listSnapshots: vi.fn(async() =>
        Array.from(snapshots.values()).map(({ content: _c, ...rest }) => rest)
      ),
      getSnapshot: vi.fn(async(_filePath: string, id: string) => snapshots.get(id) ?? null),
      deleteSnapshot: vi.fn(async() => true),
      renameSnapshot: vi.fn(),
      restoreSnapshot: vi.fn(async(req: { filePath: string; id: string }) => snapshots.get(req.id)!)
    }

    Object.defineProperty(window, 'documentIntelligence', {
      configurable: true,
      value: api
    })

    const editorStore = useEditorStore() as unknown as ReturnType<typeof useEditorStore> & {
      loaded: unknown[]
    }
    const layoutStore = useLayoutStore()
    const store = useDocumentIntelligenceStore() as unknown as ReturnType<typeof useDocumentIntelligenceStore> & {
      activeSubTab: 'links' | 'history'
      OPEN_LOCAL_HISTORY: () => void
    }
    store.START()

    const dirtyDoc: IFileState = {
      id: 'doc-dirty',
      filename: 'note.md',
      pathname: '/docs/note.md',
      markdown: '# Unsaved draft content',
      isSaved: false,
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 0,
      history: { stack: [], index: -1 },
      cursor: null,
      wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
      searchMatches: { index: -1, matches: [], value: '' },
      scrollTop: 0,
      muyaIndexCursor: null,
      notifications: []
    }
    editorStore.$patch((s) => {
      s.tabs = [dirtyDoc]
      s.currentFile = dirtyDoc
    })
    await nextTick()
    // The coordinator is created from a lazy chunk inside START; drain the
    // dynamic-import chain before asserting unsaved-restore protection.
    await Promise.resolve()
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(store.canRestore).toBe(true)
    const ok = await store.RESTORE_SNAPSHOT('old-v1')
    expect(ok).toBe(true)
    expect(api.createSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/docs/note.md',
        content: '# Unsaved draft content',
        reason: 'before-restore'
      })
    )
    expect(editorStore.loaded).toHaveLength(1)

    store.OPEN_LOCAL_HISTORY()
    expect(layoutStore.showSideBar).toBe(true)
    expect(layoutStore.rightColumn).toBe('document-intelligence')
    expect(store.activeSubTab).toBe('history')

    store.STOP()
  })
})
