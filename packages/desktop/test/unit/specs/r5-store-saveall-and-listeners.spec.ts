import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bus from '@/bus'
import notice from '@/services/notification'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

describe('R5-PR5 store guards (ASK_FOR_SAVE_ALL, closed-tab durability, preferences listeners)', () => {
  let ipcListeners: Map<string, Set<(...args: unknown[]) => void>>
  let sendMock: ReturnType<typeof vi.fn>
  let invokeMock: ReturnType<typeof vi.fn>

  const emitIpc = (channel: string, ...args: unknown[]) => {
    const handlers = ipcListeners.get(channel)
    if (!handlers) return
    for (const handler of [...handlers]) {
      handler({}, ...args)
    }
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    ipcListeners = new Map()
    sendMock = vi.fn()
    invokeMock = vi.fn().mockResolvedValue(undefined)
    const g = globalThis as unknown as { window?: Record<string, unknown> }
    g.window = {
      ...(g.window ?? {}),
      fileUtils: {
        isSamePathSync: (a?: string, b?: string) => (a ?? '') === (b ?? '')
      },
      path,
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
            let set = ipcListeners.get(channel)
            if (!set) {
              set = new Set()
              ipcListeners.set(channel, set)
            }
            set.add(cb)
            return () => {
              set?.delete(cb)
            }
          }),
          send: sendMock,
          invoke: invokeMock
        }
      },
      inkiva: {
        env: { windowId: 1 }
      }
    }
  })

  afterEach(() => {
    bus.all.clear()
    vi.restoreAllMocks()
  })

  const openDiskTab = (overrides: Record<string, unknown> = {}) => {
    const editorStore = useEditorStore()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/doc.md',
        filename: 'doc.md',
        markdown: '# Hello\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false,
        isFileReadOnly: false,
        readOnlySource: 'none',
        ...overrides
      } as never,
      selected: true
    })
    return editorStore
  }

  it('R5-5-2: ASK_FOR_SAVE_ALL flushes active editor first and skips already-saved empty files', () => {
    const editorStore = openDiskTab({
      pathname: '/repo/empty.md',
      filename: 'empty.md',
      markdown: ''
    })
    const emptyTab = editorStore.tabs[0]
    expect(emptyTab.isSaved).toBe(true)

    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/dirty.md',
        filename: 'dirty.md',
        markdown: 'old',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false,
        isFileReadOnly: false,
        readOnlySource: 'none'
      } as never,
      selected: true
    })
    const dirtyTab = editorStore.tabs[1]
    dirtyTab.isSaved = false

    const flushOrder: string[] = []
    bus.on('flush-active-editor-for-save', () => {
      flushOrder.push('flushed')
      dirtyTab.markdown = 'latest-from-debounce'
    })

    sendMock.mockImplementation((channel: string) => {
      if (channel === 'mt::save-tabs') flushOrder.push('sent')
    })

    editorStore.ASK_FOR_SAVE_ALL(false)

    expect(flushOrder).toEqual(['flushed', 'sent'])
    const saveCall = sendMock.mock.calls.find(([ch]) => ch === 'mt::save-tabs')
    expect(saveCall).toBeDefined()
    const unsavedFiles = (saveCall?.[1] ?? []) as Array<{ id: string; markdown: string }>
    expect(unsavedFiles.map((f) => f.id)).toEqual([dirtyTab.id])
    expect(unsavedFiles[0].markdown).toBe('latest-from-debounce')
  })

  it('R5-5-4: mt::tab-saved and mt::tab-save-failure do not recreate durability entries for closed tabs', () => {
    const notifySpy = vi.spyOn(notice, 'notify').mockImplementation(() => ({ close: vi.fn() }) as never)
    const editorStore = openDiskTab()
    editorStore.LISTEN_FOR_SET_PATHNAME()
    const closedTabId = editorStore.tabs[0].id

    editorStore.CLOSE_TABS([closedTabId])
    expect(editorStore.tabs.find((t) => t.id === closedTabId)).toBeUndefined()
    expect(editorStore.durabilityByTabId[closedTabId]).toBeUndefined()

    emitIpc('mt::tab-saved', closedTabId, 1)
    expect(editorStore.durabilityByTabId[closedTabId]).toBeUndefined()

    emitIpc('mt::tab-save-failure', closedTabId, 'disk full', 2, { code: 'ENOSPC' })
    expect(editorStore.durabilityByTabId[closedTabId]).toBeUndefined()
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })

  it('R5-5-5: preferences listener actions replace prior handlers instead of stacking duplicates', () => {
    const preferencesStore = usePreferencesStore()

    preferencesStore.ASK_FOR_USER_PREFERENCE()
    preferencesStore.ASK_FOR_USER_PREFERENCE()
    expect(ipcListeners.get('mt::user-preference')?.size).toBe(1)

    const setPrefSpy = vi.spyOn(preferencesStore, 'SET_USER_PREFERENCE')
    emitIpc('mt::user-preference', { fontSize: 20 })
    expect(setPrefSpy).toHaveBeenCalledTimes(1)

    preferencesStore.LISTEN_FOR_VIEW()
    preferencesStore.LISTEN_FOR_VIEW()
    expect(ipcListeners.get('mt::show-command-palette')?.size).toBe(1)
    expect(ipcListeners.get('mt::toggle-view-mode-entry')?.size).toBe(1)

    const paletteSpy = vi.fn()
    bus.on('show-command-palette', paletteSpy)
    emitIpc('mt::show-command-palette')
    expect(paletteSpy).toHaveBeenCalledTimes(1)

    preferencesStore.LISTEN_TOGGLE_VIEW()
    preferencesStore.LISTEN_TOGGLE_VIEW()
    const initialFocus = preferencesStore.focus
    bus.emit('view:toggle-view-entry', 'focus')
    // If stacked twice, toggling twice would flip back to initialFocus.
    expect(preferencesStore.focus).toBe(!initialFocus)
  })
})
