import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaveFailureCode } from '@shared/types/files'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import {
  getAutosaveBannerKey,
  getSaveFailureDescriptionKey,
  normalizeSaveFailureDetail,
  resolveOpenedReadOnlyState,
  resolveReloadedReadOnlyState
} from '@/util/saveRecovery'

const DESKTOP_ROOT = path.resolve(process.cwd())
const readDesktop = (relativePath: string): string =>
  readFileSync(path.resolve(DESKTOP_ROOT, relativePath), 'utf8').replace(/\r\n/g, '\n')

const SAVE_FAILURE_CODES: SaveFailureCode[] = [
  'EACCES',
  'EPERM',
  'EROFS',
  'EBUSY',
  'ENOSPC',
  'UNKNOWN'
]

describe('BL-058 pure save-recovery & read-only resolution helpers', () => {
  it('resolves opened read-only state with OS read-only taking priority over user preferences', () => {
    expect(
      resolveOpenedReadOnlyState(
        { isFileReadOnly: true, readOnlySource: 'os-readonly', readOnlyReason: 'fs-readonly' },
        { isReadOnly: false },
        '/repo/locked.md',
        false
      )
    ).toEqual({
      isReadOnly: true,
      readOnlySource: 'os-readonly',
      readOnlyReason: 'fs-readonly'
    })

    expect(
      resolveOpenedReadOnlyState(
        { isFileReadOnly: false, readOnlySource: 'none' },
        {},
        '/repo/normal.md',
        true
      )
    ).toEqual({
      isReadOnly: true,
      readOnlySource: 'user',
      readOnlyReason: undefined
    })

    expect(
      resolveOpenedReadOnlyState(
        { isFileReadOnly: false, readOnlySource: 'none' },
        { isReadOnly: false },
        '/repo/normal.md',
        true
      )
    ).toEqual({
      isReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })
  })

  it('updates OS read-only state on reload while preserving manual user read-only', () => {
    expect(
      resolveReloadedReadOnlyState(
        { isReadOnly: true, readOnlySource: 'os-readonly', readOnlyReason: 'fs-readonly' },
        { isFileReadOnly: false, readOnlySource: 'none' }
      )
    ).toEqual({
      isReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })

    expect(
      resolveReloadedReadOnlyState(
        { isReadOnly: true, readOnlySource: 'user' },
        { isFileReadOnly: false, readOnlySource: 'none' }
      )
    ).toEqual({
      isReadOnly: true,
      readOnlySource: 'user',
      readOnlyReason: undefined
    })

    expect(
      resolveReloadedReadOnlyState(
        { isReadOnly: false, readOnlySource: 'none' },
        { isFileReadOnly: true, readOnlySource: 'os-readonly', readOnlyReason: 'dir-readonly' }
      )
    ).toEqual({
      isReadOnly: true,
      readOnlySource: 'os-readonly',
      readOnlyReason: 'dir-readonly'
    })
  })

  it('normalizes structured save failures across all 6 codes and maps i18n keys', () => {
    for (const code of SAVE_FAILURE_CODES) {
      const detail = normalizeSaveFailureDetail({ code, summary: `sanitized ${code}` }, 'raw err')
      expect(detail).toEqual({ code, summary: `sanitized ${code}` })
      expect(getSaveFailureDescriptionKey(code)).toBe(`saveFailure.reasons.${code}`)
      expect(getAutosaveBannerKey(code)).toBe(`saveFailure.autosaveBanner.${code}`)
    }

    expect(normalizeSaveFailureDetail(undefined, 'Permission denied')).toEqual({
      code: 'UNKNOWN',
      summary: 'Permission denied'
    })
    expect(normalizeSaveFailureDetail({ code: 'EINVALID', summary: '' }, 'Fallback')).toEqual({
      code: 'UNKNOWN',
      summary: 'Fallback'
    })
  })
})

