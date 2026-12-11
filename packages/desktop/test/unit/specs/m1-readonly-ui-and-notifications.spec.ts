import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import COMMANDS from '../../../src/common/commands/constants'
import keybindingsDarwin from '../../../src/main/keyboard/keybindingsDarwin'
import keybindingsLinux from '../../../src/main/keyboard/keybindingsLinux'
import keybindingsWindows from '../../../src/main/keyboard/keybindingsWindows'
import { useEditorStore } from '../../../src/renderer/src/store/editor'
import { usePreferencesStore } from '../../../src/renderer/src/store/preferences'

const readDesktop = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n')

describe('M1 Desktop UI wiring: Read-Only Lock, External Sync Notice, Conflict & Unlink Bars', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const ipcListeners = new Map<string, (...args: unknown[]) => void>()
    ;(window as unknown as Record<string, unknown>).electron = {
      ipcRenderer: {
        on: vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
          ipcListeners.set(channel, cb)
        }),
        send: vi.fn(),
        invoke: vi.fn().mockResolvedValue(undefined)
      }
    }
    ;(window as unknown as Record<string, unknown>).fileUtils = {
      isSamePathSync: (a?: string, b?: string) => a === b
    }
    ;(window as unknown as Record<string, unknown>).path = {
      basename: (p: string) => p.split('/').pop() ?? p
    }
  })

  it('registers View > Toggle Read-Only Mode and File > Reload from Disk across commands, menus, and keybindings', () => {
    expect(COMMANDS.VIEW_TOGGLE_READ_ONLY).toBe('view.toggle-read-only')
    expect(COMMANDS.FILE_RELOAD_FROM_DISK).toBe('file.reload-from-disk')

    expect(keybindingsDarwin.has('view.toggle-read-only')).toBe(true)
    expect(keybindingsDarwin.has('file.reload-from-disk')).toBe(true)
    expect(keybindingsWindows.has('view.toggle-read-only')).toBe(true)
    expect(keybindingsWindows.has('file.reload-from-disk')).toBe(true)
    expect(keybindingsLinux.has('view.toggle-read-only')).toBe(true)
    expect(keybindingsLinux.has('file.reload-from-disk')).toBe(true)

    const viewTemplate = readDesktop('src/main/menu/templates/view.ts')
    const fileTemplate = readDesktop('src/main/menu/templates/file.ts')
    const commandsIndex = readDesktop('src/renderer/src/commands/index.ts')
    const descriptions = readDesktop('src/renderer/src/commands/descriptions.ts')

    expect(viewTemplate).toContain('view.toggle-read-only')
    expect(viewTemplate).toContain('toggleReadOnlyMenuItem')
    expect(fileTemplate).toContain('file.reload-from-disk')
    expect(fileTemplate).toContain('reloadFromDiskMenuItem')
    expect(commandsIndex).toContain('view.toggle-read-only')
    expect(commandsIndex).toContain('file.reload-from-disk')
    expect(descriptions).toContain('view.toggle-read-only')
    expect(descriptions).toContain('file.reload-from-disk')
  })

  it('wires status bar read-only badge, read-only blocked hint, external-sync notice, tab lock badge, and multi-action notifications', () => {
    const statusBar = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const tabs = readDesktop('src/renderer/src/components/editorWithTabs/tabs.vue')
    const notifications = readDesktop('src/renderer/src/components/editorWithTabs/notifications.vue')
    const editorVue = readDesktop('src/renderer/src/components/editorWithTabs/editor.vue')
    const sourceCodeVue = readDesktop('src/renderer/src/components/editorWithTabs/sourceCode.vue')

    expect(statusBar).toContain('statusbar-readonly-toggle')
    expect(statusBar).toContain('statusbar-readonly-hint')
    expect(statusBar).toContain('statusbar-external-sync-notice')
    expect(tabs).toContain('tab-readonly-indicator')
    expect(notifications).toContain('currentNotification.actions')
    expect(editorVue).toContain('readonly-blocked')
    expect(sourceCodeVue).toContain('NOTIFY_READ_ONLY_BLOCKED')

    // Ensure no hardcoded CJK in Vue templates/scripts
    expect(statusBar).not.toMatch(/[\u4e00-\u9fff]/)
    expect(tabs).not.toMatch(/[\u4e00-\u9fff]/)
    expect(notifications).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('triggers throttled read-only blocked hint state and auto-clears external sync notice after timeout', () => {
    vi.useFakeTimers()
    try {
      const editorStore = useEditorStore()
      const tab = {
        id: 'tab-1',
        pathname: '/tmp/plan.md',
        filename: 'plan.md',
        markdown: '# Plan',
        isSaved: true,
        isReadOnly: true,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 2,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      editorStore.NOTIFY_READ_ONLY_BLOCKED()
      expect(editorStore.readOnlyBlockedHintTabId).toBe('tab-1')

      vi.advanceTimersByTime(3500)
      expect(editorStore.readOnlyBlockedHintTabId).toBeNull()

      editorStore.SHOW_EXTERNAL_SYNC_NOTICE({
        tabId: 'tab-1',
        pathname: '/tmp/plan.md',
        filename: 'plan.md',
        snapshotId: 'snap-123'
      })
      expect(editorStore.externalSyncNotice?.snapshotId).toBe('snap-123')

      vi.advanceTimersByTime(6500)
      expect(editorStore.externalSyncNotice).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('pushes multi-action dirty conflict and unlink notifications in LISTEN_FOR_FILE_CHANGE', async() => {
    vi.useFakeTimers()
    try {
      const ipcHandlers = new Map<string, (...args: unknown[]) => void>()
      ;(window as unknown as Record<string, unknown>).electron = {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
            ipcHandlers.set(channel, cb)
          }),
          send: vi.fn(),
          invoke: vi.fn().mockResolvedValue(undefined)
        }
      }
      const createSnapshot = vi.fn().mockResolvedValue({ id: 'snap-dirty-1' })
      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        createSnapshot
      }

      const prefs = usePreferencesStore()
      prefs.autoReloadOnExternalChange = true

      const editorStore = useEditorStore()
      const tab = {
        id: 'tab-dirty',
        pathname: '/tmp/specs.md',
        filename: 'specs.md',
        markdown: '# Local unsaved',
        isSaved: false,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 2,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never
      editorStore.LISTEN_FOR_FILE_CHANGE()

      const handler = ipcHandlers.get('mt::update-file')
      expect(handler).toBeTypeOf('function')

      // Dirty external change -> 3-action conflict bar
      handler?.({}, {
        type: 'change',
        change: {
          pathname: '/tmp/specs.md',
          data: {
            markdown: '# External AI update',
            filename: 'specs.md',
            encoding: { encoding: 'utf8', isBom: false },
            lineEnding: 'lf',
            adjustLineEndingOnSave: false,
            trimTrailingNewline: 2
          }
        }
      })

      await vi.advanceTimersByTimeAsync(400)

      expect(tab.notifications).toHaveLength(1)
      const conflictNote = tab.notifications[0] as { actions?: Array<{ id: string }> }
      expect(conflictNote.actions?.map((a) => a.id)).toEqual([
        'compare-diff',
        'load-disk',
        'keep-local'
      ])

      // External unlink -> 2-action unlink bar
      handler?.({}, {
        type: 'unlink',
        change: { pathname: '/tmp/specs.md' }
      })
      expect(tab.notifications).toHaveLength(1)
      const unlinkNote = tab.notifications[0] as { actions?: Array<{ id: string }> }
      expect(unlinkNote.actions?.map((a) => a.id)).toEqual([
        'save-as',
        'resave-original'
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
