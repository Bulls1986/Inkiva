import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  deriveSaveStatus,
  isEncryptedExternalChange,
  truncateMiddlePath
} from '@/store/saveStatus'
import type { IFileState } from '@shared/types/files'

const DESKTOP_ROOT = path.resolve(__dirname, '../../..')
const readDesktopFile = (relPath: string): string =>
  readFileSync(path.join(DESKTOP_ROOT, relPath), 'utf8')

const makeTab = (overrides: Partial<IFileState> = {}): IFileState => ({
  id: 'tab-1',
  filename: 'notes.md',
  pathname: '/Users/demo/notes.md',
  markdown: '# Hello',
  isSaved: true,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf',
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 0,
  history: { stack: [], index: -1 },
  cursor: null,
  wordCount: { paragraph: 1, word: 1, character: 5, all: 5 },
  searchMatches: { index: -1, matches: [], value: '' },
  scrollTop: 0,
  muyaIndexCursor: null,
  notifications: [],
  ...overrides
})

describe('BL-145 save trust & external conflict', () => {
  it('1. derives five save states plus recoveredCopy, unlinked and 2s justSaved window', () => {
    const now = 1_700_000_000_000

    expect(deriveSaveStatus({ tab: makeTab({ pathname: '', isSaved: false }), now }).kind).toBe('untitled')
    expect(deriveSaveStatus({ tab: makeTab({ isSaved: false }), now }).kind).toBe('dirty')
    expect(deriveSaveStatus({ tab: makeTab({ isSaved: false }), isSaving: true, now }).kind).toBe('saving')

    const justSaved = deriveSaveStatus({
      tab: makeTab({ isSaved: true }),
      lastSavedAt: now - 1500,
      now
    })
    expect(justSaved.kind).toBe('saved')
    expect(justSaved.justSaved).toBe(true)

    const savedLater = deriveSaveStatus({
      tab: makeTab({ isSaved: true }),
      lastSavedAt: now - 5000,
      now
    })
    expect(savedLater.kind).toBe('saved')
    expect(savedLater.justSaved).toBe(false)

    const failed = deriveSaveStatus({
      tab: makeTab({ isSaved: false }),
      saveFailure: {
        tabId: 'tab-1',
        pathname: '/Users/demo/notes.md',
        filename: 'notes.md',
        code: 'EROFS',
        summary: 'Read-only filesystem',
        trigger: 'manual',
        revision: 1
      },
      now
    })
    expect(failed.kind).toBe('error')
    expect(failed.failureCode).toBe('EROFS')

    const recovered = deriveSaveStatus({
      tab: makeTab({
        pathname: '',
        isSaved: false,
        recoveredCopy: { pathname: '/Users/demo/notes.md', ordinal: 1, protectedAt: now }
      }),
      now
    })
    expect(recovered.kind).toBe('untitled')
    expect(recovered.recoveredCopy).toBe(true)

    const unlinked = deriveSaveStatus({
      tab: makeTab({ isSaved: false }),
      isUnlinked: true,
      now
    })
    expect(unlinked.kind).toBe('dirty')
    expect(unlinked.unlinked).toBe(true)

    expect(truncateMiddlePath('/Users/demo/very/long/project/docs/chapter-01.md', 28)).toContain('…')
  })

  it('2. SaveStatusPopover supports Esc close, focus return and routes error state to B1 recovery modal', () => {
    const popoverPath = path.join(DESKTOP_ROOT, 'src/renderer/src/components/statusBar/SaveStatusPopover.vue')
    expect(existsSync(popoverPath)).toBe(true)
    const src = readFileSync(popoverPath, 'utf8')
    expect(src).toContain('data-testid="save-status-popover"')
    expect(src).toContain('data-testid="save-status-recover-btn"')
    expect(src).toContain("emit('recover')")
    expect(src).toContain('@keydown.esc.stop.prevent="emit(\'close\')"')
    expect(src).toContain('saveStatus.autoSaveUntitledNote')
    expect(src).not.toMatch(/B1|B6|A4-|BL-|TD-/)
  })

  it('3. UnsavedCloseModal keeps discard off default focus and supports single/batch/error modes', () => {
    const modalPath = path.join(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/UnsavedCloseModal.vue')
    expect(existsSync(modalPath)).toBe(true)
    const src = readFileSync(modalPath, 'utf8')
    expect(src).toContain('data-testid="unsaved-close-discard-btn"')
    expect(src).toContain('data-testid="unsaved-close-cancel-btn"')
    expect(src).toContain('data-testid="unsaved-close-retain-btn"')
    expect(src).toContain('data-testid="unsaved-close-save-btn"')
    expect(src).toContain('closeUnsaved.failedWarning')
    expect(src).toContain('closeUnsaved.batchTitle')
    expect(src).not.toMatch(/unsaved-close-discard-btn[^>]*autofocus/s)
    expect(src).not.toMatch(/B1|B6|A4-|BL-|TD-/)

    const appSrc = readDesktopFile('src/renderer/src/pages/app.vue')
    expect(appSrc).toContain('UnsavedCloseModal')
  })

  it('4. HistoryDiffDialog readonly-reload mode shows read-only title and strictly 2 actions', () => {
    const docIntelSrc = readDesktopFile('src/renderer/src/store/documentIntelligence.ts')
    expect(docIntelSrc).toContain("'readonly-reload'")
    expect(docIntelSrc).toContain('function OPEN_READONLY_RELOAD_DIFF')

    const diffSrc = readDesktopFile('src/renderer/src/components/sideBar/HistoryDiffDialog.vue')
    expect(diffSrc).toContain("mode === 'readonly-reload'")
    expect(diffSrc).toContain("t('externalConflict.readonlyReloadTitle')")
    expect(diffSrc).toContain("t('externalConflict.restorePrevious')")
    expect(diffSrc).toContain("emit('restore-previous')")
  })

  it('5. HistoryDiffDialog dirty-conflict mode has 4 actions with save-as-copy primary and conflict guard stays intact', () => {
    const diffSrc = readDesktopFile('src/renderer/src/components/sideBar/HistoryDiffDialog.vue')
    expect(diffSrc).toContain('data-testid="history-diff-cancel"')
    expect(diffSrc).toContain('data-testid="history-diff-adopt-disk"')
    expect(diffSrc).toContain('data-testid="history-diff-keep-local"')
    expect(diffSrc).toContain('data-testid="history-diff-save-as-copy"')
    expect(diffSrc).toContain("emit('save-as-copy')")

    const editorSrc = readDesktopFile('src/renderer/src/store/editor.ts')
    expect(editorSrc).toContain('autosaveQueue.cancelPendingAutosave(conflictTab.id)')
    expect(editorSrc).toContain('this.autosavePausedByTabId[conflictTab.id] = true')
    expect(editorSrc).toContain("channel === 'mt::response-file-save' && this.IS_TAB_IN_SAVE_CONFLICT(id)")
    expect(editorSrc).toContain('this.unlinkedTabIds[id] = true')
  })

  it('6. B6 encrypted external change is intercepted before empty/equal markdown short-circuit', () => {
    expect(isEncryptedExternalChange({ data: { isEncrypted: true, markdown: '' } })).toBe(true)
    expect(isEncryptedExternalChange({ data: { isLocked: true, markdown: '' } })).toBe(true)
    expect(isEncryptedExternalChange({ data: { isEncrypted: false, markdown: 'hello' } })).toBe(false)
    expect(isEncryptedExternalChange({})).toBe(false)

    const editorSrc = readDesktopFile('src/renderer/src/store/editor.ts')
    const updateFileIdx = editorSrc.indexOf("window.electron.ipcRenderer.on('mt::update-file'")
    expect(updateFileIdx).toBeGreaterThan(-1)
    const updateFileBody = editorSrc.slice(updateFileIdx, updateFileIdx + 4000)
    const encryptedGuardIdx = updateFileBody.indexOf('isEncryptedExternalChange(')
    const equalShortCircuitIdx = updateFileBody.indexOf('normalizeLineEndingsToLf(newMarkdown)')
    expect(encryptedGuardIdx).toBeGreaterThan(-1)
    expect(equalShortCircuitIdx).toBeGreaterThan(-1)
    expect(encryptedGuardIdx).toBeLessThan(equalShortCircuitIdx)

    expect(editorSrc).toContain('GET_TAB_SAVE_STATUS(')
    expect(editorSrc).toContain('OPEN_UNSAVED_CLOSE_MODAL(')
    expect(editorSrc).toContain('RESOLVE_UNSAVED_CLOSE_MODAL(')
    expect(editorSrc).toContain('RESTORE_EXTERNAL_RELOAD(')
    expect(editorSrc).toContain('OPEN_EXTERNAL_RELOAD_DIFF(')
    expect(editorSrc).toContain('_lockTabForExternalEncryption(')
    expect(editorSrc).toContain('_closeTabBatch(')
    expect(editorSrc).toContain('sendSaveAndCloseTabs(')
    expect(editorSrc).toContain('delete this.savingByTabId[tabId]')
    expect(editorSrc).not.toMatch(/\/\/\s*B6\s+high-priority/i)
  })

  it('7. EditorStatusBar schedules 2s justSaved timer, HistoryDiffDialog focuses primary action, and 7 locales are localized', () => {
    const statusBarSrc = readDesktopFile('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    expect(statusBarSrc).toContain('saveStatusNowTick')
    expect(statusBarSrc).toContain('justSavedTimer')

    const diffSrc = readDesktopFile('src/renderer/src/components/sideBar/HistoryDiffDialog.vue')
    expect(diffSrc).toContain('saveAsCopyBtnRef')
    expect(diffSrc).toContain('focusPrimaryConflictAction')
    expect(diffSrc).toContain("event.key === 'Escape'")

    const enData = JSON.parse(readDesktopFile('static/locales/en.json'))
    for (const code of ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'tr']) {
      const data = JSON.parse(readDesktopFile(`static/locales/${code}.json`))
      expect(data.saveStatus.untitled).not.toBe(enData.saveStatus.untitled)
      expect(data.closeUnsaved.singleTitle).not.toBe(enData.closeUnsaved.singleTitle)
      expect(data.externalConflict.dialogTitle).not.toBe(enData.externalConflict.dialogTitle)
    }
  })

  it('8. B6 encryption intercept runs before unlinked cleanup in mt::update-file', () => {
    const editorSrc = readDesktopFile('src/renderer/src/store/editor.ts')
    const updateFileIdx = editorSrc.indexOf("window.electron.ipcRenderer.on('mt::update-file'")
    const snippet = editorSrc.slice(updateFileIdx, updateFileIdx + 4000)
    const encIdx = snippet.indexOf('isEncryptedExternalChange(fileChange)')
    const unlinkClearIdx = snippet.indexOf('delete this.unlinkedTabIds[id]')
    expect(encIdx).toBeGreaterThan(-1)
    expect(unlinkClearIdx).toBeGreaterThan(-1)
    expect(encIdx).toBeLessThan(unlinkClearIdx)
  })
})