describe('BL-058 store integration: OS read-only guards & zero-data-loss save recovery', () => {
  let ipcHandlers: Map<string, (...args: unknown[]) => void>
  let sendMock: ReturnType<typeof vi.fn>
  let invokeMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    ipcHandlers = new Map()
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
            ipcHandlers.set(channel, cb)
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
    vi.useRealTimers()
  })

  const openDiskTab = (overrides: Record<string, unknown> = {}) => {
    const editorStore = useEditorStore()
    editorStore.LISTEN_FOR_SET_PATHNAME()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/readonly/spec.md',
        filename: 'spec.md',
        markdown: '# Spec\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false,
        isFileReadOnly: true,
        readOnlySource: 'os-readonly',
        readOnlyReason: 'fs-readonly',
        ...overrides
      } as never,
      selected: true
    })
    return editorStore
  }

  it('marks OS read-only tab distinctly and refuses to silently unlock via toggle or SET_TAB_READ_ONLY', () => {
    const editorStore = openDiskTab()
    const tab = editorStore.currentFile!

    expect(tab.isReadOnly).toBe(true)
    expect(tab.readOnlySource).toBe('os-readonly')
    expect(tab.readOnlyReason).toBe('fs-readonly')

    // Attempting to toggle or force-unlock must keep readOnly=true and show intercept bar
    const result = editorStore.TOGGLE_ACTIVE_TAB_READ_ONLY()
    expect(result).toBe(true)
    expect(tab.isReadOnly).toBe(true)
    expect(tab.readOnlySource).toBe('os-readonly')
    expect(editorStore.readOnlyBlockedHintTabId).toBe(tab.id)

    editorStore.SET_TAB_READ_ONLY(tab.id, false)
    expect(tab.isReadOnly).toBe(true)
    expect(tab.readOnlySource).toBe('os-readonly')
  })

  it('supports explicit in-memory edit mode and clears OS read-only on Save As to writable path', () => {
    const editorStore = openDiskTab()
    const tab = editorStore.currentFile!

    editorStore.ENABLE_IN_MEMORY_EDIT_FOR_OS_READONLY(tab.id)
    expect(tab.isReadOnly).toBe(false)
    expect(tab.readOnlySource).toBe('os-readonly')
    expect(editorStore.readOnlyBlockedHintTabId).toBeNull()

    // Re-locking returns to read-only while preserving os-readonly source
    editorStore.SET_TAB_READ_ONLY(tab.id, true)
    expect(tab.isReadOnly).toBe(true)
    expect(tab.readOnlySource).toBe('os-readonly')

    // Save As succeeds -> mt::set-pathname switches path and clears OS read-only
    editorStore.FILE_SAVE_AS(tab.id)
    expect(sendMock).toHaveBeenCalledWith(
      'mt::response-file-save-as',
      tab.id,
      'spec.md',
      '/readonly/spec.md',
      '# Spec\n',
      expect.any(Object),
      '',
      expect.any(Number)
    )

    const setPathname = ipcHandlers.get('mt::set-pathname')!
    setPathname({}, {
      id: tab.id,
      pathname: '/writable/spec-copy.md',
      filename: 'spec-copy.md'
    })

    expect(tab.pathname).toBe('/writable/spec-copy.md')
    expect(tab.filename).toBe('spec-copy.md')
    expect(tab.isSaved).toBe(true)
    expect(tab.isReadOnly).toBe(false)
    expect(tab.readOnlySource).toBe('none')
    expect(tab.readOnlyReason).toBeUndefined()
  })

  it('opens recovery modal on manual save failure, preserves dirty state on cancel, and handles repeated Save As failure', () => {
    vi.useFakeTimers()
    const editorStore = openDiskTab({
      pathname: '/repo/notes.md',
      filename: 'notes.md',
      isFileReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })
    const tab = editorStore.currentFile!

    // Edit content -> dirty
    editorStore.MARK_CONTENT_DIRTY(tab.id)
    tab.markdown = '# Unsaved critical edit\n'
    expect(tab.isSaved).toBe(false)

    // Manual Ctrl+S
    editorStore.FILE_SAVE()
    vi.runAllTimers()

    expect(sendMock).toHaveBeenCalledWith(
      'mt::response-file-save',
      tab.id,
      'notes.md',
      '/repo/notes.md',
      expect.any(String),
      expect.any(Object),
      '',
      expect.any(Number)
    )

    // Main rejects with EACCES
    const saveFailureHandler = ipcHandlers.get('mt::tab-save-failure')!
    saveFailureHandler(
      {},
      tab.id,
      'EACCES: permission denied',
      undefined,
      { code: 'EACCES', summary: 'Permission denied' }
    )

    expect(tab.isSaved).toBe(false)
    expect(tab.markdown).toBe('# Unsaved critical edit\n')
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)
    expect(editorStore.saveFailureByTabId[tab.id]).toMatchObject({
      tabId: tab.id,
      code: 'EACCES',
      trigger: 'manual'
    })
    expect(editorStore.autosavePausedByTabId[tab.id]).toBeFalsy()

    // Cancel keeps dirty state and content intact
    editorStore.DISMISS_SAVE_FAILURE_MODAL(tab.id)
    expect(editorStore.activeSaveFailureModalTabId).toBeNull()
    expect(tab.isSaved).toBe(false)
    expect(tab.markdown).toBe('# Unsaved critical edit\n')

    // Save As picked another read-only path -> fails again -> modal re-opens cleanly
    editorStore.FILE_SAVE_AS(tab.id)
    saveFailureHandler(
      {},
      tab.id,
      'EROFS: read-only file system',
      undefined,
      { code: 'EROFS', summary: 'Read-only volume' }
    )
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)
    expect(editorStore.saveFailureByTabId[tab.id]?.code).toBe('EROFS')

    // Save As to writable path -> clears modal and failure record
    const setPathname = ipcHandlers.get('mt::set-pathname')!
    setPathname({}, {
      id: tab.id,
      pathname: '/writable/notes.md',
      filename: 'notes.md'
    })
    expect(editorStore.activeSaveFailureModalTabId).toBeNull()
    expect(editorStore.saveFailureByTabId[tab.id]).toBeUndefined()
    expect(tab.isSaved).toBe(true)
  })

  it('keeps tab open and dirty when closing an unsaved tab encounters save failure', () => {
    const editorStore = openDiskTab({
      pathname: '/repo/closing.md',
      filename: 'closing.md',
      isFileReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })
    const tab = editorStore.currentFile!
    tab.isSaved = false
    tab.markdown = '# Do not drop me\n'

    editorStore.CLOSE_TAB(tab)
    expect(editorStore.unsavedCloseModalState?.files.map((f) => f.id)).toEqual([tab.id])
    editorStore.RESOLVE_UNSAVED_CLOSE_MODAL('save')
    expect(sendMock).toHaveBeenCalledWith(
      'mt::save-and-close-tabs',
      expect.arrayContaining([expect.objectContaining({ id: tab.id })])
    )

    const saveFailureHandler = ipcHandlers.get('mt::tab-save-failure')!
    saveFailureHandler(
      {},
      tab.id,
      'EBUSY: resource busy',
      undefined,
      { code: 'EBUSY', summary: 'File locked' }
    )

    // Tab must stay open, dirty, with content intact, and recovery modal open
    expect(editorStore.tabs.some((t) => t.id === tab.id)).toBe(true)
    expect(tab.isSaved).toBe(false)
    expect(tab.markdown).toBe('# Do not drop me\n')
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)
  })

  it('pauses autosave on autosave failure without opening modal, shows banner state, and resumes on retry/save', () => {
    vi.useFakeTimers()
    const prefs = usePreferencesStore()
    prefs.autoSave = true
    prefs.autoSaveDelay = 50

    const editorStore = openDiskTab({
      pathname: '/repo/auto.md',
      filename: 'auto.md',
      isFileReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })
    const tab = editorStore.currentFile!

    // Trigger autosave
    sendMock.mockClear()
    const rev1 = editorStore.MARK_CONTENT_DIRTY(tab.id)
    editorStore.HANDLE_AUTO_SAVE({
      id: tab.id,
      revision: rev1,
      filename: tab.filename,
      pathname: tab.pathname,
      markdown: '# Edit 1\n',
      options: {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave,
        trimTrailingNewline: tab.trimTrailingNewline
      }
    })
    vi.advanceTimersByTime(60)
    const saveCalls1 = sendMock.mock.calls.filter((c) => c[0] === 'mt::response-file-save')
    expect(saveCalls1).toHaveLength(1)

    // Another edit queued while in-flight
    const rev2 = editorStore.MARK_CONTENT_DIRTY(tab.id)
    editorStore.HANDLE_AUTO_SAVE({
      id: tab.id,
      revision: rev2,
      filename: tab.filename,
      pathname: tab.pathname,
      markdown: '# Edit 2\n',
      options: {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave,
        trimTrailingNewline: tab.trimTrailingNewline
      }
    })

    // Autosave fails -> must NOT open modal, MUST pause autosave & cancel pending drain
    const saveFailureHandler = ipcHandlers.get('mt::tab-save-failure')!
    saveFailureHandler(
      {},
      tab.id,
      'EACCES: denied',
      rev1,
      { code: 'EACCES', summary: 'Permission denied' }
    )

    expect(editorStore.activeSaveFailureModalTabId).toBeNull()
    expect(editorStore.autosavePausedByTabId[tab.id]).toBe(true)
    expect(editorStore.saveFailureByTabId[tab.id]).toMatchObject({
      code: 'EACCES',
      trigger: 'autosave'
    })
    expect(tab.isSaved).toBe(false)

    // Subsequent edits must NOT keep spamming mt::response-file-save while paused
    sendMock.mockClear()
    const rev3 = editorStore.MARK_CONTENT_DIRTY(tab.id)
    editorStore.HANDLE_AUTO_SAVE({
      id: tab.id,
      revision: rev3,
      filename: tab.filename,
      pathname: tab.pathname,
      markdown: '# Edit 3\n',
      options: {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave,
        trimTrailingNewline: tab.trimTrailingNewline
      }
    })
    vi.advanceTimersByTime(200)
    expect(sendMock).not.toHaveBeenCalled()

    // Explicit Retry dispatches manual save and clears pause/banner upon mt::tab-saved
    editorStore.RETRY_SAVE_TAB(tab.id)
    vi.runAllTimers()
    expect(sendMock).toHaveBeenCalledWith(
      'mt::response-file-save',
      tab.id,
      'auto.md',
      '/repo/auto.md',
      expect.any(String),
      expect.any(Object),
      '',
      rev3
    )

    const tabSavedHandler = ipcHandlers.get('mt::tab-saved')!
    tabSavedHandler({}, tab.id, rev3)
    expect(editorStore.autosavePausedByTabId[tab.id]).toBeUndefined()
    expect(editorStore.saveFailureByTabId[tab.id]).toBeUndefined()
    expect(tab.isSaved).toBe(true)
  })

  it('does not trigger background autosave when OS read-only tab is in explicit in-memory edit mode', () => {
    vi.useFakeTimers()
    const prefs = usePreferencesStore()
    prefs.autoSave = true
    prefs.autoSaveDelay = 50

    const editorStore = openDiskTab()
    const tab = editorStore.currentFile!

    editorStore.ENABLE_IN_MEMORY_EDIT_FOR_OS_READONLY(tab.id)
    expect(tab.isReadOnly).toBe(false)
    expect(tab.readOnlySource).toBe('os-readonly')

    sendMock.mockClear()
    const rev = editorStore.MARK_CONTENT_DIRTY(tab.id)
    editorStore.HANDLE_AUTO_SAVE({
      id: tab.id,
      revision: rev,
      filename: tab.filename,
      pathname: tab.pathname,
      markdown: '# In-memory edit\n',
      options: {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave,
        trimTrailingNewline: tab.trimTrailingNewline
      }
    })
    vi.advanceTimersByTime(200)

    expect(sendMock).not.toHaveBeenCalled()
    expect(tab.isSaved).toBe(false)
    expect(editorStore.saveFailureByTabId[tab.id]).toBeUndefined()

    // Explicit manual save / Save As still work
    editorStore.FILE_SAVE(tab.id)
    vi.runAllTimers()
    expect(sendMock).toHaveBeenCalledWith(
      'mt::response-file-save',
      tab.id,
      'spec.md',
      '/readonly/spec.md',
      expect.any(String),
      expect.any(Object),
      '',
      rev
    )
  })

  it('preserves a queued manual save when an in-flight autosave fails', () => {
    vi.useFakeTimers()
    const prefs = usePreferencesStore()
    prefs.autoSave = true
    prefs.autoSaveDelay = 50

    const editorStore = openDiskTab({
      pathname: '/repo/race.md',
      filename: 'race.md',
      isFileReadOnly: false,
      readOnlySource: 'none',
      readOnlyReason: undefined
    })
    const tab = editorStore.currentFile!

    sendMock.mockClear()
    const rev1 = editorStore.MARK_CONTENT_DIRTY(tab.id)
    editorStore.HANDLE_AUTO_SAVE({
      id: tab.id,
      revision: rev1,
      filename: tab.filename,
      pathname: tab.pathname,
      markdown: '# Autosave rev\n',
      options: {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding,
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave,
        trimTrailingNewline: tab.trimTrailingNewline
      }
    })
    vi.advanceTimersByTime(60)
    expect(sendMock.mock.calls.filter((c) => c[0] === 'mt::response-file-save')).toHaveLength(1)

    // User triggers manual Ctrl/Cmd+S while rev1 autosave is still in flight
    const rev2 = editorStore.MARK_CONTENT_DIRTY(tab.id)
    tab.markdown = '# Manual save rev\n'
    editorStore.FILE_SAVE(tab.id)

    const saveFailureHandler = ipcHandlers.get('mt::tab-save-failure')!
    saveFailureHandler(
      {},
      tab.id,
      'EACCES: permission denied',
      rev1,
      { code: 'EACCES', summary: 'Permission denied' }
    )

    const saveCalls = sendMock.mock.calls.filter((c) => c[0] === 'mt::response-file-save')
    expect(saveCalls).toHaveLength(2)
    expect(saveCalls[1][7]).toBe(rev2)
  })

  it('updates OS read-only state on RELOAD_ACTIVE_TAB_FROM_DISK even when markdown content is unchanged', async() => {
    const editorStore = openDiskTab({
      pathname: '/repo/recovered.md',
      filename: 'recovered.md',
      markdown: '# Same\n',
      isFileReadOnly: true,
      readOnlySource: 'os-readonly',
      readOnlyReason: 'fs-readonly'
    })
    const tab = editorStore.currentFile!
    expect(tab.isReadOnly).toBe(true)

    invokeMock.mockResolvedValueOnce({
      pathname: '/repo/recovered.md',
      data: {
        pathname: '/repo/recovered.md',
        filename: 'recovered.md',
        markdown: '# Same\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false,
        isFileReadOnly: false,
        readOnlySource: 'none'
      }
    })

    const res = await editorStore.RELOAD_ACTIVE_TAB_FROM_DISK()
    expect(res).toEqual({ reloaded: false, reason: 'unchanged' })
    expect(tab.isReadOnly).toBe(false)
    expect(tab.readOnlySource).toBe('none')
    expect(tab.readOnlyReason).toBeUndefined()
  })
})

