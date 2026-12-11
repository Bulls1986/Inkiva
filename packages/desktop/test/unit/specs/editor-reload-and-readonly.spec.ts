import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

describe('editor store M1 hot-reload, Reload from Disk, and read-only guards', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const g = globalThis as unknown as { window?: Record<string, unknown> }
    g.window = {
      ...(g.window ?? {}),
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
      },
      path,
      electron: {
        ipcRenderer: {
          send: vi.fn(),
          on: vi.fn(),
          invoke: vi.fn()
        }
      },
      documentIntelligence: {
        createSnapshot: vi.fn(async() => ({ id: 'snap-1' }))
      },
      inkiva: {
        env: { windowId: 1 }
      }
    }
  })

  it('RELOAD_ACTIVE_TAB_FROM_DISK skips reload when disk content matches and Fail-Closed snapshots dirty tab before reload', async() => {
    const editorStore = useEditorStore()
    const invoke = window.electron.ipcRenderer.invoke as ReturnType<typeof vi.fn>
    const createSnapshot = window.documentIntelligence!.createSnapshot as ReturnType<typeof vi.fn>

    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/note.md',
        filename: 'note.md',
        markdown: '# Old\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })

    // Unchanged content -> no reload
    invoke.mockResolvedValueOnce({
      pathname: '/repo/note.md',
      data: {
        pathname: '/repo/note.md',
        filename: 'note.md',
        markdown: '# Old\r\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      }
    })
    const unchangedRes = await editorStore.RELOAD_ACTIVE_TAB_FROM_DISK()
    expect(unchangedRes).toEqual({ reloaded: false, reason: 'unchanged' })

    // Dirty tab with snapshot failure -> aborts Fail-Closed without overwriting memory
    editorStore.currentFile!.isSaved = false
    editorStore.currentFile!.markdown = '# Unsaved local edit\n'
    createSnapshot.mockRejectedValueOnce(new Error('disk full'))
    invoke.mockResolvedValueOnce({
      pathname: '/repo/note.md',
      data: {
        pathname: '/repo/note.md',
        filename: 'note.md',
        markdown: '# External disk change\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      }
    })

    await expect(editorStore.RELOAD_ACTIVE_TAB_FROM_DISK()).rejects.toThrow('disk full')
    expect(editorStore.currentFile!.markdown).toBe('# Unsaved local edit\n')

    // Dirty tab with snapshot success -> saves protection snapshot then reloads
    createSnapshot.mockResolvedValueOnce({ id: 'snap-2' })
    invoke.mockResolvedValueOnce({
      pathname: '/repo/note.md',
      data: {
        pathname: '/repo/note.md',
        filename: 'note.md',
        markdown: '# External disk change\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      }
    })
    const reloadedRes = await editorStore.RELOAD_ACTIVE_TAB_FROM_DISK()
    expect(reloadedRes).toEqual({ reloaded: true })
    expect(createSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filePath: '/repo/note.md',
        content: '# Unsaved local edit\n',
        reason: 'before-external-change',
        durableFsync: true
      })
    )
    expect(editorStore.currentFile!.markdown).toBe('# External disk change\n')
    expect(editorStore.currentFile!.isSaved).toBe(true)
  })

  it('loadChange matches paths via isSamePathSync, preserves isReadOnly, and passes null muyaIndexCursor', () => {
    const editorStore = useEditorStore()
    const emitSpy = vi.spyOn(bus, 'emit')

    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: 'C:\\Repo\\Plan.md',
        filename: 'Plan.md',
        markdown: '# Before\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })

    editorStore.SET_TAB_READ_ONLY(editorStore.currentFile!.id, true)
    editorStore.currentFile!.scrollTop = 420
    editorStore.currentFile!.muyaIndexCursor = { anchor: 5, focus: 5 }

    editorStore.loadChange({
      pathname: 'c:\\repo\\plan.md',
      data: {
        pathname: 'c:\\repo\\plan.md',
        filename: 'Plan.md',
        markdown: '# After\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never
    })

    expect(editorStore.currentFile!.markdown).toBe('# After\n')
    expect(editorStore.currentFile!.isReadOnly).toBe(true)
    expect(editorStore.currentFile!.scrollTop).toBe(420)
    expect(emitSpy).toHaveBeenCalledWith(
      'file-changed',
      expect.objectContaining({
        isReload: true,
        muyaIndexCursor: null,
        scrollTop: 420
      })
    )
  })

  it('enforces openFilesReadOnlyByDefault for disk files only and blocks MARK_CONTENT_DIRTY when read-only', () => {
    const preferencesStore = usePreferencesStore()
    preferencesStore.openFilesReadOnlyByDefault = true
    const editorStore = useEditorStore()

    editorStore.NEW_UNTITLED_TAB({ selected: true })
    expect(editorStore.currentFile!.isReadOnly).toBe(false)

    // Even if forced via SET_TAB_READ_ONLY, untitled draft stays editable
    editorStore.SET_TAB_READ_ONLY(editorStore.currentFile!.id, true)
    expect(editorStore.currentFile!.isReadOnly).toBe(false)

    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/spec.md',
        filename: 'spec.md',
        markdown: '# Spec\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })

    expect(editorStore.currentFile!.isReadOnly).toBe(true)
    editorStore.MARK_CONTENT_DIRTY(editorStore.currentFile!.id)
    expect(editorStore.currentFile!.isSaved).toBe(true)
  })
})
