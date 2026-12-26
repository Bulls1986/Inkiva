import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import {
  getAutosaveBannerKey,
  getSaveFailureDescriptionKey,
  isSaveConflictCode,
  normalizeSaveFailureDetail
} from '@/util/saveRecovery'
import {
  assetsRenameConcurrentToast,
  buildAssetsRenameRecoveryState,
  dismissAssetsRenameConcurrentToast,
  shouldShowAssetsRenameRecoveryModal
} from '@/services/assetsRenameRecovery'
import type { SaveFailureCode } from '@shared/types/files'

const DESKTOP_ROOT = path.resolve(process.cwd())
const LOCALES_DIR = path.resolve(DESKTOP_ROOT, 'static/locales')
const LOCALE_FILES = readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json') && !f.endsWith('.min.json'))
  .sort()

describe('PR #656 Gate 2 UI: conflict vs EBUSY, recovery locations, concurrent toast, and 10-language i18n', () => {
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
        shell: {
          showItemInFolder: vi.fn()
        },
        clipboard: {
          writeText: vi.fn().mockResolvedValue(undefined)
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

  it('RED-1: distinguishes CONFLICT_OTHER_WINDOW and CONFLICT_EXTERNAL from OS EBUSY in saveRecovery & all 10 locales with zero user-visible EBUSY', () => {
    const conflictCodes = ['CONFLICT_OTHER_WINDOW', 'CONFLICT_EXTERNAL'] as SaveFailureCode[]
    for (const code of conflictCodes) {
      const normalized = normalizeSaveFailureDetail({ code, summary: `conflict ${code}` }, 'raw')
      expect(normalized.code, `${code} must not degrade to UNKNOWN`).toBe(code)
      expect(getSaveFailureDescriptionKey(code)).toBe(`saveFailure.reasons.${code}`)
      expect(getAutosaveBannerKey(code)).toBe(`saveFailure.autosaveBanner.${code}`)
    }

    expect(LOCALE_FILES).toHaveLength(10)
    const rawCodeHits: string[] = []
    for (const file of LOCALE_FILES) {
      const json = JSON.parse(readFileSync(path.join(LOCALES_DIR, file), 'utf8')) as {
        saveFailure?: {
          reasons?: Record<string, string>
          autosaveBanner?: Record<string, string>
          conflict?: Record<string, string>
          discardConfirm?: Record<string, string>
          closeGuard?: Record<string, string>
        }
        editor?: {
          assetsRename?: Record<string, string>
        }
      }

      for (const code of conflictCodes) {
        expect(typeof json.saveFailure?.reasons?.[code], `${file} reasons.${code}`).toBe('string')
        expect(typeof json.saveFailure?.autosaveBanner?.[code], `${file} autosaveBanner.${code}`).toBe('string')
      }

      for (const [key, val] of Object.entries(json.saveFailure?.autosaveBanner ?? {})) {
        if (/\b(EACCES|EPERM|EROFS|EBUSY|ENOSPC)\b/.test(val)) {
          rawCodeHits.push(`${file} saveFailure.autosaveBanner.${key}: ${val}`)
        }
      }

      expect(typeof json.saveFailure?.conflict?.titleOther, `${file} conflict.titleOther`).toBe('string')
      expect(typeof json.saveFailure?.conflict?.titleExternal, `${file} conflict.titleExternal`).toBe('string')
      expect(typeof json.saveFailure?.conflict?.saveAsCopy, `${file} conflict.saveAsCopy`).toBe('string')
      expect(typeof json.saveFailure?.conflict?.compareWithDisk, `${file} conflict.compareWithDisk`).toBe('string')
      expect(typeof json.saveFailure?.conflict?.laterKeepUnsaved, `${file} conflict.laterKeepUnsaved`).toBe('string')
      expect(typeof json.saveFailure?.discardConfirm?.title, `${file} discardConfirm.title`).toBe('string')
      expect(typeof json.saveFailure?.closeGuard?.title, `${file} closeGuard.title`).toBe('string')
      expect(typeof json.editor?.assetsRename?.recoveryTitle, `${file} recoveryTitle`).toBe('string')
      expect(typeof json.editor?.assetsRename?.recoveryBodyUnverified, `${file} recoveryBodyUnverified`).toBe('string')
      expect(typeof json.editor?.assetsRename?.concurrentToastTitle, `${file} concurrentToastTitle`).toBe('string')
    }
    expect(rawCodeHits).toEqual([])
  })

  it('RED-2: pauses autosave on manual CONFLICT_OTHER_WINDOW failure and blocks closing with close-guard modal instead of direct save-and-close', () => {
    vi.useFakeTimers()
    const prefs = usePreferencesStore()
    prefs.autoSave = true
    prefs.autoSaveDelay = 50

    const editorStore = useEditorStore()
    editorStore.LISTEN_FOR_SET_PATHNAME()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/conflict.md',
        filename: 'conflict.md',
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
    tab.markdown = '# Local unsaved edits\n'

    editorStore.FILE_SAVE(tab.id)
    vi.runAllTimers()

    const failHandler = ipcHandlers.get('mt::tab-save-failure')!
    failHandler(
      {},
      tab.id,
      'Save blocked because the file was modified in another window.',
      undefined,
      { code: 'CONFLICT_OTHER_WINDOW', summary: 'Another window saved a newer version.' }
    )

    expect(tab.isSaved).toBe(false)
    expect(tab.markdown).toBe('# Local unsaved edits\n')
    expect(editorStore.autosavePausedByTabId[tab.id]).toBe(true)
    expect(editorStore.saveFailureByTabId[tab.id]?.code).toBe('CONFLICT_OTHER_WINDOW')
    expect(editorStore.activeSaveFailureModalTabId).toBe(tab.id)

    // Attempting to close tab while in conflict must NOT send save-and-close-tabs
    sendMock.mockClear()
    editorStore.CLOSE_TAB(tab)
    expect(sendMock.mock.calls.some(([ch]) => ch === 'mt::save-and-close-tabs')).toBe(false)
    expect(editorStore.activeCloseGuardTabId).toBe(tab.id)

    // Attempting to close window (even with Hot Exit enabled) must NOT send close-window or close-window-confirm
    editorStore.DISMISS_CLOSE_GUARD_MODAL()
    prefs.hotExitEnabled = true
    editorStore.LISTEN_FOR_CLOSE()
    sendMock.mockClear()
    ipcHandlers.get('mt::ask-for-close')?.()
    expect(sendMock.mock.calls.some(([ch]) => ch === 'mt::close-window-confirm')).toBe(false)
    expect(sendMock.mock.calls.some(([ch]) => ch === 'mt::close-window')).toBe(false)
    expect(editorStore.activeCloseGuardTabId).toBe(tab.id)
    expect(isSaveConflictCode('CONFLICT_OTHER_WINDOW')).toBe(true)
    expect(isSaveConflictCode('CONFLICT_EXTERNAL')).toBe(true)
    expect(isSaveConflictCode('EBUSY')).toBe(false)
  })

  it('RED-2b: OPEN_SAVE_CONFLICT_DIFF blocks raw ciphertext diff on encrypted tabs and keeps dirty state', async() => {
    const editorStore = useEditorStore()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/repo/secret.md',
        filename: 'secret.md',
        markdown: '# Secret plaintext\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false,
        isEncrypted: true,
        isLocked: false
      } as never,
      selected: true
    })
    const tab = editorStore.currentFile!
    tab.isSaved = false
    await editorStore.OPEN_SAVE_CONFLICT_DIFF(tab.id)
    expect(invokeMock).not.toHaveBeenCalledWith('mt::fs::read-compare-file', expect.anything())
    expect(tab.isSaved).toBe(false)
  })

  it('RED-3: recovery state refuses to claim preservation when IPC path confirmation is missing/unknown', () => {
    const unverified = buildAssetsRenameRecoveryState({
      ok: false,
      assetsRenamed: true,
      rollbackFailed: true,
      fromPath: '/ws/doc.md',
      toPath: '/ws/doc-renamed.md',
      actualDocPath: undefined,
      actualAssetsDir: null,
      oldAssetsDir: '/ws/doc.assets',
      newAssetsDir: '/ws/doc-renamed.assets',
      rewrittenCount: 0,
      isShared: false,
      sharedByDocuments: []
    })
    expect(unverified.isVerifiedPreserved).toBe(false)
    expect(unverified.docStatus).toBe('unknown')
    expect(unverified.assetsStatus).toBe('unknown')
    expect(unverified.primaryRevealPath).toBeNull()
    expect(shouldShowAssetsRenameRecoveryModal({
      ok: false,
      assetsRenamed: true,
      rollbackFailed: true,
      fromPath: '/ws/doc.md',
      toPath: '/ws/doc-renamed.md',
      oldAssetsDir: '/ws/doc.assets',
      newAssetsDir: '/ws/doc-renamed.assets',
      rewrittenCount: 0,
      isShared: false,
      sharedByDocuments: []
    })).toBe(true)

    const verified = buildAssetsRenameRecoveryState({
      ok: false,
      assetsRenamed: true,
      rollbackFailed: true,
      fromPath: '/ws/doc.md',
      toPath: '/ws/doc-renamed.md',
      actualDocPath: '/ws/doc.md',
      actualAssetsDir: '/ws/doc-renamed.assets',
      oldAssetsDir: '/ws/doc.assets',
      newAssetsDir: '/ws/doc-renamed.assets',
      rewrittenCount: 0,
      isShared: false,
      sharedByDocuments: []
    })
    expect(verified.isVerifiedPreserved).toBe(true)
    expect(verified.docStatus).toBe('original')
    expect(verified.assetsStatus).toBe('moved')
    expect(verified.primaryRevealPath).toBe('/ws/doc-renamed.assets')
  })

  it('RED-4: concurrent rename toast fires ONLY when new input caused body replacement skip AND assets path changed; silent on same revision', () => {
    dismissAssetsRenameConcurrentToast()

    const editorStore = useEditorStore()
    editorStore.NEW_TAB_WITH_CONTENT({
      markdownDocument: {
        pathname: '/ws/note.md',
        filename: 'note.md',
        markdown: '![a](./note.assets/a.png)\n',
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        trimTrailingNewline: 2,
        adjustLineEndingOnSave: false,
        isMixedLineEndings: false
      } as never,
      selected: true
    })
    const tab = editorStore.currentFile!
    tab.isSaved = true

    // Case 1: same revision -> apply rewrite silently, keep saved state, NO toast
    const rev0 = documentRevisionSnapshots.currentRevision(tab.id)
    editorStore.APPLY_ASSETS_RENAME_RESULT(
      {
        ok: true,
        assetsRenamed: true,
        fromPath: '/ws/note.md',
        toPath: '/ws/note-new.md',
        oldAssetsDir: '/ws/note.assets',
        newAssetsDir: '/ws/note-new.assets',
        actualAssetsDir: '/ws/note-new.assets',
        actualDocPath: '/ws/note-new.md',
        rewrittenMarkdown: '![a](./note-new.assets/a.png)\n',
        rewrittenCount: 1,
        isShared: false,
        sharedByDocuments: []
      },
      { expectedRevision: rev0, tabId: tab.id }
    )
    expect(tab.markdown).toBe('![a](./note-new.assets/a.png)\n')
    expect(tab.isSaved).toBe(true)
    expect(assetsRenameConcurrentToast.value.visible).toBe(false)

    // Case 2: new input arrived (revision advanced) AND assets path changed -> skip body replace, keep dirty, SHOW toast
    tab.pathname = '/ws/note-new.md'
    const revBeforeRename = documentRevisionSnapshots.currentRevision(tab.id)
    editorStore.MARK_CONTENT_DIRTY(tab.id)
    tab.markdown = '![a](./note-new.assets/a.png)\nFresh typing!\n'
    editorStore.APPLY_ASSETS_RENAME_RESULT(
      {
        ok: true,
        assetsRenamed: true,
        fromPath: '/ws/note-new.md',
        toPath: '/ws/note-v2.md',
        oldAssetsDir: '/ws/note-new.assets',
        newAssetsDir: '/ws/note-v2.assets',
        actualAssetsDir: '/ws/note-v2.assets',
        actualDocPath: '/ws/note-v2.md',
        rewrittenMarkdown: '![a](./note-v2.assets/a.png)\n',
        rewrittenCount: 1,
        isShared: false,
        sharedByDocuments: []
      },
      { expectedRevision: revBeforeRename, tabId: tab.id }
    )
    expect(tab.markdown).toBe('![a](./note-new.assets/a.png)\nFresh typing!\n')
    expect(tab.isSaved).toBe(false)
    expect(assetsRenameConcurrentToast.value.visible).toBe(true)

    // Case 3: new input arrived, assets path did NOT change -> skip body replace, keep dirty, NO toast
    dismissAssetsRenameConcurrentToast()
    const revBeforeRename2 = documentRevisionSnapshots.currentRevision(tab.id)
    editorStore.MARK_CONTENT_DIRTY(tab.id)
    tab.markdown = '![a](./note-new.assets/a.png)\nMore typing!\n'
    editorStore.APPLY_ASSETS_RENAME_RESULT(
      {
        ok: true,
        assetsRenamed: false,
        fromPath: '/ws/note-v2.md',
        toPath: '/ws/note-v3.md',
        oldAssetsDir: '/ws/note-new.assets',
        newAssetsDir: '/ws/note-new.assets',
        actualAssetsDir: '/ws/note-new.assets',
        actualDocPath: '/ws/note-v3.md',
        rewrittenMarkdown: '![a](./note-new.assets/a.png)\n',
        rewrittenCount: 1,
        isShared: false,
        sharedByDocuments: []
      },
      { expectedRevision: revBeforeRename2, tabId: tab.id }
    )
    expect(tab.markdown).toBe('![a](./note-new.assets/a.png)\nMore typing!\n')
    expect(tab.isSaved).toBe(false)
    expect(assetsRenameConcurrentToast.value.visible).toBe(false)
  })

  it('matches Gate 2 prototype contracts across SFCs (no retry on conflict, no hardcoded CJK, no focus steal, narrow responsive, InkModal)', () => {
    const readRenderer = (rel: string) =>
      readFileSync(path.resolve(DESKTOP_ROOT, 'src/renderer/src', rel), 'utf8')
    const conflictModal = readRenderer('components/editorWithTabs/SaveFailureRecoveryModal.vue')
    const closeGuard = readRenderer('components/editorWithTabs/SaveConflictCloseGuardModal.vue')
    const recoveryModal = readRenderer('components/rename/AssetsRenameRecoveryModal.vue')
    const concurrentToast = readRenderer('components/rename/AssetsRenameConcurrentToast.vue')
    const diffDialog = readRenderer('components/sideBar/HistoryDiffDialog.vue')
    const fileTs = readFileSync(path.resolve(DESKTOP_ROOT, 'src/main/menu/actions/file.ts'), 'utf8')

    // Main process no longer emits EBUSY for cross-window save conflicts
    expect(fileTs).not.toContain("{ code: 'EBUSY'")
    expect(fileTs).toContain("code: 'CONFLICT_OTHER_WINDOW'")

    // Conflict modal hides retry button when isConflict
    expect(conflictModal).toContain('v-if="!isConflict"')
    expect(conflictModal).toContain('save-conflict-compare-btn')
    expect(conflictModal).toContain('@media (max-width: 600px)')

    // Close guard and recovery modal use InkModal size="sm", single @close, no raw :focus
    for (const [name, src] of [
      ['SaveConflictCloseGuardModal.vue', closeGuard],
      ['AssetsRenameRecoveryModal.vue', recoveryModal]
    ] as const) {
      expect(src, name).toContain('<InkModal')
      expect(src, name).toContain('size="sm"')
      expect(src, name).toContain('@close=')
      expect(src, name).not.toContain('@update:open=')
      expect(src, name).not.toMatch(/[\u4e00-\u9fff]/)
      expect(src, name).toContain('@media (max-width: 600px)')
    }

    // Recovery modal conditionally uses verified vs unverified body
    expect(recoveryModal).toContain('recoveryBodyVerified')
    expect(recoveryModal).toContain('recoveryBodyUnverified')
    expect(recoveryModal).toContain('v-if="state.actualDocPath"')
    expect(recoveryModal).toContain('v-if="state.actualAssetsDir"')

    // Concurrent toast never steals focus
    expect(concurrentToast).toContain('tabindex="-1"')
    expect(concurrentToast).toContain('@mousedown.prevent')
    expect(concurrentToast).not.toMatch(/[\u4e00-\u9fff]/)

    // Diff dialog supports secondary discard confirm modal
    expect(diffDialog).toContain('discard-confirm-modal')
    expect(diffDialog).toContain('discard-confirm-back-btn')
    expect(diffDialog).toContain('discard-confirm-proceed-btn')
  })
})