describe('BL-058 UI components, safety boundaries, and 10-language i18n completeness', () => {
  it('wires status bar OS read-only badge, top intercept bar, inline autosave banner, and recovery modal without hardcoded CJK or privilege escalation', () => {
    const statusBar = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const tabs = readDesktop('src/renderer/src/components/editorWithTabs/tabs.vue')
    const editorWithTabs = readDesktop('src/renderer/src/components/editorWithTabs/index.vue')
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const modal = readDesktop('src/renderer/src/components/editorWithTabs/SaveFailureRecoveryModal.vue')
    const saveRecoveryTs = readDesktop('src/renderer/src/util/saveRecovery.ts')

    expect(statusBar).toContain('is-os-readonly')
    expect(statusBar).toContain('statusbar-readonly-hint')
    expect(statusBar).not.toContain('os-ro-intercept-bar')
    expect(statusBar).toContain('statusbar-save-error-pill')
    expect(tabs).toContain('os-readonly')
    expect(editorWithTabs).not.toContain('AutosaveFailureBanner')
    expect(editorWithTabs).toContain('autosave-failure-banner')
    expect(editorWithTabs).toContain('autosave-banner-save-as-btn')
    expect(editorWithTabs).toContain('autosave-banner-retry-btn')
    expect(editorWithTabs).toContain('.as-fail')
    expect(editorWithTabs).toContain('os-ro-intercept-bar')
    expect(editorWithTabs).toContain('os-readonly-intercept-bar')
    expect(editorWithTabs).toContain('os-readonly-save-as-btn')
    expect(editorWithTabs).toContain('os-readonly-edit-memory-btn')
    expect(appVue).toContain('SaveFailureRecoveryModal')
    expect(modal).toContain('<InkModal')
    expect(modal).toContain('save-failure-recovery-modal')
    expect(modal).toContain('autofocus')
    expect(modal).toContain('ui-monospace')
    expect(modal).toContain('flex-wrap: wrap')
    expect(modal).toContain('save-failure-save-as-btn')
    expect(modal).toContain('save-failure-retry-btn')
    expect(modal).toContain('save-failure-cancel-btn')

    // Zero hardcoded CJK and zero privilege escalation / chmod / attrib calls
    for (const source of [statusBar, tabs, modal, saveRecoveryTs]) {
      expect(source).not.toMatch(/[\u4e00-\u9fff]/)
      expect(source).not.toMatch(/\b(chmod|attrib|sudo|runas)\b/i)
    }
  })

  it('provides all BL-058 i18n keys across all 10 supported locale files', () => {
    const localesDir = path.resolve(DESKTOP_ROOT, 'static/locales')
    const localeFiles = readdirSync(localesDir).filter(
      (f) => f.endsWith('.json') && !f.endsWith('.min.json')
    )
    expect(localeFiles).toHaveLength(10)

    const requiredStatusKeys = [
      'osReadOnlyBadge',
      'osReadOnlyTooltip',
      'osReadOnlyTabTooltip',
      'osReadOnlyBlockedMsg',
      'saveAsCopy',
      'editInMemory',
      'osReadOnlyInMemoryBadge',
      'osReadOnlyInMemoryTooltip',
      'saveBlockedBadge'
    ]
    const requiredSaveFailureKeys = [
      'modalTitle',
      'safetyNote',
      'saveAs',
      'retry',
      'cancelKeepDirty',
      'autosaveBannerSub'
    ]

    for (const file of localeFiles) {
      const json = JSON.parse(readFileSync(path.join(localesDir, file), 'utf8')) as {
        statusBar?: Record<string, unknown>
        saveFailure?: {
          reasons?: Record<string, unknown>
          autosaveBanner?: Record<string, unknown>
          [key: string]: unknown
        }
      }

      for (const key of requiredStatusKeys) {
        expect(typeof json.statusBar?.[key], `${file} statusBar.${key}`).toBe('string')
        expect(String(json.statusBar?.[key]).length, `${file} statusBar.${key}`).toBeGreaterThan(0)
      }

      for (const key of requiredSaveFailureKeys) {
        expect(typeof json.saveFailure?.[key], `${file} saveFailure.${key}`).toBe('string')
        expect(String(json.saveFailure?.[key]).length, `${file} saveFailure.${key}`).toBeGreaterThan(0)
      }

      for (const code of SAVE_FAILURE_CODES) {
        expect(
          typeof json.saveFailure?.reasons?.[code],
          `${file} saveFailure.reasons.${code}`
        ).toBe('string')
        expect(
          typeof json.saveFailure?.autosaveBanner?.[code],
          `${file} saveFailure.autosaveBanner.${code}`
        ).toBe('string')
      }
    }
  })
})
