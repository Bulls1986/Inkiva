import path from 'node:path'
import fs from 'node:fs'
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

  it('applies openFilesReadOnlyByDefault from mt::bootstrap-editor to early CLI mt::open-new-tab before mt::user-preference', () => {
    const electron = window.electron as unknown as Record<string, unknown>
    const prevProcess = electron.process
    electron.process = { platform: 'darwin', env: { INKIVA_VERSION: '1.0.0' } }
    try {
      const preferencesStore = usePreferencesStore()
      expect(preferencesStore.openFilesReadOnlyByDefault).toBe(false)
      const editorStore = useEditorStore()
      const onMock = window.electron.ipcRenderer.on as ReturnType<typeof vi.fn>
      const listeners = new Map<string, (...args: unknown[]) => void>()
      onMock.mockImplementation((channel: string, cb: (...args: unknown[]) => void) => {
        listeners.set(channel, cb)
      })

      editorStore.LISTEN_FOR_BOOTSTRAP_WINDOW()
      editorStore.LISTEN_FOR_NEW_TAB()

      listeners.get('mt::bootstrap-editor')?.({}, {
        addBlankTab: false,
        markdownList: [],
        lineEnding: 'lf',
        restoreLayoutState: false,
        sideBarVisibility: true,
        pinOutlineRight: false,
        tabBarVisibility: true,
        statusBarVisibility: true,
        sourceCodeModeEnabled: false,
        openFilesReadOnlyByDefault: true
      })

      expect(preferencesStore.openFilesReadOnlyByDefault).toBe(true)

      listeners.get('mt::open-new-tab')?.(
        {},
        {
          pathname: '/repo/cli-opened.md',
          filename: 'cli-opened.md',
          markdown: '# CLI\n',
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          trimTrailingNewline: 2,
          adjustLineEndingOnSave: false,
          isMixedLineEndings: false
        },
        {},
        true
      )

      expect(editorStore.currentFile?.pathname).toBe('/repo/cli-opened.md')
      expect(editorStore.currentFile?.isReadOnly).toBe(true)
      expect(editorStore.currentFile?.readOnlySource).toBe('user')
    } finally {
      electron.process = prevProcess
    }
  })

  it('skips external-sync snapshot on dirty conflict, fails closed on conflict reload snapshot error, and cancels debounce on manual reload', async() => {
    vi.useFakeTimers()
    try {
      const editorStore = useEditorStore()
      const createSnapshot = window.documentIntelligence!.createSnapshot as ReturnType<typeof vi.fn>
      const invoke = window.electron.ipcRenderer.invoke as ReturnType<typeof vi.fn>
      const onMock = window.electron.ipcRenderer.on as ReturnType<typeof vi.fn>

      editorStore.NEW_TAB_WITH_CONTENT({
        markdownDocument: {
          pathname: '/repo/dirty.md',
          filename: 'dirty.md',
          markdown: '# Initial\n',
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          trimTrailingNewline: 2,
          adjustLineEndingOnSave: false,
          isMixedLineEndings: false
        } as never,
        selected: true
      })
      editorStore.currentFile!.isSaved = false
      editorStore.currentFile!.markdown = '# Unsaved local\n'

      const notifySpy = vi.spyOn(editorStore, 'pushTabNotification')
      editorStore.LISTEN_FOR_FILE_CHANGE()
      const updateHandler = onMock.mock.calls.find((c) => c[0] === 'mt::update-file')![1] as (
        e: unknown,
        payload: unknown
      ) => void

      updateHandler(null, {
        type: 'change',
        change: {
          pathname: '/repo/dirty.md',
          data: {
            pathname: '/repo/dirty.md',
            filename: 'dirty.md',
            markdown: '# External\n',
            encoding: { encoding: 'utf8', isBom: false },
            lineEnding: 'lf',
            trimTrailingNewline: 2,
            adjustLineEndingOnSave: false,
            isMixedLineEndings: false
          }
        }
      })

      await vi.advanceTimersByTimeAsync(350)
      // Dirty tab conflict must NOT create a premature external-sync snapshot
      expect(createSnapshot).not.toHaveBeenCalled()
      expect(notifySpy).toHaveBeenCalledTimes(1)

      // Conflict banner action must fail closed if snapshot fails
      createSnapshot.mockRejectedValueOnce(new Error('snapshot failed'))
      const banner = notifySpy.mock.calls[0][0]
      await banner.action?.(true)
      expect(editorStore.currentFile!.markdown).toBe('# Unsaved local\n')

      // Manual RELOAD_ACTIVE_TAB_FROM_DISK cancels any pending 350ms debounce timer
      editorStore.currentFile!.isSaved = true
      editorStore.currentFile!.markdown = '# Clean\n'
      updateHandler(null, {
        type: 'change',
        change: {
          pathname: '/repo/dirty.md',
          data: {
            pathname: '/repo/dirty.md',
            filename: 'dirty.md',
            markdown: '# Stale Debounced\n',
            encoding: { encoding: 'utf8', isBom: false },
            lineEnding: 'lf',
            trimTrailingNewline: 2,
            adjustLineEndingOnSave: false,
            isMixedLineEndings: false
          }
        }
      })
      invoke.mockResolvedValueOnce({
        pathname: '/repo/dirty.md',
        data: {
          pathname: '/repo/dirty.md',
          filename: 'dirty.md',
          markdown: '# Fresh Manual\n',
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          trimTrailingNewline: 2,
          adjustLineEndingOnSave: false,
          isMixedLineEndings: false
        }
      })
      await editorStore.RELOAD_ACTIVE_TAB_FROM_DISK()
      await vi.advanceTimersByTimeAsync(400)
      expect(editorStore.currentFile!.markdown).toBe('# Fresh Manual\n')
    } finally {
      vi.useRealTimers()
    }
  })

  it('editor.vue syncs currentFile.isReadOnly toggles into editorHostPort.setOptions({ readOnly })', () => {
    const editorVuePath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = fs.readFileSync(editorVuePath, 'utf8')
    const watcherMatch = src.match(
      /watch\(\s*\(\)\s*=>\s*Boolean\(currentFile\.value\?\.isReadOnly\),\s*\(([^)]*)\)\s*=>\s*\{([\s\S]*?)\r?\n\s*\}\r?\n\)/
    )
    expect(watcherMatch).not.toBeNull()
    expect(watcherMatch?.[2] ?? '').toContain('editorHostPort.value?.setOptions({ readOnly })')
  })
})
