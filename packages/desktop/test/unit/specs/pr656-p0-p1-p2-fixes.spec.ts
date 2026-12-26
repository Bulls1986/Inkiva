import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, type Component } from 'vue'
import * as vueRuntime from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const mocks = vi.hoisted(() => {
  const mainListeners = new Map<string, (...args: unknown[]) => unknown>()
  const emitSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const showMessageBoxSpy = vi.fn()
  const windows = new Map<
    number,
    {
      id: number
      destroyed: boolean
      sent: Array<unknown[]>
      win: {
        id: number
        isDestroyed: () => boolean
        webContents: {
          id: number
          __winId: number
          isDestroyed: () => boolean
          once: () => void
          removeListener: () => void
          getURL: () => string
          send: (...args: unknown[]) => void
        }
      }
    }
  >()
  const createWin = (id: number) => {
    const ctx = {
      id,
      destroyed: false,
      sent: [] as Array<unknown[]>,
      win: {
        id,
        isDestroyed: () => ctx.destroyed,
        webContents: {
          id,
          __winId: id,
          isDestroyed: () => ctx.destroyed,
          once: () => {},
          removeListener: () => {},
          getURL: () => '',
          send: (...args: unknown[]) => {
            ctx.sent.push(args)
          }
        }
      }
    }
    windows.set(id, ctx)
    return ctx
  }
  return {
    mainListeners,
    emitSpy,
    showSaveDialogSpy,
    showMessageBoxSpy,
    windows,
    createWin
  }
})

vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))
vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', on: vi.fn() },
  BrowserWindow: {
    fromWebContents: (wc?: { __winId?: number }) =>
      wc?.__winId !== undefined ? mocks.windows.get(wc.__winId)?.win ?? null : null,
    getAllWindows: () => [...mocks.windows.values()].map((w) => w.win)
  },
  dialog: {
    showSaveDialog: mocks.showSaveDialogSpy,
    showMessageBox: mocks.showMessageBoxSpy,
    showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] }))
  },
  shell: {},
  ipcMain: {
    on: (ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.mainListeners.set(ch, fn)
    },
    emit: mocks.emitSpy,
    handle: vi.fn()
  }
}))
vi.mock('main_renderer/menu/actions/inkiva', () => ({ userSetting: vi.fn() }))
vi.mock('main_renderer/menu/actions/view', () => ({ showTabBar: vi.fn() }))
vi.mock('main_renderer/utils', () => ({
  getPath: vi.fn(() => '/tmp'),
  getRecommendTitleFromMarkdownString: vi.fn(() => 'Draft')
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))

import {
  getDocumentFileCommitVersion,
  issueDocumentWriteWindowGeneration,
  retireDocumentWriteWindow
} from 'main_renderer/filesystem'
import { loadMarkdownFile } from 'main_renderer/filesystem/markdown'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import {
  assetsRenameRecoveryState,
  closeAssetsRenameRecoveryModal,
  openAssetsRenameRecoveryModal
} from '@/services/assetsRenameRecovery'

await import('main_renderer/menu/actions/file')

const sha256 = (textOrBuf: string | Buffer): string =>
  createHash('sha256').update(textOrBuf).digest('hex')

const saveOpts = {
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf' as const,
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 2
}

const loadSfc = async(
  relPath: string,
  id: string,
  extraMocks: Record<string, unknown> = {}
): Promise<Component> => {
  const desktopRoot = path.resolve(process.cwd())
  const fullPath = path.resolve(desktopRoot, 'src/renderer/src', relPath)
  const raw = readFileSync(fullPath, 'utf8')
  const focusTrapMod = await import('@/composables/useFocusTrap')
  const { descriptor } = parse(raw)
  const compiled = compileScript(descriptor, { id, inlineTemplate: true })
  const js = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  const mod = { exports: {} as { default?: Component } }
  const localRequire = (specifier: string): unknown => {
    if (specifier in extraMocks) return extraMocks[specifier]
    if (specifier === 'vue') return vueRuntime
    if (specifier === '@/composables/useFocusTrap') return focusTrapMod
    throw new Error(`Unexpected import in ${relPath}: ${specifier}`)
  }
  // eslint-disable-next-line no-new-func
  const run = new Function('require', 'exports', 'module', js) as (
    req: (specifier: string) => unknown,
    exp: object,
    m: object
  ) => void
  run(localRequire, mod.exports, mod)
  if (!mod.exports.default) throw new Error(`Failed to compile ${relPath}`)
  return mod.exports.default
}

describe('PR #656 P0/P1/P2 fixes', () => {
  let ipcHandlers: Map<string, (...args: unknown[]) => void>
  let sendMock: ReturnType<typeof vi.fn>
  let invokeMock: ReturnType<typeof vi.fn>
  const tempDirs: string[] = []
  const cleanups: Array<() => void> = []

  const makeDir = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-p0p1p2-'))
    tempDirs.push(dir)
    return dir
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.windows.clear()
    mocks.showSaveDialogSpy.mockReset().mockResolvedValue({ canceled: true, filePath: undefined })
    retireDocumentWriteWindow(301)
    ipcHandlers = new Map()
    sendMock = vi.fn()
    invokeMock = vi.fn().mockResolvedValue(undefined)
    const g = globalThis as unknown as { window?: Record<string, unknown> }
    const existingGetComputedStyle =
      typeof g.window?.getComputedStyle === 'function'
        ? (g.window.getComputedStyle as (...args: unknown[]) => unknown).bind(g.window)
        : () => ({ display: 'inline-block', visibility: 'visible' })
    g.window = {
      ...(g.window ?? {}),
      getComputedStyle: existingGetComputedStyle,
      fileUtils: {
        isSamePathSync: (a?: string, b?: string) => (a ?? '') === (b ?? ''),
        hasMarkdownExtension: (p?: string) => Boolean(p && /\.(md|markdown)$/i.test(p))
      },
      path,
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
            ipcHandlers.set(channel, cb)
          }),
          send: sendMock,
          invoke: invokeMock
        },
        shell: { showItemInFolder: vi.fn() },
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
      },
      inkiva: { env: { windowId: 301 } }
    }
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    document.body.innerHTML = ''
    closeAssetsRenameRecoveryModal()
    retireDocumentWriteWindow(301)
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
    vi.useRealTimers()
  })

  it('P0-A: manual FILE_SAVE while in CONFLICT_EXTERNAL or CONFLICT_OTHER_WINDOW is strictly blocked (fail-closed) and re-opens modal', () => {
    vi.useFakeTimers()
    const prefs = usePreferencesStore()
    prefs.autoSave = true
    prefs.autoSaveDelay = 500
    const editorStore = useEditorStore()
    editorStore.LISTEN_FOR_SET_PATHNAME()
    editorStore.LISTEN_FOR_FILE_CHANGE()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/ext.md',
        filename: 'ext.md',
        markdown: '# Original\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })
    const tab = editorStore.currentFile!
    editorStore.MARK_CONTENT_DIRTY(tab.id)
    tab.markdown = '# Local edits\n'

    // Simulate external change entering CONFLICT_EXTERNAL state (banner visible, modal closed).
    editorStore.saveFailureByTabId[tab.id] = {
      tabId: tab.id,
      pathname: tab.pathname,
      filename: tab.filename,
      code: 'CONFLICT_EXTERNAL',
      summary: 'This file was updated externally on disk.',
      trigger: 'autosave',
      revision: 1
    }
    editorStore.autosavePausedByTabId[tab.id] = true
    editorStore.activeSaveFailureModalTabId = null
    sendMock.mockClear()

    // Pressing Ctrl/Cmd+S must NOT send mt::response-file-save, must keep conflict & paused autosave, and open modal.
    editorStore.FILE_SAVE(tab.id)
    vi.runAllTimers()
    expect(sendMock.mock.calls.some(([ch]) => ch === 'mt::response-file-save')).toBe(false)
    expect(tab.isSaved).toBe(false)
    expect(editorStore.saveFailureByTabId[tab.id]?.code).toBe('CONFLICT_EXTERNAL')
    expect(editorStore.autosavePausedByTabId[tab.id]).toBe(true)
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)

    // Same fail-closed guarantee for CONFLICT_OTHER_WINDOW.
    editorStore.saveFailureByTabId[tab.id].code = 'CONFLICT_OTHER_WINDOW'
    editorStore.activeSaveFailureModalTabId = null
    sendMock.mockClear()
    editorStore.FILE_SAVE(tab.id)
    vi.runAllTimers()
    expect(sendMock.mock.calls.some(([ch]) => ch === 'mt::response-file-save')).toBe(false)
    expect(tab.isSaved).toBe(false)
    expect(editorStore.saveFailureByTabId[tab.id]?.code).toBe('CONFLICT_OTHER_WINDOW')
    expect(editorStore.autosavePausedByTabId[tab.id]).toBe(true)
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)
  })

  it('P0-B: main-process save blocks fast external overwrite inside 600ms watcher window with CONFLICT_EXTERNAL and keeps consecutive saves working', async() => {
    const dir = makeDir()
    const file = path.join(dir, 'fast-race.md')
    const initial = '# Initial V1\n'
    writeFileSync(file, initial, 'utf8')

    const w1 = mocks.createWin(301)
    const g1 = issueDocumentWriteWindowGeneration(301)
    const loaded = await loadMarkdownFile(file, 'lf', true, 2, false)
    const loadedDigest = (loaded as { diskDigest?: string }).diskDigest
    expect(loadedDigest).toBe(sha256(initial))

    const meta1 = {
      windowGeneration: g1.windowGeneration,
      tabInstanceId: 'w301-p0b',
      requestId: 'p0b-obs',
      baseFileVersion: getDocumentFileCommitVersion(file)
    }

    // Observe initial opened baseline (including diskDigest).
    mocks.mainListeners.get('mt::observe-document-version')?.(
      { sender: w1.win.webContents },
      { id: 'mt-0', pathname: file, version: meta1.baseFileVersion, reset: true, diskDigest: loadedDigest, writeMeta: meta1 }
    )

    // Legitimate consecutive saves MUST succeed and advance baseline!
    await mocks.mainListeners.get('mt::response-file-save')?.(
      { sender: w1.win.webContents },
      'mt-0', 'fast-race.md', file, '# Inkiva V2\n', saveOpts, dir, 1, { ...meta1, requestId: 'p0b-s1' }
    )
    expect(readFileSync(file, 'utf8')).toBe('# Inkiva V2\n')
    await mocks.mainListeners.get('mt::response-file-save')?.(
      { sender: w1.win.webContents },
      'mt-0', 'fast-race.md', file, '# Inkiva V3\n', saveOpts, dir, 2, { ...meta1, requestId: 'p0b-s2' }
    )
    expect(readFileSync(file, 'utf8')).toBe('# Inkiva V3\n')

    // Now an external program modifies disk before watcher fires!
    const external = '# External!\n' // same length test or different content
    writeFileSync(file, external, 'utf8')
    w1.sent.length = 0

    await mocks.mainListeners.get('mt::response-file-save')?.(
      { sender: w1.win.webContents },
      'mt-0', 'fast-race.md', file, '# Stale overwrite\n', saveOpts, dir, 3, { ...meta1, requestId: 'p0b-s3' }
    )

    // External bytes MUST be 100% preserved and receipt MUST be CONFLICT_EXTERNAL!
    expect(readFileSync(file, 'utf8')).toBe(external)
    const failEvent = w1.sent.find(([ch]) => ch === 'mt::tab-save-failure')
    expect(failEvent).toBeDefined()
    expect((failEvent?.[4] as { code?: string })?.code).toBe('CONFLICT_EXTERNAL')
    expect(w1.sent.some(([ch]) => ch === 'mt::tab-saved')).toBe(false)
  })

  it('P1-1: Save As Copy after external conflict clears stale exclusiveType="file_changed" notification bar', () => {
    const editorStore = useEditorStore()
    editorStore.LISTEN_FOR_SET_PATHNAME()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/orig.md',
        filename: 'orig.md',
        markdown: '# Original\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })
    const tab = editorStore.currentFile!
    tab.isSaved = false
    tab.markdown = '# Edited copy\n'
    tab.notifications.push({
      msg: 'File changed on disk',
      showConfirm: true,
      style: 'info',
      exclusiveType: 'file_changed',
      action: () => {}
    })
    editorStore.saveFailureByTabId[tab.id] = {
      tabId: tab.id,
      pathname: tab.pathname,
      filename: tab.filename,
      code: 'CONFLICT_EXTERNAL',
      summary: 'This file was updated externally on disk.',
      trigger: 'autosave',
      revision: 1
    }
    editorStore.autosavePausedByTabId[tab.id] = true

    editorStore.FILE_SAVE_AS(tab.id)
    const setPathname = ipcHandlers.get('mt::set-pathname')!
    setPathname({}, {
      id: tab.id,
      pathname: '/repo/orig-copy.md',
      filename: 'orig-copy.md'
    })

    expect(tab.pathname).toBe('/repo/orig-copy.md')
    expect(tab.isSaved).toBe(true)
    expect(editorStore.saveFailureByTabId[tab.id]).toBeUndefined()
    expect(editorStore.autosavePausedByTabId[tab.id]).toBeUndefined()
    expect(tab.notifications.filter((n) => n.exclusiveType === 'file_changed')).toHaveLength(0)
  })

  it('P1-2: subsequent watcher disk-change event does not downgrade CONFLICT_OTHER_WINDOW to CONFLICT_EXTERNAL', async() => {
    vi.useFakeTimers()
    const editorStore = useEditorStore()
    editorStore.LISTEN_FOR_FILE_CHANGE()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/multi.md',
        filename: 'multi.md',
        markdown: '# Base\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })
    const tab = editorStore.currentFile!
    tab.isSaved = false
    tab.markdown = '# Win B local\n'
    editorStore.saveFailureByTabId[tab.id] = {
      tabId: tab.id,
      pathname: tab.pathname,
      filename: tab.filename,
      code: 'CONFLICT_OTHER_WINDOW',
      summary: 'Another window saved a newer version of this file.',
      trigger: 'manual',
      revision: 1
    }
    editorStore.autosavePausedByTabId[tab.id] = true

    const updateFile = ipcHandlers.get('mt::update-file')!
    updateFile({}, {
      type: 'change',
      change: {
        pathname: tab.pathname,
        data: {
          pathname: tab.pathname,
          filename: tab.filename,
          markdown: '# Win A newer\n',
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false,
          trimTrailingNewline: 2,
          isMixedLineEndings: false
        }
      }
    })
    await vi.runAllTimersAsync()

    expect(editorStore.saveFailureByTabId[tab.id]?.code).toBe('CONFLICT_OTHER_WINDOW')
    expect(editorStore.autosavePausedByTabId[tab.id]).toBe(true)
    expect(tab.isSaved).toBe(false)
  })

  it('P2: AssetsRenameRecoveryModal focuses primary Show in Folder button (or Copy Locations when disabled) instead of close X', async() => {
    const InkModal = await loadSfc('components/common/InkModal.vue', 'p2-ink-modal')
    const RecoveryModal = await loadSfc('components/rename/AssetsRenameRecoveryModal.vue', 'p2-recovery-modal', {
      'vue-i18n': { useI18n: () => ({ t: (k: string) => k }) },
      '@/components/common/InkModal.vue': InkModal,
      '@/services/assetsRenameRecovery': {
        assetsRenameRecoveryState,
        closeAssetsRenameRecoveryModal
      }
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(defineComponent({ render: () => h(RecoveryModal) }))
    app.mount(host)
    cleanups.push(() => app.unmount())

    // Case A: primary reveal path known -> focus lands on rec-show-folder-btn
    openAssetsRenameRecoveryModal({
      ok: false,
      assetsRenamed: true,
      rollbackFailed: true,
      fromPath: '/ws/a.md',
      toPath: '/ws/b.md',
      actualDocPath: '/ws/a.md',
      actualAssetsDir: '/ws/b.assets',
      oldAssetsDir: '/ws/a.assets',
      newAssetsDir: '/ws/b.assets',
      rewrittenCount: 0,
      isShared: false,
      sharedByDocuments: []
    })
    await nextTick()
    await nextTick()
    await nextTick()
    expect((document.activeElement as HTMLElement | null)?.getAttribute('data-testid')).toBe(
      'rec-show-folder-btn'
    )

    // Case B: primary reveal path unknown/disabled -> focus falls back to rec-copy-btn
    closeAssetsRenameRecoveryModal()
    await nextTick()
    openAssetsRenameRecoveryModal({
      ok: false,
      assetsRenamed: true,
      rollbackFailed: true,
      fromPath: '/ws/a.md',
      toPath: '/ws/b.md',
      actualDocPath: undefined,
      actualAssetsDir: null,
      oldAssetsDir: '/ws/a.assets',
      newAssetsDir: '/ws/b.assets',
      rewrittenCount: 0,
      isShared: false,
      sharedByDocuments: []
    })
    await nextTick()
    await nextTick()
    await nextTick()
    expect((document.activeElement as HTMLElement | null)?.getAttribute('data-testid')).toBe(
      'rec-copy-btn'
    )
  })
})
