import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  shell: { openPath: vi.fn() }
}))
vi.mock('@hfelix/electron-localshortcut', () => ({
  electronLocalshortcut: {
    register: vi.fn(),
    unregister: vi.fn(),
    setKeyboardLayout: vi.fn()
  },
  isValidElectronAccelerator: (acc: string) => typeof acc === 'string' && acc.length > 0
}))
vi.mock('native-keymap', () => ({
  getCurrentKeyboardLayout: vi.fn(() => ({})),
  getKeyMap: vi.fn(() => ({})),
  onDidChangeKeyboardLayout: vi.fn()
}))

import COMMANDS from 'common/commands/constants'
import Keybindings from 'main_renderer/keyboard/shortcutHandler'
import keybindingsWindows from 'main_renderer/keyboard/keybindingsWindows'
import keybindingsLinux from 'main_renderer/keyboard/keybindingsLinux'
import keybindingsDarwin from 'main_renderer/keyboard/keybindingsDarwin'
import schema from 'main_renderer/preferences/schema.json'
import * as tabsWorkflow from '@/store/tabsWorkflow'
import * as tabDrag from '@/components/editorWithTabs/tabDrag'

describe('BL-025 tabs efficiency base (25a / 25b / 25c)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('25a: assigns Ctrl/Cmd+Shift+T to file.reopen-closed-tab and migrates paragraph.table to Ctrl/Cmd+Alt+T without overwriting user keybindings', () => {
    expect((COMMANDS as Record<string, string>).FILE_REOPEN_CLOSED_TAB).toBe('file.reopen-closed-tab')
    expect(keybindingsWindows.get('file.reopen-closed-tab')).toBe('Ctrl+Shift+T')
    expect(keybindingsWindows.get('paragraph.table')).toBe('Ctrl+Alt+T')
    expect(keybindingsLinux.get('file.reopen-closed-tab')).toBe('Ctrl+Shift+T')
    expect(keybindingsLinux.get('paragraph.table')).toBe('Ctrl+Alt+T')
    expect(keybindingsDarwin.get('file.reopen-closed-tab')).toBe('Command+Shift+T')
    expect(keybindingsDarwin.get('paragraph.table')).toBe('Command+Option+T')

    const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-kb-'))
    tempDirs.push(userDataPath)
    fs.writeFileSync(
      path.join(userDataPath, 'keybindings.json'),
      JSON.stringify({
        'paragraph.table': 'Ctrl+Alt+9',
        'view.toggle-toc': 'Ctrl+Shift+T'
      }),
      'utf8'
    )

    const kb = new Keybindings(
      { has: () => true, execute: vi.fn() } as never,
      { paths: { userDataPath }, isDevMode: false } as never,
      'marktext'
    )

    expect(kb.getAccelerator('paragraph.table')).toBe('Ctrl+Alt+9')
    expect(kb.getAccelerator('view.toggle-toc')).toBe('Ctrl+Shift+T')
    expect(kb.getAccelerator('file.reopen-closed-tab')).toBeNull()
  })

  it('25a: caps closedTabs at 20 and filters untitled blank tabs', () => {
    const workflow = tabsWorkflow as unknown as {
      MAX_CLOSED_TABS?: number
      shouldRecordClosedTab?: (tab: { pathname?: string }) => boolean
    }
    expect(workflow.MAX_CLOSED_TABS).toBe(20)
    expect(workflow.shouldRecordClosedTab?.({ pathname: '' })).toBe(false)
    expect(workflow.shouldRecordClosedTab?.({ pathname: '/repo/README.md' })).toBe(true)
  })

  it('25b: defines three-state open policy preferences and enforces dirty-tab protection + insertion position', () => {
    const typedSchema = schema as unknown as Record<string, { enum?: string[]; default?: unknown }>
    expect(typedSchema.sidebarOpenMode?.enum).toEqual(['newTab', 'replaceCurrent'])
    expect(typedSchema.sidebarOpenMode?.default).toBe('newTab')
    expect(typedSchema.externalOpenMode?.enum).toEqual(['currentWindowTab', 'newWindow'])
    expect(typedSchema.externalOpenMode?.default).toBe('currentWindowTab')
    expect(typedSchema.newTabPosition?.enum).toEqual(['rightOfCurrent', 'end'])
    expect(typedSchema.newTabPosition?.default).toBe('end')

    const workflow = tabsWorkflow as unknown as {
      migrateOpenPolicyPreferences?: (prefs: Record<string, unknown>) => Record<string, unknown>
      resolveSidebarOpenAction?: (input: {
        mode: 'newTab' | 'replaceCurrent'
        currentFile: { id: string; isSaved: boolean; pathname: string } | null
        targetPathname: string
        existingTabs: Array<{ id: string; pathname: string }>
      }) => { action: string; tabId?: string }
      insertTabByPosition?: <T extends { id: string }>(
        tabs: readonly T[],
        newTab: T,
        currentTabId: string | null,
        position: 'rightOfCurrent' | 'end'
      ) => T[]
    }

    expect(workflow.migrateOpenPolicyPreferences?.({ openFilesInNewWindow: true })).toMatchObject({
      openFilesInNewWindow: true,
      externalOpenMode: 'newWindow'
    })

    // Dirty current tab in replaceCurrent mode MUST downgrade to openNewTab
    expect(
      workflow.resolveSidebarOpenAction?.({
        mode: 'replaceCurrent',
        currentFile: { id: 'a', isSaved: false, pathname: '/repo/a.md' },
        targetPathname: '/repo/b.md',
        existingTabs: [{ id: 'a', pathname: '/repo/a.md' }]
      })
    ).toEqual({ action: 'openNewTab' })

    // Clean current tab in replaceCurrent mode replaces current tab
    expect(
      workflow.resolveSidebarOpenAction?.({
        mode: 'replaceCurrent',
        currentFile: { id: 'a', isSaved: true, pathname: '/repo/a.md' },
        targetPathname: '/repo/b.md',
        existingTabs: [{ id: 'a', pathname: '/repo/a.md' }]
      })
    ).toEqual({ action: 'replaceCurrent', tabId: 'a' })

    const baseTabs = [{ id: 't1' }, { id: 't2' }, { id: 't3' }]
    expect(workflow.insertTabByPosition?.(baseTabs, { id: 't4' }, 't1', 'rightOfCurrent')).toEqual([
      { id: 't1' },
      { id: 't4' },
      { id: 't2' },
      { id: 't3' }
    ])
    expect(workflow.insertTabByPosition?.(baseTabs, { id: 't4' }, 't1', 'end')).toEqual([
      { id: 't1' },
      { id: 't2' },
      { id: 't3' },
      { id: 't4' }
    ])
  })

  it('25c: evaluates right-25% split drop zone and maps strictly to read-only split-right preview', () => {
    const drag = tabDrag as unknown as {
      evaluateTabSplitDropZone?: (input: {
        clientX: number
        containerRect: { left: number; right: number; width: number }
        windowWidth: number
        tabCount: number
        draggedId: string | null
      }) => { canSplit: boolean; target: string | null; splitTabId: string | null }
      resolveTabDropAction?: (input: {
        zone: { canSplit: boolean; target: string | null; splitTabId: string | null }
        isEscPressed: boolean
      }) => { type: string; layoutPatch: { splitEditor: boolean; splitTabId: string } } | null
    }

    const zoneOk = drag.evaluateTabSplitDropZone?.({
      clientX: 850,
      containerRect: { left: 200, right: 1000, width: 800 },
      windowWidth: 1200,
      tabCount: 2,
      draggedId: 'tab-2'
    })
    expect(zoneOk).toEqual({ canSplit: true, target: 'right-preview', splitTabId: 'tab-2' })

    // Narrow window (< 900px) disables split drop zone
    expect(
      drag.evaluateTabSplitDropZone?.({
        clientX: 850,
        containerRect: { left: 200, right: 1000, width: 800 },
        windowWidth: 899,
        tabCount: 2,
        draggedId: 'tab-2'
      })?.canSplit
    ).toBe(false)

    // Single tab disables split drop zone
    expect(
      drag.evaluateTabSplitDropZone?.({
        clientX: 850,
        containerRect: { left: 200, right: 1000, width: 800 },
        windowWidth: 1200,
        tabCount: 1,
        draggedId: 'tab-1'
      })?.canSplit
    ).toBe(false)

    // Esc cancels drop
    expect(drag.resolveTabDropAction?.({ zone: zoneOk!, isEscPressed: true })).toBeNull()
    expect(drag.resolveTabDropAction?.({ zone: zoneOk!, isEscPressed: false })).toEqual({
      type: 'split-right-preview',
      layoutPatch: { splitEditor: true, splitTabId: 'tab-2' }
    })
  })
})
